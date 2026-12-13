import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** W3-shell-A-02 (W-deploy-25, RW-57): the console image starts from a pinned base, and Cloud Build pushes it and prints its digest. */

const ROOT = join(__dirname, "..");
const BASE = "node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070";
const BUILDER = "gcr.io/cloud-builders/docker@sha256:3aec31447a9396fe31802f3fcc2f12ce5898070fc501bb6a2b91932d6686b8b0";

describe("the console image (W3-shell-A-02)", () => {
  it("both Dockerfile stages start from the pinned base image, and no build argument carries an address", () => {
    const docker = readFileSync(join(ROOT, "Dockerfile"), "utf8");
    const froms = [...docker.matchAll(/^FROM\s+(\S+)/gm)].map((m) => m[1]);
    expect(froms).toEqual([BASE, BASE]);
    expect(docker).not.toMatch(/NEXT_PUBLIC_ORIGIN|^ARG\s/m);
  });

  it("Cloud Build builds, pushes and prints the digest with the pinned builder, and passes no address", () => {
    const build = readFileSync(join(ROOT, "deploy/console/cloudbuild.yaml"), "utf8");
    const steps = build.split(/\n(?=  - name: )/).slice(1);
    expect(steps.map((s) => s.match(/name: (\S+)/)?.[1])).toEqual([BUILDER, BUILDER, BUILDER]);
    expect(steps[0]).toContain('args: ["build", "-t", "${_IMAGE}", "."]');
    expect(steps[1]).toContain('args: ["push", "${_IMAGE}"]');
    expect(steps[2]).toContain("{{index .RepoDigests 0}}");
    expect(steps[2]).toContain("tee /workspace/console-digest");
    expect(build).toContain('paths: ["/workspace/console-digest"]');
    expect(build).not.toMatch(/NEXT_PUBLIC_ORIGIN|_ORIGIN=/);
  });
});
