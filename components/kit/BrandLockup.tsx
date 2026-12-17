"use client";

import type { CSSProperties } from "react";
import { BrandLockup as ProductLockup } from "@/components/brand";
import { Mark } from "./primitives";
import "./brand.css";

/**
 * The brand in the top-left of every screen: the product's own lockup (components/brand.tsx), the wordmark, a
 * rule, then the name over the sub-line. `rail`: the mark alone, sized to fit a collapsed sidebar.
 */
export function BrandLockup({ rail = false, style }: { rail?: boolean; style?: CSSProperties }) {
  if (rail) {
    return <span className="ar-brand" data-brand="rail" style={style}><Mark /></span>;
  }
  return (
    <span className="ar-brand" data-brand="lockup" style={style}>
      <ProductLockup />
    </span>
  );
}
