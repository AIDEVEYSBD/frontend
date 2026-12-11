import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/**
 * Settings is part of Configuration now: the deployment, its controls and the console's appearance are the Settings
 * tab there (components/configuration.tsx, nav: Settings › Settings), and this address lands on it with whatever query
 * it carried.
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/configuration?tab=deployment", await searchParams));
}
