import { permit } from "@/lib/server/auth";
import { systemPrompt } from "@/lib/server/assistant-prompt";
import { pageFor } from "@/lib/assistant";
import { clip } from "@/lib/server/console-tools";
import { OVERVIEW_LISTS, OVERVIEW_PAGE, OVERVIEW_READ, READS, READ_TOOL_DEFS, makeRead, overview, readDef } from "@/lib/server/assistant-reads";
import { BLOCK_TOOLS, BLOCK_TOOL_NAMES, Board, NO_BLOCK, NO_FOLLOWUPS, OVERVIEW_ID, withoutEchoes, withoutFollowups, withoutToolText } from "@/lib/server/assistant-blocks";

/**
 * The console assistant.
 *
 *   GET   /api/assistant   whether it can answer now, the model it would use or why not, and the reads it makes   view
 *   POST  /api/assistant   a question, answered from the deployment's records as server-sent events               view
 *
 * One turn: the conversation so far, the page the person is on and the live
 * facts that page loaded, against the platform's standing knowledge. The
 * model reads the deployment through read-only tools (the same APIs the
 * pages call); each read gets an id (r1, r2, …; the overview taken before
 * the turn is r0), and the platform keeps its whole result. The model shows
 * what it read as blocks (tiles, a table, bars, a chart, steps, links,
 * choices) by naming a read and where its figures are; the platform fills
 * every value from that read and checks the block (lib/server/
 * assistant-blocks.ts). It cannot act.
 *
 * The reply is server-sent `data:` frames: `{tool, args}` for each read and
 * block step, then `{delta}` with the answer's text, `{answer: {text,
 * blocks, followups}}`, and always `{done: true}` last. A failure is
 * `{error}` before `done`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reads and blocks together take at most this many rounds; the last answers in words from what was read. */
const MAX_ROUNDS = 8;
const TURN_MOST = 4000;
const ANSWER_NOW = "Answer the question now, in a few short sentences, from what you have read and the blocks you have shown. Call no tool.";
const TEXT_TABLE =
  "Your answer was not shown: its text holds a table. Show the records and figures with the show_* tools, naming the reads by their ids (r0, r1, ...), then answer again in a few sentences, without the table.";
const SHOW_FIRST = (missing: string, tools: string) =>
  `Your answer was not shown: ${missing}. Call ${tools} now, all in this one turn, naming the reads by their ids (r0, r1, ...), then give your answer again in a few short sentences. Leave the follow-up questions out of the text: they are drawn as buttons.`;
const TOOLS = [...READ_TOOL_DEFS, ...BLOCK_TOOLS];

interface Msg { role: "user" | "assistant"; content: string }
interface PageCtx { path: string; title?: string; facts?: Record<string, unknown> }

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }

function gateway() {
  const endpoint = process.env.FOUNDRY_ENDPOINT ?? "";
  const key = process.env.FOUNDRY_API_KEY || process.env.AZURE_AI_KEY || "";
  const model = process.env.ASSISTANT_MODEL ?? "gpt-4o";
  return { endpoint, key, model, reason: endpoint && key ? null : "The assistant needs the model gateway: FOUNDRY_ENDPOINT and FOUNDRY_API_KEY are not set." };
}

function pageMessage(page: PageCtx, overviewRead: string): string {
  const { path, info } = pageFor(page.path || "/");
  const facts = page.facts && Object.keys(page.facts).length ? `\nLive facts this page has loaded: ${clip(page.facts, 2500)}` : "";
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");
  return `The person is on ${info.title} (${path}). ${info.shows}${facts}\n\nThe time now is ${now} UTC.\n\nThe live overview of the deployment, read just now, is read r0 below. It holds counts, totals and spend, not lists of runs or workflows, and names no model. Answer from it directly and show blocks from it by naming read r0; make another read when something you need is not in it, and do so without asking. Each of these is answered only after its read: which controls fired, how often and why (control_firings); what the knowledge base holds (knowledge_status); what a standard, framework or source says (search_knowledge); what waits on a person (pending_gates); what is deployed (list_workflows); runs as rows (list_runs); one run (run_record); models, prices, connectors, tools and keys (configuration; model prices are US dollars per million tokens). Never mention that you hold an overview, a reading or a read; speak as the platform.\n${overviewRead}`;
}

export async function GET(req: Request) {
  { const gate = await permit(req, "view"); if (gate) return gate; }
  const g = gateway();
  return Response.json({
    available: g.reason === null,
    model: g.reason === null ? g.model : null,
    reason: g.reason,
    reads: READS.map((r) => ({ name: r.name, description: r.description })),
  });
}

export async function POST(req: Request) {
  { const gate = await permit(req, "view"); if (gate) return gate; }
  const { endpoint, key, model, reason } = gateway();
  if (reason) return Response.json({ error: reason }, { status: 503 });

  let body: { messages?: Msg[]; page?: PageCtx };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "expected {messages, page}" }, { status: 400 });
  }
  const history = (body.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content.slice(0, TURN_MOST) }));
  if (!history.length || history[history.length - 1].role !== "user" || !history[history.length - 1].content.trim()) {
    return Response.json({ error: "the last message must be from the user" }, { status: 400 });
  }
  const origin = process.env.ASSISTANT_SELF_ORIGIN || new URL(req.url).origin;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (obj: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          open = false; // the person closed the stream
        }
      };
      const board = new Board();
      try {
        board.note(OVERVIEW_READ, {}, { answer: await overview(origin) }, OVERVIEW_LISTS, OVERVIEW_PAGE, OVERVIEW_ID);
        const messages: ChatMessage[] = [
          { role: "system", content: systemPrompt() },
          { role: "system", content: pageMessage(body.page ?? { path: "/" }, board.shown(OVERVIEW_ID, 9000)) },
          ...history.map((m) => (m.role === "user" ? { role: "user" as const, content: m.content } : { role: "assistant" as const, content: m.content })),
        ];
        const final = (content: string) => {
          // The platform writes no em dashes (the conduct rule); one the model writes anyway becomes a comma.
          const text = withoutEchoes(withoutFollowups(withoutToolText(content), board.followups), board.blocks).replace(/\s*\u2014\s*/g, ", ");
          const made = board.answer();
          send({ delta: text });
          send({ answer: { text, blocks: made.blocks, followups: made.followups } });
        };

        for (let round = 0; round < MAX_ROUNDS; round++) {
          // The last round answers from what was read: no further tool call.
          const last = round === MAX_ROUNDS - 1;
          if (last) messages.push({ role: "system", content: ANSWER_NOW });
          const call = () =>
            fetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json", "api-key": key, authorization: `Bearer ${key}` },
              body: JSON.stringify({ model, messages, tools: round === 0 ? READ_TOOL_DEFS : TOOLS, tool_choice: last ? "none" : "auto", stream: true, max_tokens: 2000, temperature: 0.2 }),
              signal: AbortSignal.timeout(90_000),
            });
          let res: Response;
          try {
            res = await call();
            if (res.status >= 500 || res.status === 429) {
              await new Promise((r) => setTimeout(r, 1200));
              res = await call();
            }
          } catch {
            await new Promise((r) => setTimeout(r, 1200));
            res = await call();
          }
          if (!res.ok || !res.body) {
            const text = await res.text().catch(() => "");
            let msg = `gateway HTTP ${res.status}`;
            try { msg = String(JSON.parse(text)?.error?.message ?? msg); } catch { /* keep the status */ }
            send({ error: msg.slice(0, 300) });
            return;
          }

          // Read the gateway's stream: the text is held until the answer is final (a first answer may go back to the model);
          // tool-call fragments accumulate by index until the turn finishes.
          let content = "";
          const calls = new Map<number, ToolCall>();
          let finish = "";
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (!line.startsWith("data:")) continue;
              const payload = line.slice(5).trim();
              if (payload === "[DONE]") continue;
              let j: { choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[] };
              try { j = JSON.parse(payload); } catch { continue; }
              const ch = j.choices?.[0];
              if (!ch) continue;
              if (ch.delta?.content) content += ch.delta.content;
              for (const tc of ch.delta?.tool_calls ?? []) {
                const cur = calls.get(tc.index) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
                if (tc.id) cur.id = tc.id;
                if (tc.function?.name) cur.function.name += tc.function.name;
                if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
                calls.set(tc.index, cur);
              }
              if (ch.finish_reason) finish = ch.finish_reason;
            }
          }

          if (calls.size) {
            if (last) {
              send({ error: `the model asked for reads and blocks ${MAX_ROUNDS} rounds running without answering, so it was stopped` });
              return;
            }
            const list = [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c);
            messages.push({ role: "assistant", content: content || null, tool_calls: list });
            // The reads of a batch run first, in order, then its blocks, so a block may name a read asked for in the same batch;
            // the answers go back in the order the calls came.
            const results = new Map<ToolCall, string>();
            const isBlock = (c: ToolCall) => BLOCK_TOOL_NAMES.includes(c.function.name);
            for (const c of [...list.filter((c) => !isBlock(c)), ...list.filter(isBlock)]) {
              let args: Record<string, unknown> | null = null;
              try {
                const parsed = JSON.parse(c.function.arguments || "{}");
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
              } catch { /* answered below */ }
              send({ tool: c.function.name, args: args ?? {} });
              let result: string;
              if (args === null) result = JSON.stringify({ error: "the arguments were not a JSON object; call the tool again with valid arguments" });
              else if (isBlock(c)) result = JSON.stringify(board.compose(c.function.name, args));
              else {
                const def = readDef(c.function.name);
                if (!def) result = JSON.stringify({ error: `there is no tool called ${c.function.name}` });
                else {
                  const rid = board.note(def.name, args, await makeRead(origin, def.name, args), def.lists, def.page(args));
                  result = board.shown(rid);
                }
              }
              results.set(c, result);
            }
            for (const c of list) messages.push({ role: "tool", tool_call_id: c.id, content: results.get(c) ?? JSON.stringify({ error: "no answer" }) });
            continue;
          }

          if (finish === "length") {
            send({ error: "the answer was cut short by the length limit, so it is not shown" });
            return;
          }
          if (finish && finish !== "stop") {
            send({ error: `the model ended its reply with "${finish}", so the reply is not used` });
            return;
          }
          if (!content.trim()) {
            send({ error: "the model answered with no text" });
            return;
          }
          if (last) {
            final(content);
            return;
          }
          if (board.textTable(content)) {
            messages.push({ role: "assistant", content }, { role: "system", content: TEXT_TABLE });
            continue;
          }
          const missing = board.unshown(content);
          if (missing.length) {
            const tools = [missing.includes(NO_BLOCK) ? "the show_* tools" : "", missing.includes(NO_FOLLOWUPS) ? "suggest_followups" : ""].filter(Boolean).join(" and ");
            messages.push({ role: "assistant", content }, { role: "system", content: SHOW_FIRST(missing.join(" and "), tools) });
            continue;
          }
          final(content);
          return;
        }
      } catch (e) {
        send({ error: String((e as Error).message ?? e).slice(0, 300) });
      } finally {
        send({ done: true });
        if (open) {
          try { controller.close(); } catch { /* already closed */ }
        }
      }
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
