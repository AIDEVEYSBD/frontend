"use client";

import Link from "next/link";
import { useEffect, useId, useRef, type AriaAttributes, type MouseEvent, type ReactNode } from "react";
import { useSession } from "@/lib/use-session";
import { PartBoundary } from "./block-boundary";
import type { Permission } from "@/lib/permissions";

/* ═══════════════════ Tone system ═══════════════════
   A tone names a meaning, not a colour. Every component that can carry
   meaning accepts the same six, so a reader learns the vocabulary once. */

/**
 * `media` is the one tone that does not follow the theme: it sits on a
 * photograph under a fixed dark scrim, so it is the light canvas and ink in
 * both modes. The Photography section of the design page carves this out.
 */
export type Tone = "ink" | "run" | "ok" | "warn" | "err" | "queue" | "neutral" | "media";

const TEXT: Record<Tone, string> = {
  ink: "text-fg",
  run: "text-run",
  ok: "text-ok",
  warn: "text-warn",
  err: "text-err",
  queue: "text-queue",
  neutral: "text-dim",
  media: "text-[#fbfaf9]",
};

const DOT: Record<Tone, string> = {
  ink: "bg-fg",
  run: "bg-run",
  ok: "bg-ok",
  warn: "bg-warn",
  err: "bg-err",
  queue: "bg-queue",
  neutral: "bg-faint",
  media: "bg-[#fbfaf9]",
};

/** Solid fills. Text is the theme's contrasting ground, never a tint. */
const SOLID: Record<Tone, string> = {
  ink: "bg-ink text-on-ink",
  run: "bg-run text-on-solid",
  ok: "bg-ok text-on-solid",
  warn: "bg-warn text-on-solid",
  err: "bg-err text-on-solid",
  queue: "bg-queue text-on-solid",
  neutral: "bg-raise text-fg",
  media: "bg-[#fbfaf9] text-[#1a1917]",
};

/** The design system's Chip tones (components/kit/kit.css .ar-chip): a fill and an edge of the state's colour. */
const CHIP: Record<Tone, string> = {
  ink: "border-line-strong bg-raise",
  run: "border-run-line bg-run-bg",
  ok: "border-ok-line bg-ok-bg",
  warn: "border-warn-line bg-warn-bg",
  err: "border-err-line bg-err-bg",
  queue: "border-queue-line bg-queue-bg",
  neutral: "border-line bg-transparent",
  media: "border-transparent bg-[#fbfaf9]",
};

/* ═══════════════════ Run states ═══════════════════
   One shared vocabulary for a run's condition — every page that shows a run
   uses these tones and words, so "suspended" reads the same everywhere. */

export const RUN_STATE: Record<string, { tone: Tone; label: string }> = {
  done: { tone: "ok", label: "Complete" },
  failed: { tone: "err", label: "Failed" },
  suspended: { tone: "warn", label: "Awaiting approval" },
  killed: { tone: "err", label: "Killed by operator" },
  closed: { tone: "neutral", label: "Closed at the gate" },
  running: { tone: "run", label: "Running" },
};

/* ═══════════════════ Surfaces ═══════════════════
   Drawn as the design system's Card (components/kit/primitives.tsx): flat and bordered. Elevation 1 is the flat
   card; 2 and 3 keep a shadow for what floats. */

export function Panel({
  children,
  className = "",
  elevation = 1,
  interactive = false,
}: {
  children: ReactNode;
  className?: string;
  elevation?: 0 | 1 | 2 | 3;
  interactive?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border border-line bg-surface ${elevation > 1 ? `elev-${elevation}` : ""} ${
        interactive
          ? "transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-line-strong hover:bg-[var(--ar-hover-soft)]"
          : ""
      } ${className}`}
    >
      <PartBoundary>{children}</PartBoundary>
    </div>
  );
}

/* ═══════════════════ Button ═══════════════════ */

const SIZES = {
  // A phone gets a 32px touch target for the small size.
  sm: "h-7 max-sm:h-8 gap-1.5 text-[11.5px]",
  md: "h-9 gap-2 text-[12.5px]",
  lg: "h-11 gap-2 text-[13px]",
};

/**
 * The design system's button looks (components/kit/kit.css, .ar-btn), drawn with the console's token classes so a
 * caller's className still wins. `on` is the enabled look, `off` the look of a button off with a reason (it stays
 * hoverable, so it carries no hover), `dis` the same for a natively disabled one. Written out in full: Tailwind only
 * builds classes it can read in the source.
 */
type Look = "primary" | "secondary" | "danger" | "danger-outline" | "ghost";
const LOOK: Record<Look, { on: string; off: string; dis: string }> = {
  primary: {
    on: "rounded-[7px] border border-transparent bg-accent font-semibold text-on-accent hover:bg-accent-hover",
    off: "rounded-[7px] border border-transparent bg-hover font-semibold text-faint",
    dis: "disabled:bg-hover disabled:text-faint",
  },
  // The edge is the quietest text tier, not the hairline: it carries the 3:1 a control's boundary needs (WCAG 1.4.11).
  secondary: {
    on: "rounded-[7px] border border-ghost bg-transparent font-medium text-mist hover:bg-raise hover:text-fg",
    off: "rounded-[7px] border border-line-strong bg-transparent font-medium text-muted",
    dis: "disabled:border-line-strong disabled:text-muted",
  },
  danger: {
    on: "rounded-[7px] border border-transparent bg-err text-on-solid font-semibold hover:bg-err-hover",
    off: "rounded-[7px] border border-transparent bg-hover font-semibold text-faint",
    dis: "disabled:bg-hover disabled:text-faint",
  },
  "danger-outline": {
    on: "rounded-[7px] border border-err-line bg-transparent font-medium text-err hover:bg-err-bg",
    off: "rounded-[7px] border border-line bg-transparent font-medium text-muted",
    dis: "disabled:border-line disabled:text-muted",
  },
  ghost: {
    on: "rounded-[5px] border border-transparent bg-transparent font-medium text-mist hover:bg-hover hover:text-fg",
    off: "rounded-[5px] border border-transparent bg-transparent font-medium text-muted",
    dis: "disabled:text-muted",
  },
};

/** Side padding per size; the ghost look sits tighter, as the kit's does. */
const PAD: Record<keyof typeof SIZES, { box: string; ghost: string }> = {
  sm: { box: "px-2.5", ghost: "px-2" },
  md: { box: "px-3.5", ghost: "px-2" },
  lg: { box: "px-5", ghost: "px-3" },
};

/**
 * Which of the design system's looks a tone and variant draw, by meaning: the main action (ink, or ok for a positive
 * decision) is primary; a destructive action (err) is danger; everything else is secondary. `quiet` is the ghost
 * look (danger-outline when it destroys), `outline` the secondary one.
 */
function lookOf(tone: Tone, variant: "solid" | "outline" | "quiet"): Look {
  if (tone === "err") return variant === "solid" ? "danger" : "danger-outline";
  if (variant === "quiet") return "ghost";
  if (variant === "outline") return "secondary";
  return tone === "ink" || tone === "ok" ? "primary" : "secondary";
}

/**
 * Whether a field that changes something is open to this person: off until the session is read (so it never looks
 * usable while the console does not yet know who is asking) and off without the permission, with the sentence to show.
 */
export function useGate(permission: Permission): { off: boolean; why: string } {
  const { session, loaded } = useSession();
  if (!loaded) return { off: true, why: "Reading your permissions…" };
  if (session && session.permissions.includes(permission)) return { off: false, why: "" };
  return { off: true, why: `Read-only: changing this needs the "${permission}" permission. Your roles: ${session?.appRoles.join(", ") || "none"}.` };
}

export function Button({
  children,
  tone = "neutral",
  variant = "solid",
  size = "md",
  disabled = false,
  loading = false,
  full = false,
  className = "",
  onClick,
  type = "button",
  href,
  permission,
  title,
  ...aria
}: AriaAttributes & {
  children: ReactNode;
  tone?: Tone;
  /** The full-weight look by default; `outline` draws the secondary look, `quiet` the ghost one. */
  variant?: "solid" | "outline" | "quiet";
  size?: keyof typeof SIZES;
  disabled?: boolean;
  loading?: boolean;
  full?: boolean;
  className?: string;
  onClick?: () => void;
  type?: "button" | "submit";
  /** Renders as a link with button looks — never a button nested in an anchor. */
  href?: string;
  /** The permission this action needs; without it the button is disabled and says why. */
  permission?: Permission;
  /** Why the button is off, or what it does, on hover. A missing permission's reason wins. */
  title?: string;
}) {
  // Role-based access: an action the signed-in person may not take is shown
  // disabled with the reason, and the API refuses it regardless.
  const { session, loaded } = useSession();
  const reasonId = useId();
  const denied = Boolean(permission && loaded && session && !session.permissions.includes(permission));
  const why = denied ? `Needs the "${permission}" permission. Your roles: ${session?.appRoles.join(", ") || "none"}.` : title;
  if (denied) disabled = true;
  // The design system's button (components/kit/primitives.tsx Button), its look chosen by meaning (lookOf): one
  // primary for the main action, danger only to confirm what cannot be undone, secondary for the rest. Cancel and
  // Close are secondary, never red.
  const kind = lookOf(tone, variant);
  const pad = kind === "ghost" ? PAD[size].ghost : PAD[size].box;
  const frame = `focusable inline-flex cursor-pointer items-center justify-center whitespace-nowrap transition-[background-color,border-color,color] duration-100 ease-[var(--ease-out)] select-none ${SIZES[size]} ${pad} ${full ? "w-full" : ""}`;
  const base = `${frame} ${LOOK[kind].on} ${className}`;
  const offLook = `${frame} ${LOOK[kind].off} cursor-not-allowed ${className}`;

  if (href) {
    // A link with button looks. Disabled or loading, it stops being a link
    // so the six states hold here too.
    if (disabled || loading) {
      return (
        <span aria-disabled="true" aria-busy={loading || undefined} title={why} className={`${offLook} pointer-events-none`}>
          {loading && <Spinner size={size === "sm" ? 11 : 13} />}
          {children}
        </span>
      );
    }
    return (
      <Link href={href} className={base} {...aria}>
        {children}
      </Link>
    );
  }

  // Off with a reason (a missing permission, a caller's title): the button stays focusable and hoverable so the reason
  // shows (a disabled element takes no pointer or focus), is marked aria-disabled, does nothing when pressed, and
  // carries the reason as its accessible description. The reason sits beside the button, not inside it, so the button's
  // accessible name stays its label and the reason is read once, as the description. Off without one (loading, nothing to
  // say): plainly disabled.
  if (disabled && !loading && why) {
    return (
      <>
        <button
          type="button"
          aria-disabled="true"
          aria-describedby={reasonId}
          title={why}
          onClick={(e) => e.preventDefault()}
          className={offLook}
          {...aria}
        >
          {children}
        </button>
        <span id={reasonId} className="sr-only">{why}</span>
      </>
    );
  }

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      title={why}
      className={`${base} disabled:pointer-events-none ${LOOK[kind].dis}`}
      {...aria}
    >
      {loading && <Spinner size={size === "sm" ? 11 : 13} />}
      {children}
    </button>
  );
}

export function IconButton({
  children,
  label,
  tone = "neutral",
  size = "md",
  disabled = false,
  loading = false,
  className = "",
  onClick,
}: {
  children: ReactNode;
  label: string;
  tone?: Tone;
  size?: "sm" | "md";
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`focusable inline-grid cursor-pointer place-items-center rounded-md border border-line-strong bg-raise transition-colors duration-100 hover:bg-hover disabled:pointer-events-none disabled:text-muted ${
        tone === "neutral" ? "text-fg" : TEXT[tone]
      } ${
        size === "sm" ? "size-7 max-sm:size-8" : "size-9"
      } ${className}`}
    >
      {loading ? <Spinner size={size === "sm" ? 11 : 13} /> : children}
    </button>
  );
}

/* ═══════════════════ Status & tags ═══════════════════ */

export function Status({
  children,
  tone = "neutral",
  dot = true,
  chip = false,
}: {
  children: ReactNode;
  tone?: Tone;
  dot?: boolean;
  chip?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap ${TEXT[tone]} ${
        chip ? `rounded-sm border px-[7px] py-0.5 leading-[1.3] ${CHIP[tone]}` : ""
      }`}
    >
      {dot && <span className={`size-1.5 shrink-0 rounded-full ${DOT[tone]}`} />}
      {children}
    </span>
  );
}

export function Tag({
  children,
  tone = "neutral",
  solid = false,
}: {
  children: ReactNode;
  tone?: Tone;
  solid?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-sm px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
        solid ? `border border-transparent ${SOLID[tone]}` : tone === "neutral" ? "border border-line bg-raise text-mist" : `border ${CHIP[tone]} ${TEXT[tone]}`
      }`}
    >
      {children}
    </span>
  );
}

/* ═══════════════════ Identity ═══════════════════ */

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full bg-hover font-semibold text-fg"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      title={name}
    >
      {initials}
    </span>
  );
}

/* ═══════════════════ Text bits ═══════════════════ */

export function Label({ children }: { children: ReactNode }) {
  return <span className="text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{children}</span>;
}

export function Mono({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  // A size the caller passes replaces the default one (two font sizes on one element resolve by stylesheet order, not by intent).
  const sized = /(^|\s)!?text-(\[\d|xs\b|sm\b|base\b|lg\b)/.test(className);
  return (
    <code className={`tnum font-mono ${sized ? "" : "text-[12px]"} text-dim ${className}`}>{children}</code>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid h-5 min-w-5 place-items-center rounded-xs border border-line bg-raise px-1 font-sans text-[10.5px] font-medium text-dim shadow-[var(--shadow-1)]">
      {children}
    </kbd>
  );
}

/* ═══════════════════ Data ═══════════════════ */

export function Meter({ value, tone = "run" }: { value: number; tone?: Tone }) {
  return (
    <span
      role="progressbar"
      aria-valuenow={Math.round(value * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="block h-1 w-full overflow-hidden rounded-full bg-raise"
    >
      <span
        className={`block h-full rounded-full transition-[width] duration-[260ms] ease-[var(--ease-out)] ${DOT[tone]}`}
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
      />
    </span>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="af-spin shrink-0" aria-hidden>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5" opacity="0.25" />
      <path
        d="M12 3a9 9 0 0 1 9 9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ═══════════════════ Tables on a narrow screen ═══════════════════ */

const STACK = { sm: "af-stack", md: "af-stack-md" } as const;

/**
 * The wrapper for a wide table: it scrolls sideways inside itself, never the page.
 *
 *   <TableScroll stickyFirst>          the first column stays in view while the rest scrolls
 *   <TableScroll stack>                below 640px each row becomes a card of "label: value" lines
 *   <TableScroll stack="md">           the same below 1024px
 *
 * Stacked, each cell's label is its column's header text, filled in here as `data-label` (a cell that
 * already carries its own `data-label` keeps it; give a cell `data-label=""` to span the card, as a
 * title or an actions cell would). The classes it uses (app/globals.css) also work on their own:
 * `af-scroll-x` and `af-sticky-first` on a wrapper, `af-stack` or `af-stack-md` on a table.
 * `af-scroll-x` caps the wrapper at 100% of its parent: a wrapper pulled out with negative margins (-mx-4) also
 * needs `max-w-none!`, or it stops short of the right edge by the margin.
 */
export function TableScroll({
  children,
  stack = false,
  stickyFirst = false,
  className = "",
}: {
  children: ReactNode;
  stack?: boolean | "sm" | "md";
  stickyFirst?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stacked = stack === false ? null : STACK[stack === true ? "sm" : stack];
  useEffect(() => {
    const el = box.current;
    if (!el || !stacked) return;
    const label = () => {
      for (const table of Array.from(el.querySelectorAll("table"))) {
        const head = table.tHead?.rows[table.tHead.rows.length - 1];
        if (!head) continue;
        const names: string[] = [];
        for (const th of Array.from(head.cells)) for (let i = 0; i < th.colSpan; i++) names.push((th.textContent ?? "").trim());
        for (const body of Array.from(table.tBodies))
          for (const row of Array.from(body.rows)) {
            let at = 0;
            for (const td of Array.from(row.cells)) {
              if (!td.hasAttribute("data-label") || td.hasAttribute("data-label-auto")) {
                td.setAttribute("data-label", td.colSpan > 1 ? "" : (names[at] ?? ""));
                td.setAttribute("data-label-auto", "");
              }
              at += td.colSpan;
            }
          }
      }
    };
    label();
    // Rows arrive and change after the first paint: label them as they do (attributes are not watched, so this cannot loop).
    const watch = new MutationObserver(label);
    watch.observe(el, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [stacked]);
  return (
    <div ref={box} className={`af-scroll-x ${stickyFirst ? "af-sticky-first" : ""} ${stacked ?? ""} ${className}`}>
      {children}
    </div>
  );
}
