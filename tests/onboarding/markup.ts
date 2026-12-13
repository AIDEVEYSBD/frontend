/**
 * Reading server-rendered markup the way a person meets it, for onboarding's tests (W3-onboarding-06).
 *
 * The shell's Button draws a control that is off for a reason as a focusable `<button aria-disabled="true">` with a
 * `title` and an `aria-describedby` pointing at a screen-reader span holding the same reason (W-shell-39); a control
 * that is off with nothing to say stays a plain `disabled` element. These helpers count a control as off in either
 * form, but only when an aria-disabled control also carries its reason, so a test that asks "is it off" still proves
 * the person is told why. Labels are compared without the screen-reader reason, which is not part of the label.
 */

export type Control = {
  /** The opening tag as rendered. */
  tag: string;
  /** "button", "input", "textarea" or "select". */
  kind: string;
  /** The visible label: inner text without tags and without the screen-reader reason. */
  text: string;
  /** Off: `disabled`, or `aria-disabled="true"` together with a reason. */
  off: boolean;
  /** The reason the control is off (its title or its screen-reader description), or null when none is given. */
  reason: string | null;
};

const SR_ONLY = /<span\b[^>]*class="sr-only"[^>]*>([\s\S]*?)<\/span>/g;
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag: string, name: string): string | null => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decode(m[1]) : null;
};

function controlOf(kind: string, tag: string, inner: string, markup: string): Control {
  const described = attr(tag, "aria-describedby");
  let srReason: string | null = null;
  if (described) {
    const target = markup.match(new RegExp(`<[^>]*\\sid="${described.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([\\s\\S]*?)<\\/`));
    if (target) srReason = decode(target[1].replace(/<[^>]+>/g, "")).trim() || null;
  }
  const title = attr(tag, "title");
  const reason = (title && title.trim()) || srReason || null;
  const plainlyOff = /\sdisabled=""/.test(tag);
  const ariaOff = attr(tag, "aria-disabled") === "true" && reason !== null;
  const text = decode(inner.replace(SR_ONLY, "").replace(/<[^>]+>/g, "")).trim();
  return { tag, kind, text, off: plainlyOff || ariaOff, reason };
}

/** Every button, input, textarea and select in the markup, in document order. */
export function controls(markup: string): Control[] {
  const out: { at: number; c: Control }[] = [];
  for (const m of markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) out.push({ at: m.index ?? 0, c: controlOf("button", m[0].match(/^<button\b[^>]*>/)![0], m[1], markup) });
  for (const m of markup.matchAll(/<(input|textarea|select)\b[^>]*>/g)) out.push({ at: m.index ?? 0, c: controlOf(m[1], m[0], "", markup) });
  return out.sort((a, b) => a.at - b.at).map((x) => x.c);
}

/** The buttons only. */
export const buttons = (markup: string): Control[] => controls(markup).filter((c) => c.kind === "button");

/** The controls a person can use. */
export const enabledControls = (markup: string): Control[] => controls(markup).filter((c) => !c.off);

/** The labels of the buttons a person can press. */
export const enabledButtonLabels = (markup: string): string[] => buttons(markup).filter((c) => !c.off).map((c) => c.text);

/** The buttons labelled `label` that are off; each must name its reason for the test to count it (see `off`). */
export const offButtons = (markup: string, label: string): Control[] => buttons(markup).filter((c) => c.off && c.text === label);
