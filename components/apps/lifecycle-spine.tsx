"use client";

import { useEffect, useState } from "react";
import { Dot } from "../kit/primitives";
import { readLifecycle, type Lifecycle } from "@/lib/api/workload-ceremony";
import type { Read } from "@/lib/api/access-ui";
import { spineOf, viewOf, whenText } from "@/lib/workload-ceremony";

/**
 * A workload's lifecycle as one spine (GET /api/workloads/register/{id}/lifecycle): registered, approved versions with the
 * conditions read, build declared, attested, retired. Canary does not apply to an external workload and is not drawn.
 */
export function LifecycleSpine({ id, tick }: { id: string; tick: number }) {
  const [read, setRead] = useState<{ for: string; read: Read<Lifecycle> } | null>(null);
  const key = `${id}:${tick}`;
  useEffect(() => {
    let live = true;
    void readLifecycle(id).then((r) => live && setRead({ for: key, read: r }));
    return () => {
      live = false;
    };
  }, [id, key]);
  const view = viewOf(read?.for === key ? read.read : null);
  return (
    <section className="flex flex-col gap-2" data-section="lifecycle">
      <h3 className="m-0 text-[13px] font-semibold">Lifecycle</h3>
      {view.kind === "reading" && <p className="m-0 text-[12.5px] text-faint">Reading its lifecycle…</p>}
      {view.kind === "failed" && <p className="m-0 text-[12.5px] text-err">Its lifecycle could not be read: {view.text}</p>}
      {view.kind === "ok" && (
        <ol className="m-0 flex list-none flex-col p-0">
          {spineOf(view.data).map((s, i, all) => (
            <li key={s.key} className="flex gap-3" data-stage={s.key} data-state={s.state}>
              <span className="flex w-3 flex-col items-center">
                <Dot tone={s.state === "overdue" ? "err" : "ok"} size={10} hollow={s.state === "open"} style={{ marginTop: 4 }} />
                {i < all.length - 1 && <span className="w-px grow bg-line" aria-hidden="true" />}
              </span>
              <span className="flex min-w-0 flex-col pb-3">
                <span className="text-[12.5px] font-medium text-fg">
                  {s.label}
                  {s.when && <span className="ml-2 text-[11.5px] font-normal text-faint">{whenText(s.when)}</span>}
                  {s.state === "overdue" && <span className="ml-2 text-[11.5px] font-normal text-err">overdue</span>}
                </span>
                <span className={`text-[12px] ${s.state === "overdue" ? "text-err" : "text-dim"}`}>{s.line}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
