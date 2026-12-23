import type { ReactNode } from "react";

/**
 * The apps whose sign-in an access change changes, as the service stored it with the request (`subject.signins`): each address, key and
 * certificate as it is now and as it would be. A connection of an app that stays as it is isn't shown.
 */
type Obj = Record<string, unknown>;
interface Row {
  k: string;
  was: string[];
  now: string[];
}
export interface SignInChange {
  app: string;
  opens: boolean;
  connections: { name: string; rows: Row[] }[];
}

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map(str).filter(Boolean);

const certificate = (v: unknown): string[] => {
  const c = obj(v);
  return str(c.sha256) ? [`${str(c.subject) || "A certificate"}${str(c.expires_at) ? `, expires ${str(c.expires_at).slice(0, 10)}` : ""}, fingerprint ${str(c.sha256)}`] : [];
};

const FIELDS: readonly (readonly [string, (c: Obj) => string[]])[] = [
  ["Returns people to", (c) => [...strs(c.redirect_uris), ...strs(c.acs_urls)]],
  ["After sign-out", (c) => strs(c.post_logout_redirect_uris)],
  ["Home page", (c) => strs(c.home_url)],
  ["Sign-out", (c) => strs(c.slo_url)],
  ["Sign-out notices", (c) => [...strs(c.backchannel_logout_uri), ...strs(c.slo_backchannel_url)]],
  ["Reads its keys at", (c) => strs(c.jwks_uri)],
  ["Keys", (c) => objs(c.keys).map((x) => [str(x.kid), `fingerprint ${str(x.sha256)}`].filter(Boolean).join(", "))],
  ["Certificate", (c) => certificate(c.certificate)],
];

const idOf = (c: Obj): string => str(c.client_id) || str(c.entity_id);
/** SAML has one connection an app, so a new entity id is a change of it, not another connection. */
const keyOf = (c: Obj): string => str(c.client_id) || "saml";
const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

export function signInChanges(v: unknown): SignInChange[] {
  return objs(v).map((a) => {
    const was = new Map(objs(a.was).map((c) => [keyOf(c), c]));
    const now = new Map(objs(a.now).map((c) => [keyOf(c), c]));
    const connections = [...new Set([...was.keys(), ...now.keys()])].flatMap((k) => {
      const [b, n] = [was.get(k) ?? {}, now.get(k) ?? {}];
      const rows = [{ k: b.protocol === "saml" || n.protocol === "saml" ? "Entity ID" : "Client", was: strs(idOf(b)), now: strs(idOf(n)) }, ...FIELDS.map(([name, of]) => ({ k: name, was: of(b), now: of(n) }))];
      return rows.every((r) => same(r.was, r.now)) ? [] : [{ name: str(n.name) || str(b.name), rows: rows.filter((r) => r.was.length || r.now.length) }];
    });
    return { app: str(a.label) || str(a.app), opens: a.opens === true, connections };
  });
}

const Values = ({ head, of }: { head?: string; of: string[] }): ReactNode => (
  <span className="flex min-w-0 flex-col break-all">
    {head && <span className="text-faint">{head}</span>}
    {of.length ? of.map((x) => <span key={x}>{x}</span>) : <span>none</span>}
  </span>
);

export function SignInFacts({ signins }: { signins: unknown }) {
  return signInChanges(signins).map((a, i) => (
    <section key={i} data-signin={a.app} className="border-b border-line py-1.5 text-[12px]">
      <h3 className="font-medium text-fg">{a.opens ? `${a.app} goes live` : `Sign-in of ${a.app} changes`}</h3>
      {a.connections.map((c, j) => (
        <div key={j} className="flex flex-col">
          {c.rows.map((r) => (
            <div key={r.k} data-fact={r.k} className="grid grid-cols-[140px_1fr] gap-3 py-1 max-sm:grid-cols-1 max-sm:gap-0.5">
              <span className="text-faint">{r.k}</span>
              {a.opens || same(r.was, r.now) ? (
                <Values of={r.now} />
              ) : (
                <span className="flex min-w-0 flex-col gap-1 text-fg">
                  <Values head="Now" of={r.was} />
                  <Values head="After approval" of={r.now} />
                </span>
              )}
            </div>
          ))}
        </div>
      ))}
    </section>
  ));
}
