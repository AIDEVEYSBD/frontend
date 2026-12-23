import type { WorkloadName } from "@/lib/api/names";
import { displayIn } from "@/lib/names";
import { ROLE_LABEL } from "@/lib/permissions";
import { stamp } from "@/lib/when";

/**
 * A sentence the service wrote, as a person reads it: a role by its label ("Governance admin"), a moment in the reader's own
 * time, the settings behind "no screener" as what they mean, and the workload it is about by its name. Pure.
 */
const ROLES = new RegExp(`\\b(${Object.keys(ROLE_LABEL).filter((r) => r.includes("_")).join("|")})\\b`, "g");
const MOMENT = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})(?![\w-])/g;
const NO_SCREENER = /SCREENER is model_armor and MODEL_ARMOR_TEMPLATE is not set/g;

export function saidPlainly(text: string, about = "", names: ReadonlyMap<string, WorkloadName> = new Map()): string {
  let out = text
    .replace(NO_SCREENER, "content screening is not configured in this environment")
    .replace(ROLES, (r) => ROLE_LABEL[r])
    .replace(MOMENT, (t) => stamp(t) || t);
  const name = about ? displayIn(names, about) : "";
  // The id alone, never the one a run's own id begins with.
  if (name && name !== about) out = out.replace(new RegExp(`(^|[^\\w-])${about.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "g"), (_, before: string) => `${before}${name}`);
  return out;
}
