import { useQuery } from "@tanstack/react-query";
import { SoftwareCard, type Software } from "@/components/SoftwareCard";

const RELEASE_API = "https://api.github.com/repos/bobdub/swarm-space/releases/tags/swarmos";
export const OS = "https://github.com/bobdub/swarm-space/releases/download/swarmos";
export const OS_PAGE = "https://github.com/bobdub/swarm-space/releases/tag/swarmos";

export type Processor = "intel" | "arm";

/**
 * The image as a release names it, with its version. A plain `SwarmOS.iso` is on the release too, but no publishing step
 * replaces it and no checksum lists it, so it is never offered.
 */
const IMAGE: Record<Processor, RegExp> = {
  intel: /^SwarmOS-(\d{4}\.\d{2}\.\d{2}\.\d{4})\.iso$/,
  arm: /^SwarmOS-(\d{4}\.\d{2}\.\d{2}\.\d{4})-arm64\.iso$/,
};

interface Asset {
  name: string;
  size: number;
}

async function releaseAssets({ signal }: { signal: AbortSignal }): Promise<Asset[]> {
  const response = await fetch(RELEASE_API, { signal, headers: { Accept: "application/vnd.github+json" } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return (await response.json()).assets;
}

const newest = (assets: Asset[], processor: Processor) =>
  assets
    .flatMap(({ name, size }) => {
      const version = IMAGE[processor].exec(name)?.[1];
      return version ? [{ name, size, version }] : [];
    })
    .sort((a, b) => b.version.localeCompare(a.version))[0];

const write = (
  <>
    Write the file to the stick with <a className="text-primary underline" href="https://etcher.balena.io" target="_blank" rel="noopener noreferrer">balenaEtcher</a>,
    or on Windows with <a className="text-primary underline" href="https://rufus.ie" target="_blank" rel="noopener noreferrer">Rufus</a>. When Rufus asks, choose{" "}
    <strong>DD Image mode</strong>: a stick written in ISO mode can't keep your account.
  </>
);
const start = "Restart the computer with the stick in it, and choose the stick to start from. The key for that is often F12, F9 or Esc, pressed while the computer starts.";
const usb = <strong>You need a USB stick of 8 GB or more, and everything on it is erased.</strong>;

const MACHINE: Record<Processor, Pick<Software, "title" | "before" | "choice">> = {
  intel: {
    title: "Bootable SwarmOS for Intel or AMD",
    before: <>{usb} Take a larger one if you want to add programs.</>,
    choice: "One file for all of them. SwarmOS brings its own system, so it does not matter whether the computer now runs Windows, Ubuntu, Mint, Debian or another Linux.",
  },
  arm: {
    title: "Bootable SwarmOS for ARM",
    before: <>{usb} The computer has to be 64-bit ARM that starts with UEFI.</>,
    choice: "This covers virtual machines on a Mac with Apple silicon and ARM servers and boards with UEFI. A Raspberry Pi needs UEFI firmware added. Windows laptops with a Snapdragon processor may not start it.",
  },
};

/** The newest image for a processor, as a file to download. The release page is only the way out when GitHub can't say. */
export function BootableDownload({ processor }: { processor: Processor }) {
  // "always": without it a browser that is offline would wait for ever instead of failing.
  const { data, isError } = useQuery({ queryKey: ["swarmos-release"], queryFn: releaseAssets, staleTime: 5 * 60_000, retry: false, networkMode: "always" });
  const image = data && newest(data, processor);
  const sums = processor === "arm" ? "SHA256SUMS-arm64.txt" : "SHA256SUMS.txt";
  const releasePage = { label: "Open the release page", href: OS_PAGE, page: true };
  const base = { ...MACHINE[processor], checksums: { label: sums, href: `${OS}/${sums}` } };

  if (image) {
    return (
      <SoftwareCard
        software={{
          ...base,
          version: `Version ${image.version} · ${(image.size / 1e9).toFixed(1)} GB`,
          action: { label: "Download .iso", href: `${OS}/${image.name}` },
          steps: [write, start],
        }}
      />
    );
  }

  // GitHub answered and has no image for this processor.
  if (data && processor === "arm") {
    return (
      <SoftwareCard
        software={{ title: base.title, version: "Not published yet", before: "There is no download for ARM computers yet.", steps: [] }}
      />
    );
  }

  const lost = isError || !!data;
  return (
    <SoftwareCard
      software={{
        ...base,
        version: lost ? "The newest file could not be looked up" : "Looking up the newest version…",
        action: lost ? releasePage : { label: "Finding the file…" },
        steps: lost
          ? [
              <>On the release page, under <strong>Assets</strong>, download the file that starts with <strong>SwarmOS-</strong> and ends in <strong>{processor === "arm" ? "-arm64.iso" : ".iso"}</strong>{processor === "intel" && <>, without arm64 in its name</>}.</>,
              write,
              start,
            ]
          : [write, start],
      }}
    />
  );
}
