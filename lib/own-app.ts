"use client";

import { createContext, useContext } from "react";

/**
 * Set around records shown on an app's own page (components/connect/records.tsx). Its reader may hold no role in Saros, so the shared
 * record components draw no link to a general page there, read no register, and offer nothing that changes a record.
 */
export interface OwnApp {
  id: string;
  name: string;
  /** Open one of this app's runs over the page. */
  openRun: (id: string) => void;
}

const Context = createContext<OwnApp | null>(null);
export const OwnAppProvider = Context.Provider;
export const useOwnApp = (): OwnApp | null => useContext(Context);

/** The run a console address opens, or "". Pure. */
export function runInHref(href: string): string {
  const [path, query = ""] = href.split("?");
  return path === "/runs" ? (new URLSearchParams(query).get("id") ?? "") : "";
}
