import type { Metadata } from "next";
import { connection } from "next/server";
import { headers } from "next/headers";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Chrome } from "@/components/chrome";
import { InlineScript } from "@/components/inline-script";
import { ASSISTANT_ATTRIBUTE, ORIGIN_NOT_SET, serverOrigin } from "@/lib/site";
import { serverAccent, serverAssistant } from "@/lib/accent-server";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
});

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
  const incoming = await headers();
  const [accent, assistant] = await Promise.all([serverAccent(incoming), serverAssistant(incoming)]);
  return (
    <html
      lang="en"
      data-public-origin={origin}
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrains.variable} h-full antialiased`}
      data-accent={accent ? "on" : "off"}
      data-accent-known={accent === null ? undefined : "server"}
      {...{ [ASSISTANT_ATTRIBUTE]: assistant ? JSON.stringify(assistant) : undefined }}
      data-theme="light"
    >
      <head>
        <InlineScript html={`try{var d=document.documentElement.dataset;if(!d.accentKnown){var a=localStorage.getItem("af.ui.accent");if(a)d.accent=a;}}catch(e){}`} />
      </head>
      <body className="min-h-full font-sans">
        <Chrome>{children}</Chrome>
      </body>
    </html>
  );
}
