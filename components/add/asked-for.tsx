"use client";

import { useState } from "react";
import type { AddRequest } from "@/lib/api/add-requests";
import { AddEntry, RequestsView, useRequests } from "./entry";
import { RequestDialog } from "./request-view";

/** What this person or their team asked for and has no page yet, so nobody asks a second time. A click opens the request. */
export function AskedFor({ tick, shown, onChanged }: { tick: number; /** The apps listed on the page already. */ shown: readonly string[]; onChanged: () => void }) {
  const requests = useRequests(tick);
  const [open, setOpen] = useState("");
  const [edit, setEdit] = useState<AddRequest | null>(null);
  return (
    <>
      <RequestsView list={requests.list} error={requests.error} shown={new Set(shown)} onOpen={(r) => setOpen(r.id)} />
      {open && (
        <RequestDialog
          id={open}
          onClose={() => setOpen("")}
          onEdit={(r) => {
            setOpen("");
            setEdit(r);
          }}
          onChanged={onChanged}
        />
      )}
      {edit && (
        <AddEntry
          request={edit}
          onClose={() => setEdit(null)}
          onDone={() => {
            setEdit(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}
