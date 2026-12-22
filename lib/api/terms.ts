import { readDoor, type Read } from "./access-ui";

/** One control the use case's autonomy tier asks for. `met` null: it cannot apply here, or is not due yet; never "met". */
export interface TierControl {
  title: string;
  met: boolean | null;
  detail: string;
}

/** One gate of the use case, whether the workload's policy holds it, and what of it is only recorded. */
export interface GateTerm {
  gate: string;
  held: boolean;
  detail: string;
  record: { label: string; value: string }[];
}

/** How an approved workload stands against its use case now (backend workloads/terms.py `standing`). `lacks` warns; nothing is stopped. */
export interface Terms {
  useCase: string | null;
  tier: { set: boolean; name: string; why: string; controls: TierControl[] };
  gates: GateTerm[];
  lacks: string[];
  /** The tool servers said to reach safety systems and OT ("Not set" until someone says), and why a granted tool is refused; null when the service does not say. */
  boundary: { safety: string; ot: string; refused: string } | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

const RECORD: Record<string, string> = { threshold: "Threshold", approver_role: "Answered by", timeout_minutes: "Timeout (minutes)", on_timeout: "If nobody answers", escalate_to: "Escalates to" };

/** The standing in a lifecycle answer; null for a workload with no approved version, and "absent" when the service does not say. */
export function termsOf(body: unknown): Terms | null | "absent" {
  const o = obj(body);
  if (!("terms" in o)) return "absent";
  if (o.terms === null) return null;
  const t = obj(o.terms);
  const tier = obj(t.tier);
  const set = tier.judged === true;
  return {
    useCase: t.use_case ? str(obj(t.use_case).name) : null,
    tier: {
      set,
      name: set ? [str(tier.tier), str(tier.name)].filter(Boolean).join(" ") : "Not set",
      why: str(tier.why),
      controls: list(tier.requires).map((c) => ({ title: str(c.title), met: typeof c.met === "boolean" ? c.met : null, detail: str(c.detail) })),
    },
    gates: list(t.gates).map((g) => ({
      gate: str(g.gate),
      held: g.held === true,
      detail: str(g.detail),
      record: Object.entries(obj(g.record)).filter(([, v]) => str(v)).map(([k, v]) => ({ label: RECORD[k] ?? k.replace(/_/g, " "), value: str(v) })),
    })),
    lacks: Array.isArray(t.lacks) ? t.lacks.map(str).filter(Boolean) : [],
    boundary: t.boundary ? { safety: str(obj(t.boundary).safety), ot: str(obj(t.boundary).ot), refused: str(obj(t.boundary).refused) } : null,
  };
}

export const readTerms = (id: string): Promise<Read<Terms | null | "absent">> => readDoor("/api/workloads/register/{id}/lifecycle", `/api/workloads/register/${encodeURIComponent(id)}/lifecycle`, termsOf);
