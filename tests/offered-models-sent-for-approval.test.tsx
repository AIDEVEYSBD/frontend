import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The offered-models save (Configuration → Models: offer, tier, prices) when the service answers 202 `{change}` because a second
 * person must approve it (`second_person_admin`): reported as sent for approval, never as saved, and the stored list shown again,
 * as the clearance panel and the other saves do.
 */
describe("configWriter: a write sent for approval", () => {
  it("is reported as sent for approval with its request, never as saved, and keeps the version", async () => {
    const { configWriter } = await import("@/components/settings");
    const events: string[] = [];
    const versions: unknown[] = [];
    const send = async (body: { version?: unknown }) => {
      versions.push(body.version);
      return { change: { id: "pc-42", target: { kind: "catalogue_model", id: "config" }, state: "proposed" } };
    };
    const w = configWriter(send, {
      saved: () => events.push("saved"),
      refused: () => events.push("refused"),
      sentForApproval: (s, more) => events.push(`sent ${s.id} ${s.target} more=${more}`),
    });
    w.seen({ version: 3 });
    await w.push({ models: [], default_model: "m" });
    await w.push({ models: [], default_model: "m" });
    expect(events).toEqual(["sent pc-42 catalogue_model config more=false", "sent pc-42 catalogue_model config more=false"]);
    expect(versions).toEqual([3, 3]); // a 202 carries no configuration: the version is not moved on
  });

  it("an applied write after one sent for approval is saved", async () => {
    const { configWriter } = await import("@/components/settings");
    const events: string[] = [];
    let n = 0;
    const send = async () => (++n === 1 ? { change: "pc-1" } : { version: 9, models: [], default_model: "m" });
    const w = configWriter(send, { saved: () => events.push("saved"), refused: () => events.push("refused"), sentForApproval: (s) => events.push(`sent ${s.id}`) });
    await w.push({ models: [], default_model: "m" });
    await w.push({ models: [], default_model: "m" });
    expect(events).toEqual(["sent pc-1", "saved"]);
  });

  it("says when a newer change is queued behind the one sent for approval", async () => {
    const { configWriter } = await import("@/components/settings");
    const more: boolean[] = [];
    let release: () => void = () => {};
    let n = 0;
    const send = () => (++n === 1 ? new Promise<unknown>((r) => (release = () => r({ change: { id: "pc-2" } }))) : Promise.resolve({ version: 2 }));
    const w = configWriter(send, { saved: () => {}, refused: () => {}, sentForApproval: (_s, m) => more.push(m) });
    const first = w.push({ models: [], default_model: "a" });
    void w.push({ models: [], default_model: "b" });
    release();
    await first;
    expect(more).toEqual([true]);
  });

  it("a write whose answer names no change is applied, as before", async () => {
    const { configWriter } = await import("@/components/settings");
    const events: string[] = [];
    const w = configWriter(async () => ({ version: 5, models: [] }), { saved: () => events.push("saved"), refused: () => events.push("refused"), sentForApproval: () => events.push("sent") });
    await w.push({ models: [], default_model: "m" });
    expect(events).toEqual(["saved"]);
  });

  it("a refusal is still a refusal", async () => {
    const { configWriter } = await import("@/components/settings");
    const events: string[] = [];
    const w = configWriter(async () => { throw new Error("403"); }, { saved: () => events.push("saved"), refused: () => events.push("refused"), sentForApproval: () => events.push("sent") });
    await w.push({ models: [], default_model: "m" });
    expect(events).toEqual(["refused"]);
  });
});

describe("OfferedModels: what the panel does with a change sent for approval", () => {
  const body = (() => {
    const s = readFileSync(join(__dirname, "..", "components/settings.tsx"), "utf8");
    return s.slice(s.indexOf("export function OfferedModels"));
  })();

  it("shows the request, announces nothing, and reads the stored list again", () => {
    const start = body.indexOf("sentForApproval: (s, more) =>");
    const handler = body.slice(start, body.indexOf("    });", start)); // the handler alone, up to the end of writer.listen({...})
    expect(handler).toMatch(/setSent\(s\)/);
    expect(handler).toMatch(/if \(!more\) reloadConfig\(\)/);
    expect(handler).not.toMatch(/setSavedTick|announceConfig|onChanged/);
    expect(body).toMatch(/<SentForApprovalLine sent=\{sent\} what="The change to the offered models" \/>/);
  });

  it("an applied save clears the request line", () => {
    const saved = body.slice(body.indexOf("saved: () => {"), body.indexOf("saved: () => {") + 200);
    expect(saved).toMatch(/setSent\(null\)/);
  });
});
