import Link from "next/link";
import type { ReactNode } from "react";
import { safeLink } from "@/lib/safe-link";
import { ShellPageHeader } from "../shell/header";
import { Callout } from "../kit/primitives";
import { headingId, parse, plain, type Block } from "./markdown";
import SECTIONS from "./text.json";
import "./guide.css";

/** The Guide: one page of text on how to use Saros, for everybody who is signed in. Its words are in text.json, one entry a section. */
export function Guide() {
  const parts = SECTIONS.map((s) => ({ ...s, id: headingId(s.title) }));
  return (
    <div data-guide="" className="guide-page">
      <article className="guide-article">
        <ShellPageHeader title="Guide">How to use Saros, step by step.</ShellPageHeader>
        <Contents parts={parts} inline />
        <div className="guide-text">
          {parts.map((s, i) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`}>
              <h2 id={`${s.id}-title`}>{i + 1}. {s.title}</h2>
              <Blocks blocks={parse(s.text)} under={s.id} />
            </section>
          ))}
        </div>
      </article>
      <Contents parts={parts} />
    </div>
  );
}

function Contents({ parts, inline: within = false }: { parts: { id: string; title: string }[]; inline?: boolean }) {
  return (
    <nav aria-label="On this page" className="guide-contents" data-inline={within || undefined}>
      <span className="guide-contents-title">On this page</span>
      <ul>
        {parts.map((p, i) => <li key={p.id}><a href={`#${p.id}`} className="guide-link">{i + 1}. {plain(p.title)}</a></li>)}
      </ul>
    </nav>
  );
}

function Blocks({ blocks, under }: { blocks: Block[]; under: string }) {
  return <>{blocks.map((b, i) => <One key={i} b={b} under={under} />)}</>;
}

function One({ b, under }: { b: Block; under: string }) {
  switch (b.kind) {
    // Two sections may have a part of the same name.
    case "heading": return <h3 id={`${under}-${b.id}`}>{inline(b.text)}</h3>;
    case "text": return <p>{inline(b.text)}</p>;
    case "note": return <Callout style={{ margin: "14px 0" }}>{inline(b.text)}</Callout>;
    case "code": return <pre className="ar-mono" tabIndex={0}>{b.text}</pre>;
    case "table":
      return (
        <div className="guide-table" role="region" aria-label="Table" tabIndex={0}>
          <table>
            <thead><tr>{b.columns.map((c, i) => <th key={i} scope="col">{inline(c)}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, i) => <tr key={i}>{b.columns.map((_, j) => <td key={j}>{inline(r[j] ?? "")}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case "list": {
      const items = b.items.map((it, i) => (
        // One line of text needs no paragraph of its own.
        <li key={i}>{it[0]?.kind === "text" ? <>{inline(it[0].text)}<Blocks blocks={it.slice(1)} under={under} /></> : <Blocks blocks={it} under={under} />}</li>
      ));
      return b.ordered ? <ol start={b.start}>{items}</ol> : <ul>{items}</ul>;
    }
  }
}

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|(?<![\w*])\*[^*\s][^*\n]*\*(?![\w*]))/;

/** Bold, code, links and emphasis; everything else, tags included, is text. */
function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((t, i) => {
    if (i % 2 === 0) return t;
    if (t.startsWith("**")) return <strong key={i}>{inline(t.slice(2, -2))}</strong>;
    if (t.startsWith("`")) return <code key={i} className="ar-mono">{t.slice(1, -1)}</code>;
    if (t.startsWith("*")) return <em key={i}>{t.slice(1, -1)}</em>;
    const [, words, href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!;
    const to = safeLink(href);
    if (to.kind === "page") return <Link key={i} href={to.href} prefetch={false} className="guide-link">{inline(words)}</Link>;
    return words;
  });
}
