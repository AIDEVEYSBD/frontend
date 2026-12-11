import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
