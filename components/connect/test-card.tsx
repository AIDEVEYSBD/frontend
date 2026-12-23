"use client";

import { useEffect, useState } from "react";
import { readCommand, type OneCommand } from "@/lib/api/connect-block";
import { said, testConnection, type Check, type ConnectPage, type TestResult } from "@/lib/api/connect";
import { Bone, Button, ButtonLink, Card, CardHead, Chip, Icon, MONO, StepLine, Well, type ChipTone } from "../kit/primitives";
import { keyWorks } from "./copy";
import { CheckChip, Code, Copy, Failed, HINT, Line, Lines, PAD, SMALL, exact, localTimes, whoText } from "./parts";

/**
 * What an outcome was about: the keys that work, the place, the approval and a block. With any of it changed it is dropped. One that was
 * not green is dropped by a newer call too; a green one says itself when the last call came.
 */
export const testedOf = (page: ConnectPage, green = true): string =>
  [page.placement ?? "", page.approval?.state ?? "", page.blocked ? "blocked" : "", ...(page.keys ?? []).map((k) => `${k.id} ${k.state}`), page.last_connection ? (green ? "came" : page.last_connection.at) : ""].join("|");

/**
 * Test: one button that says what Saros has seen, and one command that asks from where the app runs now. `onRefresh` reads the page again,
 * so everything around the outcome says the same as it.
 */
export function TestCard({ page, primary, onRefresh }: { page: ConnectPage; primary: boolean; onRefresh?: () => Promise<ConnectPage | null> }) {
  const [state, setState] = useState<{ busy: boolean; got: TestResult | null; about: string; error: string }>({ busy: false, got: null, about: "", error: "" });
  const { busy, error } = state;
  const got = state.got && state.about === testedOf(page, state.got.green) ? state.got : null;
  const run = async () => {
    setState({ busy: true, got: null, about: "", error: "" });
    try {
      const r = await testConnection(page.app.ref);
      const now = (await onRefresh?.()) ?? page;
      setState({ busy: false, got: r, about: testedOf(now, r.green), error: "" });
    } catch (e) {
      setState({ busy: false, got: null, about: "", error: said(e) });
    }
  };
  const last = page.last_connection;
  return (
    <Card as="section" data-test-card="">
      <CardHead
        title="Test"
        sub="Free. No model is called."
        right={
          page.may.test && (
            <Button variant={primary ? "primary" : "secondary"} h={32} disabled={busy} onClick={() => void run()}>
              {busy ? "Testing…" : got ? "Test again" : "Test"}
            </Button>
          )
        }
      />
      <div style={{ padding: PAD, display: "flex", flexDirection: "column", gap: 14 }}>
        <div role="status" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {busy && <StepLine state="next">Checking Saros and the app&apos;s last call</StepLine>}
          {error && <Failed>The test did not run. {error}</Failed>}
          {got && <Outcome got={got} />}
          {!busy && !got && !error && (
            <p style={SMALL}>{last ? `The app last ${last.how === "call" ? "called" : "checked its connection"} with its current key ${exact(last.at)}.` : page.keys === null ? "Test it once the app has its values." : !keyWorks(page) ? "Make the connection file first." : "The app hasn't called with its current key yet."}</p>
          )}
        </div>
        <Command reference={page.app.ref} version={JSON.stringify([page.placement, page.block?.lines])} />
      </div>
    </Card>
  );
}

/** How the one answer is drawn. Green only for green; a half that is still missing is no fault, so it is grey. */
export function toneOf(got: Pick<TestResult, "green" | "waiting" | "saros" | "app" | "fault">): { tone: ChipTone; word: string } {
  if (got.green) return { tone: "ok", word: "Connected" };
  if (got.waiting) return { tone: "neutral", word: "Waiting" };
  if (got.saros && !got.app && !got.fault) return { tone: "neutral", word: "Not connected yet" };
  return { tone: "err", word: "Fix this" };
}

/** A warning is never behind a button, and neither are screening that is off here and refusals that are over. */
const beside = (c: Check): boolean => (c.state === "warn" && !c.waits) || (c.id === "screening" && c.state === "not known") || (c.id === "refused" && c.state === "ok");

export function Outcome({ got }: { got: TestResult }) {
  const [all, setAll] = useState(false);
  const { tone, word } = toneOf(got);
  const notes = got.checks.filter(beside);
  return (
    <div data-test-outcome={got.green ? "green" : "not"} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Chip tone={tone}>{word}</Chip>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ar-text)", minWidth: 0, flex: "1 1 240px", overflowWrap: "anywhere" }}>{localTimes(got.said)}</span>
      </div>
      {!got.green && (
        <>
          {got.fix && (
            <div data-one-fix="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
              <p style={{ ...SMALL, flex: "1 1 240px" }}>
                {localTimes(got.fix)}
                {got.who && (
                  <>
                    <br />
                    Who does it: {whoText(got.who)}
                  </>
                )}
              </p>
              {got.who?.link && (
                <ButtonLink href={got.who.link} variant="secondary" h={32}>
                  {got.waiting ? "Open approvals" : "Go and fix it"} <Icon name="arrowRight" />
                </ButtonLink>
              )}
            </div>
          )}
          <p style={HINT} data-halves="">
            Saros: {got.saros ? "ready" : got.waiting ? "waits for the approval" : "not ready"}. The app: {got.last_connection ? `last came with its current key ${exact(got.last_connection.at)}` : got.app ? "came with its current key" : "hasn't come with its current key"}.
          </p>
        </>
      )}
      {notes.map((c) => (
        <p key={c.id} data-note={c.id} style={{ ...SMALL, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          {c.state === "warn" && <CheckChip state="warn" />}
          <span style={{ flex: "1 1 240px", minWidth: 0 }}>{localTimes(c.said)}</span>
        </p>
      ))}
      <div>
        <Button variant="ghost" h={28} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Hide the checks" : `Show all ${got.checks.length} checks`}
        </Button>
      </div>
      {all && (
        <div style={{ margin: "0 -18px" }}>
          <Lines label="Every check">
            {got.checks.map((c, i) => (
              <Line key={`${c.id}-${i}`} first={i === 0} title={c.label} chip={<CheckChip state={c.state} waits={c.waits} word={c.word} />}>
                <p style={SMALL}>{localTimes(c.said)}</p>
                {c.fix && (
                  <p style={HINT}>
                    {c.fix} {whoText(c.who)}
                  </p>
                )}
              </Line>
            ))}
          </Lines>
        </div>
      )}
    </div>
  );
}

/** `version`: the place and the lines of the block, which the command follows. It is read again when they change. */
function Command({ reference, version }: { reference: string; version: string }) {
  const [got, setGot] = useState<{ version: string | null; one: OneCommand | null; error: string }>({ version: null, one: null, error: "" });
  useEffect(() => {
    let live = true;
    readCommand(reference).then(
      (one) => live && setGot({ version, one, error: "" }),
      (e: unknown) => live && setGot({ version, one: null, error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, [reference, version]);
  if (got.version !== version)
    return (
      <Well>
        <Bone size={12} lineHeight={1.5} width="70%" />
      </Well>
    );
  return got.one ? <CommandView one={got.one} /> : <Failed>The command could not be read. {got.error}</Failed>;
}

export function CommandView({ one }: { one: OneCommand }) {
  if (!one.command)
    return (
      <Well style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontSize: 12.5, color: "var(--ar-text2)" }}>The command isn&apos;t ready yet</span>
        {one.missing.map((m) => (
          <p key={m.name} style={SMALL}>
            {m.said} {m.who && <>Who sets it: {whoText(m.who)}.</>}
          </p>
        ))}
      </Well>
    );
  return (
    <Well style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 12.5, color: "var(--ar-text2)" }}>
        Or run this command. It asks from where the app runs now
        <Copy text={one.command} label="The command" />
      </span>
      {one.command.includes("\n") ? (
        <div tabIndex={0} role="group" aria-label="The command" style={{ maxHeight: 132, overflowY: "auto" }}>
          <pre style={{ margin: 0, fontFamily: MONO, fontSize: 12, lineHeight: 1.5, color: "var(--ar-text)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{one.command}</pre>
        </div>
      ) : (
        <Code>{one.command}</Code>
      )}
      {one.uses && <span style={HINT}>{one.uses}</span>}
    </Well>
  );
}
