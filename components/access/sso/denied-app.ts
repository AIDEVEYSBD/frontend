/**
 * The one thing `/sso/denied` takes from its address: `app`, as text, at most 200 characters. `next`, `url`, `redirect_uri`
 * and every other parameter are ignored, so no address from the query can become a link (W3-access-ui-35).
 */
export function deniedAppOf(q: Record<string, string | string[] | undefined>): string {
  const v = q.app;
  const app = typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : "";
  return app.trim().slice(0, 200);
}
