/**
 * Runs an author's rules on their own device, shut off from the app.
 *
 * They run in a worker inside `public/rules-frame.html`: no network, no
 * storage, no reach into the app or its wallet, and what they answer is only
 * data (`gameRounds.ts` checks it). Rules that never end are stopped.
 */
import { STATE_MAX_CHARS } from './hostedPage';

/** Something that can run `start` and `play`. */
export interface Rules {
  /** The answer as JSON. Rejects with what went wrong, in words for the author. */
  call(fn: 'start' | 'play', args: object): Promise<string>;
  stop(): void;
}

const LOAD_WAIT_MS = 15_000;
const CALL_WAIT_MS = 2_000;
/** State, what is shown and a little around them. */
const ANSWER_MAX_CHARS = STATE_MAX_CHARS * 2 + 1024;

/** The worker's program: the author's functions, and nothing of the app. */
export function rulesProgram(rules: string): string {
  return `(() => {
const post = self.postMessage.bind(self), { parse, stringify } = JSON, numbers = crypto.getRandomValues.bind(crypto);
const random = () => numbers(new Uint32Array(1))[0] / 4294967296;
const rules = (() => {
${rules}
;return { start: typeof start === 'function' && start, play: typeof play === 'function' && play };
})();
self.onmessage = async ({ data: { id, fn, args } }) => {
  try {
    if (!rules[fn]) throw new Error('The rules need a function called ' + fn + '.');
    const text = stringify(await rules[fn]({ ...parse(args), random })) ?? 'null';
    if (text.length > ${ANSWER_MAX_CHARS}) throw new Error('The answer from ' + fn + ' is too large.');
    post({ id, text });
  } catch (error) { post({ id, error: String(error?.message ?? error).slice(0, 500) }); }
};
post({ ready: true });
})();`;
}

type FromFrame = { loaded?: true; ready?: true; broken?: string; id?: number; text?: string; error?: string };

export class RulesRunner implements Rules {
  private readonly frame: HTMLIFrameElement;
  private readonly calls = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>();
  private readonly ready: Promise<void>;
  private settleReady: { resolve: () => void; reject: (error: Error) => void } = { resolve: () => {}, reject: () => {} };
  private readonly loadTimer: ReturnType<typeof setTimeout>;
  private last = 0;
  private stopped: Error | null = null;

  constructor(private readonly code: string) {
    this.ready = new Promise((resolve, reject) => { this.settleReady = { resolve, reject }; });
    this.ready.catch(() => { /* every call hears of it */ });
    window.addEventListener('message', this.receive);
    this.frame = document.createElement('iframe');
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.setAttribute('aria-hidden', 'true');
    this.frame.title = 'Game rules';
    this.frame.style.display = 'none';
    this.frame.src = `${import.meta.env.BASE_URL}rules-frame.html`;
    this.loadTimer = setTimeout(() => this.end(new Error('The rules could not be started.')), LOAD_WAIT_MS);
    document.body.append(this.frame);
  }

  async call(fn: 'start' | 'play', args: object): Promise<string> {
    await this.ready;
    if (this.stopped) throw this.stopped;
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.end(new Error(`${fn} took longer than ${CALL_WAIT_MS / 1000} seconds, so the rules were stopped.`)), CALL_WAIT_MS);
      this.calls.set(id, {
        resolve: (text) => { clearTimeout(timer); resolve(text); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.post({ call: { id, fn, args: JSON.stringify(args) } });
    });
  }

  stop(): void { this.end(new Error('The rules were stopped.')); }

  private post(message: object): void {
    // '*' because a sandboxed frame has no origin to name.
    this.frame.contentWindow?.postMessage({ type: 'swarm-rules', ...message }, '*');
  }

  private end(error: Error): void {
    if (this.stopped) return;
    this.stopped = error;
    clearTimeout(this.loadTimer);
    window.removeEventListener('message', this.receive);
    this.frame.remove();
    this.settleReady.reject(error);
    for (const { reject } of this.calls.values()) reject(error);
    this.calls.clear();
  }

  private readonly receive = (event: MessageEvent): void => {
    const { type, message } = (event.data ?? {}) as { type?: unknown; message?: FromFrame };
    if (event.source !== this.frame.contentWindow || type !== 'swarm-rules' || !message) return;
    if (message.loaded) this.post({ code: rulesProgram(this.code) });
    else if (message.ready) { clearTimeout(this.loadTimer); this.settleReady.resolve(); }
    else if (message.broken !== undefined) this.end(new Error(String(message.broken)));
    else if (typeof message.id === 'number') {
      const call = this.calls.get(message.id);
      this.calls.delete(message.id);
      if (typeof message.text === 'string' && message.text.length <= ANSWER_MAX_CHARS) call?.resolve(message.text);
      else call?.reject(new Error(String(message.error ?? 'The rules gave no answer.').slice(0, 500)));
    }
  };
}
