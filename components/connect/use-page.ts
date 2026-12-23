"use client";

import { useEffect, useState } from "react";
import { readConnect, said, type ConnectPage } from "@/lib/api/connect";

/** One app's Connect answer, read once for a screen that shows a part of it. `page` is null until it answers; `error` says why it did not. */
export function useConnectPage(reference: string | null): { page: ConnectPage | null; error: string } {
  const [got, setGot] = useState<{ ref: string; page: ConnectPage | null; error: string }>({ ref: "", page: null, error: "" });
  useEffect(() => {
    if (!reference) return;
    let live = true;
    readConnect(reference).then(
      (page) => live && setGot({ ref: reference, page, error: "" }),
      (e: unknown) => live && setGot({ ref: reference, page: null, error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, [reference]);
  return got.ref === reference ? got : { page: null, error: "" };
}
