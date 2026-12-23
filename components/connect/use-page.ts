"use client";

import { useEffect, useState } from "react";
import { readConnect, said, type ConnectPage } from "@/lib/api/connect";

/**
 * One app's Connect answer, for a screen that shows a part of it. `page` is null until it answers; `error` says why it did not.
 * `version`: anything that is another value once the app has changed. It is read again then, and the answer from before the change is dropped at once.
 */
export function useConnectPage(reference: string | null, version: unknown = null): { page: ConnectPage | null; error: string } {
  const [got, setGot] = useState<{ ref: string; version: unknown; page: ConnectPage | null; error: string }>({ ref: "", version: null, page: null, error: "" });
  useEffect(() => {
    if (!reference) return;
    let live = true;
    readConnect(reference).then(
      (page) => live && setGot({ ref: reference, version, page, error: "" }),
      (e: unknown) => live && setGot({ ref: reference, version, page: null, error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, [reference, version]);
  return got.ref === reference && Object.is(got.version, version) ? got : { page: null, error: "" };
}
