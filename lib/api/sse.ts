/**
 * Server-sent events, parsed by hand.
 *
 * The browser's EventSource does this itself; this parser exists for the
 * places that read the same stream from a Response body (a server-side
 * consumer, a test over a recorded sample) and as the one written-down
 * statement of the wire format the backend emits:
 *
 *   event: entry\n
 *   data: {...one journal entry...}\n
 *   \n
 *   : keepalive\n          (a comment, every 15 s of silence)
 *   \n
 *   event: end\n
 *   data: {"state": ..., "error": ..., "result": ..., "suspension": ...}\n
 *   \n
 *
 * Frames end at a blank line. A frame may spread `data:` over several lines
 * (joined with "\n"); a line starting with ":" is a comment; an unknown
 * field is ignored, as the spec says.
 */

export interface SseEvent {
  /** The `event:` field, or "message" when the frame named none. */
  event: string;
  data: string;
  id?: string;
}

/** Feed chunks as they arrive; frames complete across chunk boundaries. */
export class SseParser {
  private buffered = "";

  feed(chunk: string): SseEvent[] {
    this.buffered += chunk;
    const out: SseEvent[] = [];
    for (;;) {
      // A frame ends at the first blank line; both newline conventions count.
      const m = /\r?\n\r?\n/.exec(this.buffered);
      if (!m) break;
      const frame = this.buffered.slice(0, m.index);
      this.buffered = this.buffered.slice(m.index + m[0].length);
      const ev = frameToEvent(frame);
      if (ev) out.push(ev);
    }
    return out;
  }

  /** What a stream that closed without a final blank line still held. */
  end(): SseEvent[] {
    const rest = this.buffered;
    this.buffered = "";
    const ev = rest.trim() ? frameToEvent(rest) : null;
    return ev ? [ev] : [];
  }
}

export function parseSse(text: string): SseEvent[] {
  const p = new SseParser();
  return [...p.feed(text), ...p.end()];
}

function frameToEvent(frame: string): SseEvent | null {
  let event = "";
  let id: string | undefined;
  const data: string[] = [];
  for (const raw of frame.split(/\r?\n/)) {
    if (!raw || raw.startsWith(":")) continue;
    const colon = raw.indexOf(":");
    const field = colon === -1 ? raw : raw.slice(0, colon);
    let value = colon === -1 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
    else if (field === "id") id = value;
  }
  // A frame with no data is a comment or a bare `event:` line — not dispatched.
  if (!data.length) return null;
  return { event: event || "message", data: data.join("\n"), ...(id !== undefined ? { id } : {}) };
}

/* ═══════════════════ the keepalive watchdog (contracts/12 section 5, CONTRACTS.md OQ5) ═══════════════════ */

/** The service sends a keepalive comment after 15 s of silence; two missed ones mean the stream is not getting through. */
export const KEEPALIVE_MS = 15_000;
export const SILENCE_LIMIT_MS = 2 * KEEPALIVE_MS;

/**
 * Read a server-sent event stream from a Response body and call `onFrame` for each event and `onBytes` for every
 * chunk, keepalive comments included (an EventSource hides comments, so a watchdog cannot see them through one).
 * Resolves when the stream ends; rejects when the read fails.
 */
export async function readEvents(body: ReadableStream<Uint8Array>, onFrame: (e: SseEvent) => void, onBytes: () => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onBytes();
    for (const e of parser.feed(decoder.decode(value, { stream: true }))) onFrame(e);
  }
  for (const e of parser.end()) onFrame(e);
}

/**
 * Watches a stream for silence: `touch()` on every chunk; `onSilent` fires once when nothing (not even a keepalive)
 * arrived for `limitMs`. `stop()` ends the watch.
 */
export class KeepaliveWatch {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private fired = false;

  constructor(private readonly onSilent: () => void, private readonly limitMs: number = SILENCE_LIMIT_MS) {
    this.touch();
  }

  touch(): void {
    if (this.fired) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.fired = true;
      this.timer = null;
      this.onSilent();
    }, this.limitMs);
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.fired = true;
  }
}
