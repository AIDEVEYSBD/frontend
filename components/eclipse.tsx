import type { CSSProperties } from "react";

/**
 * The quiet eclipse on the sign-in page's dark panel: Saros is named after the eclipse cycle. A dark disc, a thin ring of
 * light brighter on one side, and a faint glow, drawn in code from two --ar-* tokens (the panel gives the dark theme's).
 *
 * The disc keeps to the space between the names (top) and the line (bottom), whatever the window's height, and runs off the
 * panel's right edge, so the ring never passes behind a word. It is decoration: still, silent to a screen reader, and it
 * cannot be clicked. `top` and `bottom` are what the names and the line need, padding included.
 */
export function Eclipse({ top = 96, bottom = 140 }: { top?: number; bottom?: number }) {
  const box: CSSProperties = {
    position: "absolute", aspectRatio: "1", width: "calc(var(--disc) / .6)", // the disc is 600 of the drawing's 1000 units
    left: "calc(86cqw - var(--disc) / 1.2)", top: `calc(${top}px + (100cqh - ${top + bottom}px) / 2 - var(--disc) / 1.2)`,
    ["--disc" as string]: `max(0px, min(140cqw, 100cqh - ${top + bottom}px))`,
  };
  const light = (opacity: number): CSSProperties => ({ stopColor: "var(--ar-text)", stopOpacity: opacity });
  return (
    <div aria-hidden="true" data-eclipse="" style={{ position: "absolute", inset: 0, overflow: "hidden", containerType: "size", pointerEvents: "none" }}>
      <svg viewBox="0 0 1000 1000" focusable="false" style={{ ...box, display: "block" }}>
        <defs>
          <radialGradient id="eclipse-glow">
            <stop offset=".6" style={light(0.14)} />
            <stop offset=".64" style={light(0.07)} />
            <stop offset=".74" style={light(0.022)} />
            <stop offset="1" style={light(0)} />
          </radialGradient>
          <linearGradient id="eclipse-ring" x1=".1" y1=".15" x2=".75" y2="1">
            <stop offset="0" style={light(0.95)} />
            <stop offset=".4" style={light(0.5)} />
            <stop offset="1" style={light(0.12)} />
          </linearGradient>
        </defs>
        <circle cx="500" cy="500" r="500" fill="url(#eclipse-glow)" />
        <circle cx="500" cy="500" r="300" style={{ fill: "var(--ar-page)" }} />
        <circle cx="500" cy="500" r="300" fill="none" stroke="url(#eclipse-ring)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
