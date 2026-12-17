"use client";
import { Failure, NotConnected } from "./pending";
import { notBuiltDoorOf } from "@/lib/api/client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Status } from "./ui";
import { EmptyState } from "./overlays";
import { PageHeader } from "./section";
import { usePageFacts } from "./assistant";
import { ChatPane } from "./chat-pane";
import { WorkloadChat } from "./chat-workload";
import { listApplications, type Application } from "@/lib/api/l4";
import { useSession } from "@/lib/use-session";

/**
 * Chat (feature 2.3): two things a person can talk to.
 *
 * The chatbots registered on this deployment, read from the applications
 * register as the Applications page reads it. A person with `run` talks to
 * one through `POST /api/apps/{id}/chat`, which takes exactly the gateway's
 * path (components/chat-pane.tsx): its registered prompt, its first model,
 * its data class, rate and budget, its screening, every turn journalled
 * under the person's name.
 *
 * And a security workload, asked to do something in plain words
 * (components/chat-workload.tsx).
 *
 * The "Ask" drawer on every page is a third thing and not this: it answers
 * questions about the console itself.
 */

function ChatBody() {
  const params = useSearchParams();
  const router = useRouter();
  const { session } = useSession();
  const [apps, setApps] = useState<Application[] | null>(null);
  const [error, setError] = useState("");
  const wanted = params.get("app") ?? "";

  const load = useCallback(() => {
    listApplications()
      .then((rows) => {
        setApps(rows);
        setError("");
      })
      .catch((e: Error) => {
        setApps([]);
        setError(e.message);
      });
  }, []);
  useEffect(load, [load]);

  // Chat talks to registered chatbots only; a RAG app calls the gateway with its own key.
  const chatbots = (apps ?? []).filter((a) => a.class === "chatbot" && a.source === "application");
  const selected = chatbots.find((a) => a.id === wanted) ?? chatbots[0] ?? null;
  const me = session ? session.email || session.sub : "";

  usePageFacts({ chatbots: apps ? chatbots.length : "loading", selected: selected?.id ?? null });

  const pick = (id: string) => router.replace(`/chat?app=${encodeURIComponent(id)}`, { scroll: false });

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader title="Chat">Talk to a registered chatbot, or ask a workload in plain words.</PageHeader>

      {/* The applications register is built in a later phase: its 501 reads as "not built", never as an empty register. */}
      {error && notBuiltDoorOf(error) ? (
        <NotConnected door={{ method: "GET", path: notBuiltDoorOf(error)?.path ?? "/api/applications" }} compact title="Chatbots: not built yet" />
      ) : error ? (
        <Failure what="The applications register could not be read" message={error} />
      ) : null}

      {apps === null && <p className="rounded-md border border-line bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-faint">Reading the applications register…</p>}

      {apps !== null && !error && chatbots.length === 0 && (
        <EmptyState
          title="No chatbot is registered on this deployment"
          detail="Register one on the Applications page."
          action={
            <Button size="sm" variant="solid" tone="ink" href="/workloads?tab=chatbot">
              Open Applications
            </Button>
          }
        />
      )}

      {chatbots.length > 0 && selected && (
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[264px_minmax(0,1fr)]">
          <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
            <div data-hue="blue" className="flex items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
              <span className="text-[12.5px] font-semibold tracking-[-0.005em]">Chatbots</span>
              <span className="tnum text-[11px] text-faint">{chatbots.length}</span>
            </div>
            {/* Two columns while the list sits above the conversation (768 to 1279), one beside it. */}
            <div className="grid max-h-[240px] grid-cols-1 overflow-y-auto md:max-h-[300px] md:grid-cols-2 xl:max-h-[560px] xl:grid-cols-1">
              {chatbots.map((a) => {
                const on = a.id === selected.id;
                const model = a.policy.models[0] ?? "";
                return (
                  <button
                    key={a.id}
                    type="button"
                    aria-current={on || undefined}
                    onClick={() => pick(a.id)}
                    className={`focusable flex min-w-0 cursor-pointer flex-col gap-0.5 border-b border-line px-4 py-2.5 text-left last:border-b-0 md:max-xl:odd:border-r md:max-xl:[&:nth-last-child(2):nth-child(odd)]:border-b-0 ${on ? "bg-raise/80" : "hover:bg-raise/50"}`}
                  >
                    {/* Names, IDs and owners wrap whole rather than being cut. */}
                    <span className="flex items-start gap-2">
                      <span className="min-w-0 text-[12px] font-medium break-words text-fg">{a.name}</span>
                      <span className="grow" />
                      <span className="flex shrink-0 pt-px">{a.blocked ? <Status tone="err">blocked</Status> : <Status tone="ok">admitted</Status>}</span>
                    </span>
                    <span title={a.id} className="font-mono text-[10.5px] break-all text-faint">{a.id}</span>
                    <span className="text-[10.5px] break-words text-faint">
                      {model} · {a.policy.data_class}
                      {a.owner ? ` · ${a.owner}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="border-t border-line px-4 py-2 text-[10.5px] leading-[1.5] text-ghost">
              Chatbots on the applications register.
            </p>
          </section>

          {/* Keyed by chatbot: another chatbot is another conversation. */}
          <ChatPane key={selected.id} app={selected} me={me} />
        </div>
      )}

      <WorkloadChat />
    </div>
  );
}

export function ChatView() {
  return (
    <Suspense>
      <ChatBody />
    </Suspense>
  );
}
