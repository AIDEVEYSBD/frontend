"use client";

import { createContext, useContext } from "react";
import type { Here } from "@/components/shell/nav";

/**
 * Where the person is in the navigation, as the shell resolved it (components/shell/nav.ts `resolve`), for the parts of a page
 * that depend on it: the page header takes its default title from it and leaves the tabs to the shell on an area page.
 * Outside the shell (open pages, tests) it is `none`.
 */
export const ShellHere = createContext<Here>({ kind: "none" });

export function useShellHere(): Here {
  return useContext(ShellHere);
}
