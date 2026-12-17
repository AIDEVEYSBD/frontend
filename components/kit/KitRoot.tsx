"use client";

import { useState, type ReactNode } from "react";
import { LayerContext } from "./Layer";
import { ToastProvider } from "./Toast";

/**
 * The kit's root, rendered once inside <body class="ar"> (app/layout.tsx): the element the kit's layers (dialogs,
 * drawers, toasts, tips) portal into, and the toast provider. Until the root element is in the page, layers go to
 * document.body, which is inside .ar too.
 */
export function KitRoot({ children }: { children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return (
    <LayerContext.Provider value={root}>
      <ToastProvider>{children}</ToastProvider>
      <div ref={setRoot} data-layer-root="" />
    </LayerContext.Provider>
  );
}
