import { ShellPageHeader } from "@/components/shell/header";
import { Button } from "@/components/ui";

export const metadata = { title: "Not found — Saros" };

/**
 * An address no page answers, or a page that called notFound(). Drawn in the
 * console's frame like any page, in the same place and type as the backstop
 * for a page that fails (app/error.tsx).
 */
export default function NotFound() {
  return (
    <div data-page-not-found="" className="flex min-w-0 flex-col items-start gap-3 px-4 py-7 sm:px-5">
      <ShellPageHeader title="This page could not be found." />
      <Button size="md" variant="solid" tone="ink" href="/overview">Go to overview</Button>
    </div>
  );
}
