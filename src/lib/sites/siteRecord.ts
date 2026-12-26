/**
 * The signed record of one version of a site.
 *
 * A site is known by `name~authorId`. The author id is the hash of the key
 * that signs, so the address itself says who may change it and any peer can
 * check that alone. There is no registry to ask, so two people may pick the
 * same short name; their full addresses still differ.
 *
 * The record travels ahead of the page and carries the page's hash, so a page
 * can come from any peer, not only from its author.
 */
import { arrayBufferToHex } from '@/lib/crypto';
import { networkScoped } from '@/lib/blockchain/network';
import { isIdentityProof, proveAs, provenBy, stableText, type IdentityProof } from '@/lib/p2p/identityProof';
import {
  normalizeSiteAddress,
  pagePathProblem,
  siteAddressProblem,
  siteContentProblem,
  SITE_MAX_BYTES,
  SITE_TITLE_MAX,
  type SiteContent,
  type SiteMedia,
  type SitePage,
} from './siteDocument';

export interface SiteHead {
  v: 1;
  name: string;
  authorId: string;
  /** The name the author went by, for display only. */
  authorName: string;
  title: string;
  /** Counts up for the reader; `proof.signedAt` decides which version is newer. */
  version: number;
  /** SHA-256 of the page as it travels (`contentText`), empty once removed. */
  hash: string;
  size: number;
  removed?: true;
  proof: IdentityProof;
}

export type UnsignedHead = Omit<SiteHead, 'proof'>;

export interface SiteTarget { name: string; authorId?: string; /** A page after the first. */ page?: string }

const AUTHOR_ID = /^[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{64}$/;
const AUTHOR_NAME_MAX = 60;
const MAX_VERSION = 1_000_000_000;
const FUTURE_SLACK_MS = 5 * 60_000;
/** JSON escapes quotes and line breaks, so a page can outgrow its own limit on the way. */
export const SITE_MAX_TEXT_BYTES = SITE_MAX_BYTES * 2;

export const siteAddress = (site: { name: string; authorId: string }): string => `${site.name}~${site.authorId}`;
export const signedAtOf = (head: SiteHead): number => Date.parse(head.proof.signedAt);

/** What somebody typed or followed: `cats`, `swarm://cats~<author id>/about`. Null when it is neither. */
export function parseSiteTarget(input: string): SiteTarget | null {
  const [site, page, ...deeper] = normalizeSiteAddress(input).split('/');
  const [name, authorId, ...rest] = site.split('~');
  if (deeper.length || rest.length || siteAddressProblem(name)) return null;
  if (page !== undefined && pagePathProblem(page)) return null;
  if (authorId !== undefined && !AUTHOR_ID.test(authorId)) return null;
  return { name, ...(authorId !== undefined && { authorId }), ...(page !== undefined && { page }) };
}

/** What is hashed and sent. A site of one page without files reads as it did before there could be more. */
export function contentText(content: SiteContent): string {
  const { title, html, css, js, pages, media } = cleanContent(content);
  return stableText({ title, html, css, js, pages, media });
}

/** The parts that make a site and nothing else, with empty lists left out. */
export function cleanContent({ title, html, css, js, pages, media }: SiteContent): SiteContent {
  return {
    title, html, css, js,
    ...(pages?.length && { pages: pages.map((p): SitePage => ({ path: p.path, title: p.title, html: p.html })) }),
    ...(media?.length && { media: media.map((m): SiteMedia => ({ name: m.name, type: m.type, hash: m.hash, size: m.size })) }),
  };
}

/** Undefined when there is no list, null when it isn't one of these. */
function readList<T>(raw: unknown, strings: (keyof T)[], numbers: (keyof T)[] = []): T[] | undefined | null {
  if (raw === undefined) return undefined;
  const sound = Array.isArray(raw) && raw.every((item: Partial<T> | null) => !!item && typeof item === 'object'
    && strings.every((key) => typeof item[key] === 'string') && numbers.every((key) => typeof item[key] === 'number'));
  return sound ? raw as T[] : null;
}

export async function hashBytes(bytes: Uint8Array): Promise<string> {
  return arrayBufferToHex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

function signedText(head: UnsignedHead): string {
  const { v, name, authorId, authorName, title, version, hash, size, removed } = head;
  return `${networkScoped('swarm-site')}:v1\n${stableText({ v, name, authorId, authorName, title, version, hash, size, removed })}`;
}

/** Sign as the head's author, or null when their key isn't at hand. */
export async function signHead(head: UnsignedHead, signedAt: number): Promise<SiteHead | null> {
  const proof = await proveAs(head.authorId, signedText(head), new Date(signedAt).toISOString());
  return proof && { ...head, proof };
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

/** A peer's record rebuilt field by field, or null when any of it is unsound. Says nothing about the signature. */
export function readHead(raw: unknown): SiteHead | null {
  const r = raw as Partial<SiteHead> | null | undefined;
  if (!r || typeof r !== 'object' || r.v !== 1) return null;
  if (typeof r.name !== 'string' || siteAddressProblem(r.name)) return null;
  if (typeof r.authorId !== 'string' || !AUTHOR_ID.test(r.authorId)) return null;
  if (typeof r.authorName !== 'string' || r.authorName.length > AUTHOR_NAME_MAX) return null;
  if (typeof r.title !== 'string' || r.title.length > SITE_TITLE_MAX) return null;
  if (!isWhole(r.version, 1, MAX_VERSION) || !isIdentityProof(r.proof)) return null;
  const { publicKey, signedAt, signature } = r.proof;
  const base = { v: 1 as const, name: r.name, authorId: r.authorId, authorName: r.authorName, title: r.title, version: r.version };
  const proof = { publicKey, signedAt, signature };
  if (r.removed !== undefined) {
    return r.removed === true && r.hash === '' && r.size === 0 ? { ...base, hash: '', size: 0, removed: true, proof } : null;
  }
  if (typeof r.hash !== 'string' || !HASH.test(r.hash) || !isWhole(r.size, 1, SITE_MAX_TEXT_BYTES)) return null;
  return { ...base, hash: r.hash, size: r.size, proof };
}

/** True when the author signed this record, and not for some time yet to come. */
export async function verifyHead(head: SiteHead, now: number): Promise<boolean> {
  return signedAtOf(head) <= now + FUTURE_SLACK_MS && provenBy(head.authorId, signedText(head), head.proof);
}

/** Whether `next` replaces `held`. Every peer settles two versions the same way. */
export function supersedes(next: SiteHead, held: SiteHead | undefined): boolean {
  if (!held) return true;
  const later = signedAtOf(next) - signedAtOf(held);
  return later !== 0 ? later > 0 : next.proof.signature > held.proof.signature;
}

/** The page behind `head`, or null when these bytes aren't it or it could not have been published. */
export async function readContent(head: SiteHead, bytes: Uint8Array): Promise<SiteContent | null> {
  if (bytes.length !== head.size || (await hashBytes(bytes)) !== head.hash) return null;
  try {
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Record<string, unknown>;
    const { title, html, css, js } = raw;
    if (typeof title !== 'string' || typeof html !== 'string' || typeof css !== 'string' || typeof js !== 'string') return null;
    const pages = readList<SitePage>(raw.pages, ['path', 'title', 'html']);
    const media = readList<SiteMedia>(raw.media, ['name', 'type', 'hash'], ['size']);
    if (pages === null || media === null) return null;
    const content = cleanContent({ title, html, css, js, pages, media });
    return title === head.title && !siteContentProblem(content) ? content : null;
  } catch {
    return null;
  }
}

export const shownAuthorName = (name: string | undefined): string => (name ?? '').trim().slice(0, AUTHOR_NAME_MAX);
