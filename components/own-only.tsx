"use client";

import { whoText } from "./connect/parts";
import type { OwnOnly } from "@/lib/own-only";

/** `none`: nothing is shown beside it, so it is said that others' runs may exist. */
export function OwnOnlyLine({ own, none = false, className = "" }: { own: OwnOnly; none?: boolean; className?: string }) {
  return (
    <p className={`text-[12px] leading-[1.55] text-dim ${className}`} data-own-only={none ? "none" : "some"}>
      {none && <span className="font-medium text-fg">None of the runs you can see. There may be others. </span>}
      {own.said}
      {own.who && ` Who can give it: ${whoText(own.who)}.`}
    </p>
  );
}
