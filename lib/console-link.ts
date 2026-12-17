/**
 * A workload's own console, as the register records it (`console_url`, api/workloads.md section 2): the address a run of
 * it is set up at, opened in a new tab beside the in-console set-up. Only an http or https address with no user name or
 * password is offered as a link; anything else is said as not linked, with the reason. Pure.
 */

export type ConsoleLink =
  | { kind: "none" }
  | { kind: "link"; href: string; host: string }
  | { kind: "refused"; raw: string; why: string };

export function consoleLinkOf(raw: unknown): ConsoleLink {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { kind: "none" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: "refused", raw: text, why: "not a full web address" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { kind: "refused", raw: text, why: `a ${url.protocol.replace(/:$/, "")} address, not http(s)` };
  if (url.username || url.password) return { kind: "refused", raw: text, why: "it carries a user name or password" };
  return { kind: "link", href: url.href, host: url.host };
}
