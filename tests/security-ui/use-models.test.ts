import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { steerModelOptions } from "@/components/steer";
import { MODELS_WAIT_MS, offeredModelsOf, useModels } from "@/lib/use-models";
import { answer, page, stubFetch } from "./harness";

/** The offered models every picker reads (GET /api/config): `cleared_for` mapped, unknown kept unknown, and a bounded wait. */

describe("useModels", () => {
  let p: ReturnType<typeof page>;
  beforeEach(() => (p = page()));
  afterEach(() => p.close());

  const recorded = {
    models: [
      { id: "gpt-4.1", label: "GPT 4.1", class: "large", provider: "gateway", price_in: 2, price_out: 8, cleared_for: ["public", "internal", "confidential"] },
      { id: "small-1", label: "Small", class: "small" },
    ],
    default_model: "gpt-4.1",
    class_defaults: { large: "gpt-4.1" },
  };

  it("maps cleared_for from a recorded /api/config answer, with a missing value read as unknown", async () => {
    stubFetch(() => answer(200, recorded));
    let seen: ReturnType<typeof useModels> | null = null;
    const Probe = () => {
      seen = useModels();
      return null;
    };
    p.mount(Probe);
    await p.wait(0);
    const got = seen as unknown as ReturnType<typeof useModels>;
    expect(got.read).toBe(true);
    expect(got.error).toBe("");
    expect(got.models.map((m) => [m.id, m.cleared_for])).toEqual([
      ["gpt-4.1", ["public", "internal", "confidential"]],
      ["small-1", null],
    ]);
    expect(got.defaultModel).toBe("gpt-4.1");
    expect(got.classDefaults).toEqual({ large: "gpt-4.1" });
  });

  it("a read that does not answer within the bound ends in an error state naming GET /api/config", async () => {
    const asked = stubFetch(() => new Promise<Response>(() => {}));
    let seen: ReturnType<typeof useModels> | null = null;
    const Probe = () => {
      seen = useModels();
      return null;
    };
    p.mount(Probe);
    await p.wait(MODELS_WAIT_MS - 1);
    expect((seen as unknown as ReturnType<typeof useModels>).error).toBe("");
    await p.wait(1);
    const got = seen as unknown as ReturnType<typeof useModels>;
    expect(got.read).toBe(false);
    expect(got.error).toBe(`GET /api/config did not answer within ${MODELS_WAIT_MS / 1000} s`);
    expect(asked.map((a) => a.url)).toEqual(["/api/config"]);
  });

  it("a refused read says the service's sentence and the door", async () => {
    stubFetch(() => answer(403, { error: "viewing the configuration needs the 'view' permission" }));
    let seen: ReturnType<typeof useModels> | null = null;
    const Probe = () => {
      seen = useModels();
      return null;
    };
    p.mount(Probe);
    await p.wait(0);
    expect((seen as unknown as ReturnType<typeof useModels>).error).toBe("viewing the configuration needs the 'view' permission (403 from GET /api/config)");
  });
});

describe("offeredModelsOf", () => {
  it("an answer without a model list is an error, never an empty offer", () => {
    expect(() => offeredModelsOf({ default_model: "x" })).toThrow(/without a list of models/);
    expect(offeredModelsOf({ models: [] })).toEqual({ models: [], defaultModel: "", classDefaults: {} });
  });
});

describe("a stalled model read can be read again (W3-security-ui-14)", () => {
  let p: ReturnType<typeof page>;
  beforeEach(() => (p = page()));
  afterEach(() => p.close());

  it("retry() after the wait sends one new GET and fills the list", async () => {
    let stalled = true;
    const asked = stubFetch(() => (stalled ? new Promise<Response>(() => {}) : answer(200, { models: [{ id: "gpt-4.1", label: "GPT 4.1" }], default_model: "gpt-4.1" })));
    let seen: ReturnType<typeof useModels> | null = null;
    p.mount(() => ((seen = useModels()), null));
    await p.wait(MODELS_WAIT_MS);
    const first = seen as unknown as ReturnType<typeof useModels>;
    expect(first.error).toBe(`GET /api/config did not answer within ${MODELS_WAIT_MS / 1000} s`);
    expect(asked).toHaveLength(1);
    stalled = false;
    await p.wait(0);
    expect(asked).toHaveLength(1); // nothing is asked again on its own
    first.retry();
    await p.wait(0);
    const got = seen as unknown as ReturnType<typeof useModels>;
    expect(asked.map((a) => a.url)).toEqual(["/api/config", "/api/config"]);
    expect(got.error).toBe("");
    expect(got.read).toBe(true);
    expect(got.models.map((m) => m.id)).toEqual(["gpt-4.1"]);
  });
});

describe("a model the service will refuse now (W3-security-ui-29)", () => {
  // GET /api/config as the I2 service answers it with one model held by its admission probe (fixtures/i2, record_i2.py).
  const held = JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", "config-held.json"), "utf8")) as { status: number; body: unknown };
  const failed = JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", "config-held-failed.json"), "utf8")) as { status: number; body: unknown };

  it("unusable is parsed from the recorded answer; a usable model reads null", () => {
    expect(held.status).toBe(200);
    const read = offeredModelsOf(held.body);
    const m = read.models.find((x) => x.id === "held-model")!;
    expect(m.unusable).toBe("the model 'held-model' is held until its admission probe passes");
    expect(read.models.filter((x) => x.id !== "held-model").every((x) => x.unusable === null)).toBe(true);
    const more = offeredModelsOf(failed.body).models.filter((x) => x.unusable).map((x) => x.id);
    expect(more.length).toBeGreaterThan(1);
  });

  it("the steer picker marks the held model as not usable, with the service's sentence, and Apply stays off for it", () => {
    const read = offeredModelsOf(held.body);
    const options = steerModelOptions(read.models, true, "");
    expect(options.find((o) => o.value === "held-model")!.label).toBe("Held model · not usable: the model 'held-model' is held until its admission probe passes");
    for (const o of options.filter((x) => x.value && x.value !== "held-model")) expect(o.label).not.toMatch(/not usable/);
    const src = readFileSync(join(__dirname, "..", "..", "components", "steer.tsx"), "utf8");
    expect(src).toMatch(/disabled=\{!model \|\| busy !== null \|\| unusable !== null\}/);
  });
});
