/**
 * A screen small enough to live in a test: just the parts of a document React draws into, so a whole component is
 * mounted with its windows (they are portalled to <body>), read as a person reads it, and pressed. It has no layout, no
 * style and no events of its own: a press calls the button's own handler. A browser is still the proof of how it looks.
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

class Target {
  addEventListener() {}
  removeEventListener() {}
}

class FakeNode extends Target {
  parentNode: FakeElement | null = null;
  childNodes: FakeNode[] = [];
  constructor(public nodeType: number, public nodeName: string, public nodeValue: string | null, public ownerDocument: FakeDocument) {
    super();
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): FakeNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get isConnected(): boolean {
    return (this as FakeNode) === this.ownerDocument.body || Boolean(this.parentNode?.isConnected);
  }
  appendChild(n: FakeNode) {
    return this.insertBefore(n, null);
  }
  insertBefore(n: FakeNode, before: FakeNode | null) {
    n.parentNode?.removeChild(n);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, n);
    n.parentNode = this as unknown as FakeElement;
    return n;
  }
  removeChild(n: FakeNode) {
    this.childNodes.splice(this.childNodes.indexOf(n), 1);
    n.parentNode = null;
    return n;
  }
  contains(n: FakeNode | null): boolean {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? "") : this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    if (this.nodeType === 3) this.nodeValue = v;
    else {
      this.childNodes = [];
      if (v) this.appendChild(this.ownerDocument.createTextNode(v));
    }
  }
}

class FakeElement extends FakeNode {
  attributes = new Map<string, string>();
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} };
  scrollTop = 0;
  clientWidth = 1440;
  constructor(tag: string, doc: FakeDocument) {
    super(1, tag.toUpperCase(), null, doc);
  }
  get tagName() {
    return this.nodeName;
  }
  setAttribute(k: string, v: unknown) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  hasAttribute(k: string) {
    return this.attributes.has(k);
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
  }
  focus() {}
  blur() {}
  scrollIntoView() {}
  getClientRects() {
    return [];
  }
  getBoundingClientRect() {
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  closest() {
    return null;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
}

class FakeDocument extends Target {
  nodeType = 9;
  nodeName = "#document";
  visibilityState = "visible";
  hidden = false;
  documentElement = new FakeElement("html", this);
  body = new FakeElement("body", this);
  activeElement = this.body;
  get defaultView() {
    return globalThis;
  }
  createElement(tag: string) {
    return new FakeElement(tag, this);
  }
  createElementNS(ns: string, tag: string) {
    return Object.assign(new FakeElement(tag, this), { namespaceURI: ns });
  }
  createTextNode(v: string) {
    return new FakeNode(3, "#text", v, this);
  }
  createComment(v: string) {
    return new FakeNode(8, "#comment", v, this);
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
}

const g = globalThis as unknown as Record<string, unknown>;
const NAMES = ["IS_REACT_ACT_ENVIRONMENT", "document", "window", "self", "innerWidth", "sessionStorage", "location", "history", "Node", "Element", "HTMLElement", "HTMLAnchorElement", "HTMLIFrameElement", "addEventListener", "removeEventListener"];

export interface Screen {
  /** The text of the page, or of the top window. */
  page: () => string;
  dialog: () => string;
  /** The top window's name, as its heading says it. */
  title: () => string;
  /** Press the button (or name the link) that reads so, in the top window when there is one. */
  press: (label: string) => Promise<void>;
  link: (label: string) => string | null;
  settle: () => Promise<void>;
  close: () => void;
}

/** Draw `element` for real, with `kept` in the tab's storage. */
export async function open(element: ReactElement, kept: Record<string, string> = {}): Promise<Screen> {
  const before = new Map(NAMES.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const doc = new FakeDocument();
  doc.documentElement.appendChild(doc.body);
  const store = new Map(Object.entries(kept));
  const now: Record<string, unknown> = {
    IS_REACT_ACT_ENVIRONMENT: true,
    document: doc,
    window: globalThis,
    self: globalThis,
    innerWidth: 1440,
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    location: { href: "https://console.saros.test/workloads", origin: "https://console.saros.test" },
    history: { state: null, replaceState() {}, pushState() {} },
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLAnchorElement: class {},
    HTMLIFrameElement: class {},
    addEventListener() {},
    removeEventListener() {},
  };
  for (const k of NAMES) Object.defineProperty(globalThis, k, { value: now[k], configurable: true, writable: true });
  const main = doc.createElement("main");
  doc.body.appendChild(main);
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
  let root: Root;
  await act(async () => {
    root = createRoot(main as unknown as HTMLElement);
    root.render(element);
  });
  await settle();
  const all = (n: FakeNode): FakeElement[] => n.childNodes.flatMap((c) => (c instanceof FakeElement ? [c, ...all(c)] : []));
  const text = (n: FakeNode): string => (n.nodeType === 3 ? (n.nodeValue ?? "") : `${n.childNodes.map(text).join("")}${["P", "DIV", "H1", "H2", "SECTION", "HEADER", "BUTTON", "A", "LI", "SPAN"].includes(n.nodeName) ? " " : ""}`);
  const said = (n: FakeNode) => text(n).replace(/\s+/g, " ").replace(/ ([.,:;)])/g, "$1").trim();
  const top = () => all(doc.body).filter((e) => e.getAttribute("role") === "dialog").at(-1);
  const named = (tag: string, label: string) => all(top() ?? main).filter((e) => e.nodeName === tag && (said(e) === label || e.getAttribute("aria-label") === label)).at(-1);
  return {
    page: () => said(main),
    dialog: () => (top() ? said(top()!) : ""),
    title: () => {
      const id = top()?.getAttribute("aria-labelledby");
      const heading = id && all(top()!).find((e) => e.getAttribute("id") === id);
      return heading ? said(heading) : "";
    },
    press: async (label) => {
      const b = named("BUTTON", label) as unknown as Record<string, { onClick?: (e: unknown) => void; disabled?: boolean }> | undefined;
      const props = b && b[Object.keys(b).find((k) => k.startsWith("__reactProps$"))!];
      if (!props?.onClick || props.disabled || (props as Record<string, unknown>)["aria-disabled"]) throw new Error(`no button "${label}" to press in: ${top() ? said(top()!) : said(main)}`);
      await act(async () => props.onClick!({ preventDefault() {}, stopPropagation() {}, currentTarget: b, target: b, button: 0 }));
      await settle();
    },
    link: (label) => named("A", label)?.getAttribute("href") ?? null,
    settle,
    close: () => {
      act(() => root.unmount());
      for (const [k, d] of before) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete g[k];
      }
    },
  };
}
