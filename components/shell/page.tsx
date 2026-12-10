import type { ReactNode } from "react";

/**
 * The body of a page inside the shell: the console's width, padding and vertical rhythm, the same on every page.
 * The shell's <main> has no padding of its own, so a canvas page can fill it; a page of sections wraps itself in this.
 */
export function PageBody({ children, wide = false }: { children: ReactNode; /** Tables and boards that use the full width. */ wide?: boolean }) {
  return <div className={`mx-auto flex w-full min-w-0 flex-col gap-5 px-4 py-5 sm:px-6 sm:py-6 ${wide ? "max-w-none" : "max-w-[1440px]"}`}>{children}</div>;
}
