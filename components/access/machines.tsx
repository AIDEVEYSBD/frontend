"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { DrillModal } from "../drill";
import { readGrants, readMachines, type Grant, type Machine } from "@/lib/api/access-ui";
import { AccessPage, Answered, Fact, GrantTable, Notice, RowOpen, useRead } from "./parts";
import { GrantDetail, GrantDialog } from "./grants";
import { day } from "./logic";

/**
 * Machine principals: API keys, trusted-issuer services, attached agents and applications that act on Saros, each
 * with a platform id created on first use. A row opens it in a modal with its grants (read from the grants door by
 * principal) and the app it is bound to for the external doors. Keys themselves are minted and revoked under Keys and
 * credentials.
 */
export function MachinesView() {
  const [now] = useState(() => Date.now());
  const { read, reload } = useRead(() => readMachines());
  const [open, setOpen] = useState<Machine | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  return (
    <AccessPage title="Machines" line="Keys, services and workloads that act here.">
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <Answered read={read} what="The machine principals could not be read">
        {(machines) =>
          !machines.length ? (
            <p className="text-[12px] text-dim">No machine has acted here yet.</p>
          ) : (
            <section className="overflow-hidden rounded-lg border border-line bg-surface elev-1">
              <div className="af-scroll-x">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[10.5px] text-faint">
                      <th className="px-4 py-2 font-medium">Name</th>
                      <th className="px-4 py-2 font-medium">Kind</th>
                      <th className="px-4 py-2 font-medium">Reference</th>
                      <th className="px-4 py-2 font-medium">Bound to</th>
                      <th className="px-4 py-2 font-medium">First seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {machines.map((m) => (
                      <tr key={m.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50" onClick={() => setOpen(m)}>
                        <td className="px-4 py-2">
                          <RowOpen label={`Open ${m.name}`} onOpen={() => setOpen(m)}>
                            {m.name}
                          </RowOpen>
                        </td>
                        <td className="px-4 py-2">
                          <Tag>{m.kind}</Tag>
                        </td>
                        <td className="px-4 py-2">{m.ref ? <Mono className="text-[11px]">{m.ref}</Mono> : "—"}</td>
                        <td className="px-4 py-2 text-dim">{m.boundApp ?? "no app"}</td>
                        <td className="tnum px-4 py-2 whitespace-nowrap text-dim">{day(m.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )
        }
      </Answered>
      {open && (
        <MachineModal
          machine={open}
          now={now}
          onClose={() => setOpen(null)}
          onChanged={(text) => {
            setNotice({ tone: "ok", text });
            setOpen(null);
            reload();
          }}
        />
      )}
    </AccessPage>
  );
}

function MachineModal({ machine: m, now, onClose, onChanged }: { machine: Machine; now: number; onClose: () => void; onChanged: (text: string) => void }) {
  const { read } = useRead(() => readGrants({ principal: `machine:${m.id}`, state: "all" }), [m.id]);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <DrillModal
      title={m.name}
      subtitle={`${m.kind}${m.ref ? ` · ${m.ref}` : ""}`}
      size="lg"
      onClose={onClose}
      actions={
        <Button size="sm" variant="solid" tone="ink" permission="iam" onClick={() => setAdding(true)}>
          Grant access
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <div>
          <Fact k="Kind">{m.kind}</Fact>
          <Fact k="Reference">{m.ref ? <Mono className="text-[11px]">{m.ref}</Mono> : "—"}</Fact>
          <Fact k="Bound to">{m.boundApp ?? "no app"}</Fact>
          <Fact k="First seen">{day(m.createdAt)}</Fact>
          <Fact k="Platform id">
            <Mono className="text-[11px]">{m.id}</Mono>
          </Fact>
        </div>
        <section className="overflow-hidden rounded-md border border-line">
          <span className="block border-b border-line bg-raise/40 px-4 py-1.5 text-[11px] font-medium text-faint">Grants</span>
          <div className={read?.state === "ok" ? "" : "p-3"}>
            <Answered read={read} what="Its grants could not be read" compact>
              {(grants) => <GrantTable grants={grants} now={now} showPrincipal={false} onOpen={setGrant} empty="This machine holds no grant of its own." />}
            </Answered>
          </div>
        </section>
      </div>
      {grant && <GrantDetail grant={grant} now={now} onClose={() => setGrant(null)} onChanged={onChanged} />}
      {adding && <GrantDialog principal={{ kind: "machine", id: m.id, label: m.name }} onClose={() => setAdding(false)} onDone={onChanged} />}
    </DrillModal>
  );
}
