import type { Metadata } from "next";
import { connection } from "next/server";
import { headers } from "next/headers";
import "./globals.css";
import { Chrome } from "@/components/chrome";
import { InlineScript } from "@/components/inline-script";
import { KitRoot } from "@/components/kit/KitRoot";
import { ASSISTANT_ATTRIBUTE, ORIGIN_NOT_SET, serverOrigin } from "@/lib/site";
import { mayReadFrame, serverAccent, serverAssistant } from "@/lib/accent-server";
import { GATE_HEADER, SESSION_HEADER, unpackSession } from "@/lib/session-check";

export const metadata: Metadata = {
  title: "Saros",
  description: "The console for security workloads carried out by agents: approvals by named roles, limits enforced outside the model, and a record of every decision.",
};

/**
 * Rendered per request (`connection()`), never prerendered at build: the page carries PUBLIC_ORIGIN as the server
 * environment holds it now, in the <html> attribute `publicOrigin()` (lib/site.ts) reads in the browser. proxy.ts
 * answers 503 with ORIGIN_NOT_SET before any page renders when it is unset; the throw here is the same rule for a
 * request that reaches the layout another way.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const origin = serverOrigin();
  if (!origin) throw new Error(ORIGIN_NOT_SET);
  // The appearance and the assistant's availability, read here in parallel as the person asking, so the browser does
  // not spend first-load requests on them (contracts/11 P8). Either is unknown (null) when not read within
  // ACCENT_READ_MS: the frame then asks for it once.
  // Neither is asked for the pages of the way in, nor when proxy.ts could not learn who is there: nobody is, as far as this
  // page knows, and a service that does not answer must not hold up the page that says so.
  const incoming = await headers();
  const gate = incoming.get(GATE_HEADER);
  // The person the service confirmed for this very request (lib/session-check.ts). Without one the frame is not drawn.
  const seed = gate === "in" ? unpackSession(incoming.get(SESSION_HEADER)) : null;
  // Nor for somebody who may not read them (no role in Saros): asking would only put a refusal on record under their name.
  const asks = gate === "open" || (gate === "in" && mayReadFrame(seed));
  const [accent, assistant] = asks ? await Promise.all([serverAccent(incoming), serverAssistant(incoming)]) : [seed?.accent ?? null, null];
  return (
    <html
      lang="en"
      data-public-origin={origin}
      suppressHydrationWarning
      className="h-full antialiased"
      data-accent={accent ? "on" : "off"}
      data-accent-known={accent === null ? undefined : "server"}
      {...{ [ASSISTANT_ATTRIBUTE]: assistant ? JSON.stringify(assistant) : undefined }}
      data-theme="light"
    >
      <head>
        <InlineScript html={`try{var d=document.documentElement.dataset;if(!d.accentKnown){var a=localStorage.getItem("af.ui.accent");if(a)d.accent=a;}}catch(e){}`} />
      </head>
      {/* "ar": the design system's root class (components/kit/kit.css); KitRoot holds its layers and toasts. */}
      <body className="ar min-h-full font-sans">
        <KitRoot>
          <Chrome seed={seed} bare={gate === "failed"}>{children}</Chrome>
        </KitRoot>
      </body>
    </html>
  );
}
