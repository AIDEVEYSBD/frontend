"use client";

import { useId, useState } from "react";
import { hideKey, linesToChange, makeBlock, saveBlock, setLine, setPlacement, type BlockLine, type BlockView, type MadeBlock, type Placement, type StopOld } from "@/lib/api/connect-block";
import type { ConnectPage } from "@/lib/api/connect";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { RelTime } from "../kit/meta";
import { Button, Card, CardHead, Chip, Kicker, MONO, TextField, Well } from "../kit/primitives";
import { useToast } from "../kit/Toast";
import { RadioCards } from "../pick/wizard";
import { Code, Copy, Failed, Group, HINT, Line, Lines, PAD, SMALL, exact, whoText } from "./parts";
import { arrows, useAct } from "./secrets";

/**
 * Copy: everything the app needs in one block, under the names it reads, with its key. The text lives in this component's memory
 * until its dialog closes, and nowhere else. Opening the page makes nothing.
 */

const PLACES: { id: Placement; name: string; gloss: string }[] = [
  { id: "cluster", name: "Same cluster as Saros", gloss: "It uses the address inside the cluster." },
  { id: "elsewhere", name: "Somewhere else", gloss: "Another cluster, Cloud Run or any other place." },
];
export const placeName = (p: Placement): string => PLACES.find((x) => x.id === p)?.name ?? p;

const STOPS: { id: StopOld; name: string; gloss: string }[] = [
  { id: "in_24_hours", name: "In 24 hours", gloss: "The running app keeps working while you put in the new connection file. Choose this for a lost key too." },
  { id: "now", name: "Now", gloss: "Only for a key somebody else has seen. The app stops at once, until it has the new connection file." },
];

const PRE = { margin: 0, fontFamily: MONO, fontSize: 12, lineHeight: 1.6, color: "var(--ar-text)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

/** Whether a key of the app's works now. Without one the block is the thing to do; with one it is Test. */
export const keyWorks = (page: ConnectPage): boolean => (page.keys ?? []).some((k) => k.state === "live" || k.state === "overlap");

export function CopyCard({ page, block, onChanged }: { page: ConnectPage; block: BlockView; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [moving, setMoving] = useState(false);
  const [fill, setFill] = useState<BlockLine | null>(null);
  const [made, setMade] = useState<MadeBlock | null>(null);
  const act = useAct();
  const works = keyWorks(page);
  const place = block.placement;
  const mayMake = page.may.block;
  // Without a place every address is unknown, and that one question is asked above: it is no gap for somebody to fill.
  const gaps = place ? block.missing : [];
  const make = () => (works ? setAsking(true) : act.run(async () => setMade(await makeBlock(page.app.ref, "in_24_hours"))));
  const word = `${works ? "Make a new connection file" : "Make the connection file"}${gaps.length ? ", not complete" : ""}`;
  return (
    <Card as="section" data-copy="">
      <CardHead
        title="Copy"
        sub="One connection file with everything the app needs, its key included."
        right={
          mayMake && (
            <Button variant={works ? "secondary" : "primary"} h={32} disabled={act.busy || !place} title={place ? undefined : "First choose where it runs."} onClick={make}>
              {act.busy ? "Making it…" : word}
            </Button>
          )
        }
      />
      <div style={{ padding: PAD, display: "flex", flexDirection: "column", gap: 10 }}>
        {place ? <Runs page={page} block={block} place={place} onChange={() => setMoving(true)} /> : <Where page={page} onDone={onChanged} />}
        {act.error && <Failed>No connection file was made. {act.error}</Failed>}
        {!mayMake && <p style={SMALL}>The app&apos;s team, its owner or a platform admin can make the connection file.</p>}
      </div>
      <Changed page={page} />
      <Group title="In the connection file">
        {gaps.length > 0 && (
          <p style={{ ...SMALL, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <Chip tone="warn">Not complete</Chip>
            {gaps.length === 1 ? "One line isn't known yet." : `${gaps.length} lines aren't known yet.`}
          </p>
        )}
        <ul aria-label="Lines of the connection file" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
          {block.lines.map((l) => (
            <li key={l.name} data-line={l.name} style={{ display: "flex", flexWrap: "wrap", gap: "2px 16px", minWidth: 0 }}>
              <span style={{ flex: "0 1 260px", minWidth: 0 }}>
                <Code>{l.name}</Code>
              </span>
              <span style={{ flex: "1 1 260px", minWidth: 0 }}>
                <LineValue line={l} placed={place !== null} mayFill={page.may.line === true} onFill={() => setFill(l)} />
              </span>
            </li>
          ))}
        </ul>
        {(block.key_at || block.note) && <p style={{ ...HINT, marginTop: 12 }}>{[block.key_at && `The app keeps its key in: ${block.key_at}.`, block.note].filter(Boolean).join(" ")}</p>}
        {block.last_made && (
          <p style={{ ...HINT, marginTop: 6 }}>
            Last key made <RelTime iso={block.last_made.at} />
            {block.last_made.by ? ` by ${block.last_made.by}` : ""}. It was shown once. If nobody has it, make a new connection file.
          </p>
        )}
      </Group>
      {asking && <Replace page={page} onClose={() => setAsking(false)} onMade={(m) => (setAsking(false), setMade(m))} />}
      {moving && place && <Move page={page} place={place} onClose={() => setMoving(false)} onDone={() => (setMoving(false), onChanged())} />}
      {fill && <Fill page={page} line={fill} onClose={() => setFill(null)} onDone={() => (setFill(null), onChanged())} />}
      {/* The page is read again only when this closes: a failed read must not take away a block nobody can see twice. */}
      {made && <BlockOnce made={made} keyNames={block.lines.filter((l) => l.from === "key").map((l) => l.name)} onClose={() => (setMade(null), onChanged())} />}
    </Card>
  );
}

function LineValue({ line, placed, mayFill, onFill }: { line: BlockLine; placed: boolean; mayFill: boolean; onFill: () => void }) {
  if (line.from === "key") return <span style={SMALL}>A new key, shown once when you make the connection file.</span>;
  if (!line.unset) return <Code>{line.value}</Code>;
  if (!placed && line.from === "endpoint") return <span style={SMALL}>{line.unset}</span>;
  return (
    <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <span style={{ ...SMALL, flex: "1 1 200px", minWidth: 0 }}>
        {line.unset} {line.who && <>Who sets it: {whoText(line.who)}.</>}
      </span>
      {line.fill && mayFill && (
        <Button h={28} onClick={onFill} aria-label={`Fill in ${line.name}`}>
          Fill it in
        </Button>
      )}
    </span>
  );
}

/* ═══════════════════ where it runs ═══════════════════ */

function Runs({ page, block, place, onChange }: { page: ConnectPage; block: BlockView; place: Placement; onChange: () => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px" }}>
      <span style={{ ...SMALL, minWidth: 0 }} title={block.placement_at ? `Chosen ${exact(block.placement_at)}${block.placement_by ? ` by ${block.placement_by}` : ""}` : undefined}>
        It runs: <b style={{ color: "var(--ar-text)" }}>{placeName(place)}</b>
      </span>
      {page.may.placement && (
        <Button variant="ghost" h={28} aria-label="Change where it runs" onClick={onChange}>
          Change
        </Button>
      )}
    </div>
  );
}

/** Asked once, when nobody has said. Never guessed. */
function Where({ page, onDone }: { page: ConnectPage; onDone: () => void }) {
  const act = useAct();
  const [picked, setPicked] = useState<Placement | "">("");
  if (!page.may.placement) return <p style={SMALL}>Where it runs isn&apos;t chosen yet. The app&apos;s team, its owner or a platform admin chooses it.</p>;
  const pick = (p: Placement) => {
    setPicked(p);
    act.run(async () => {
      await setPlacement(page.app.ref, p);
      onDone();
    });
  };
  return (
    <>
      <Kicker>Where does it run?</Kicker>
      <RadioCards label="Where does it run?" options={act.busy ? PLACES.map((p) => ({ ...p, off: "Saving it." })) : PLACES} value={picked} onPick={pick} />
      {act.error && <Failed>It was not saved. {act.error}</Failed>}
    </>
  );
}

function Move({ page, place, onClose, onDone }: { page: ConnectPage; place: Placement; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const [to, setTo] = useState<Placement>(place);
  const act = useAct();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={480} scroll>
      <DialogHead id={id} title="Where does it run?" sub="The key stays the same. You then see only the lines that change." />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 10 }}>
        <div onKeyDown={arrows}>
          <RadioCards label="Where does it run?" options={PLACES} value={to} onPick={setTo} />
        </div>
        {act.error && <Failed>It was not saved. {act.error}</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant="primary"
          disabled={act.busy || to === place}
          onClick={() =>
            act.run(async () => {
              await setPlacement(page.app.ref, to);
              onDone();
            })
          }
        >
          {act.busy ? "Saving…" : "Save"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** After a change of place: the lines to change in the app, and nothing else. */
function Changed({ page }: { page: ConnectPage }) {
  const lines = linesToChange(page);
  if (!lines.length) return null;
  return (
    <Group title="Change these in the app">
      <p style={{ ...SMALL, marginBottom: 4 }}>Where it runs has changed. The key and every other line stay.</p>
      <div style={{ margin: "0 -18px -8px" }}>
        <Lines label="Lines that change">
          {lines.map((l, i) => (
            <Line key={l.name} first={i === 0} title={l.text ? <Code>{l.text}</Code> : <Code>{l.name}</Code>} right={l.text && <Copy text={l.text} label={l.name} />}>
              {!l.text && <p style={SMALL}>{l.value === null && page.block?.lines.find((x) => x.name === l.name)?.unset}</p>}
            </Line>
          ))}
        </Lines>
      </div>
    </Group>
  );
}

/* ═══════════════════ a line only a person knows ═══════════════════ */

function Fill({ page, line, onClose, onDone }: { page: ConnectPage; line: BlockLine; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const [value, setValue] = useState("");
  const act = useAct();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={460}>
      <DialogHead id={id} title={line.name} sub={line.said || undefined} />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 8 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Kicker as="span">Value</Kicker>
          <TextField h={34} value={value} onChange={(e) => setValue(e.target.value)} />
          <span style={HINT}>Not a key or a password: Saros keeps this value and shows it on this page.</span>
        </label>
        {act.error && <Failed>It was not saved. {act.error}</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant="primary"
          disabled={act.busy || !value.trim()}
          onClick={() =>
            act.run(async () => {
              await setLine(page.app.ref, line.name, value.trim());
              onDone();
            })
          }
        >
          {act.busy ? "Saving…" : "Save"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/* ═══════════════════ the block ═══════════════════ */

function Replace({ page, onClose, onMade }: { page: ConnectPage; onClose: () => void; onMade: (m: MadeBlock) => void }) {
  const id = useId();
  const [stop, setStop] = useState<StopOld>("in_24_hours");
  const act = useAct();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={480} danger={stop === "now"} scroll>
      <DialogHead id={id} title={`Make a new connection file for ${page.app.name}?`} sub="It has a new key. The old key stops when you say." />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 8 }}>
        <Kicker>The old key stops</Kicker>
        <div onKeyDown={arrows}>
          <RadioCards label="The old key stops" options={STOPS} value={stop} onPick={setStop} />
        </div>
        {act.error && <Failed>No connection file was made. {act.error}</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button h={32} variant={stop === "now" ? "danger" : "primary"} disabled={act.busy} onClick={() => act.run(async () => onMade(await makeBlock(page.app.ref, stop)))}>
          {act.busy ? "Making it…" : "Make a new connection file"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** The block, once. The key stays out of the page until Show; Copy and Download hold it all the time. Closing with neither asks first. */
export function BlockOnce({ made, keyNames, onClose }: { made: MadeBlock; keyNames: string[]; onClose: () => void }) {
  const id = useId();
  const toast = useToast();
  const [shown, setShown] = useState(false);
  const [taken, setTaken] = useState(false);
  const [asked, setAsked] = useState(false);
  const close = () => (taken || asked ? onClose() : setAsked(true));
  return (
    <Dialog onClose={close} labelledBy={id} width={680} scroll>
      <DialogHead id={id} title={made.complete ? "Download the connection file now" : "Download the connection file now. It isn't complete"} sub="Your connection file holds your key and is shown once. Saros keeps no copy." />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 10 }}>
        {!made.complete && (
          <ul aria-label="Not known yet" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
            {made.missing.map((m) => (
              <li key={m.name} style={SMALL}>
                <Code>{m.name}</Code>: {m.said} {m.who && <>Who sets it: {whoText(m.who)}.</>}
              </li>
            ))}
          </ul>
        )}
        <Well>
          <div tabIndex={0} role="group" aria-label="The connection file" data-block-once={shown ? "shown" : "hidden"} style={{ maxHeight: 300, overflowY: "auto" }}>
            <pre style={PRE}>{shown ? made.text : hideKey(made.text, keyNames)}</pre>
          </div>
        </Well>
        <p style={SMALL}>
          {made.script ? (
            <>
              Move the file into the folder of the connect script and run <Code>{`${made.script} connect ${made.file_name}`}</Code>. Then press Test.
            </>
          ) : (
            "Put the file where the app reads its settings, restart the app, then press Test."
          )}
          {made.replaced > 0 && (made.old_stops_at ? ` The old key works until ${exact(made.old_stops_at)}.` : " The old key has stopped.")}
        </p>
        {asked && !taken && <Failed>You have not downloaded or copied it. Close again to lose it, and make another later.</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} variant="ghost" aria-label={`${shown ? "Hide" : "Show"} the key`} onClick={() => setShown((s) => !s)}>
          {shown ? "Hide the key" : "Show the key"}
        </Button>
        <Button h={32} onClick={close}>
          Close
        </Button>
        <Copy text={made.text} label="The connection file" variant="secondary" onCopied={() => setTaken(true)} />
        <Button h={32} variant="primary" onClick={() => (saveBlock(made.text, made.file_name), setTaken(true), toast.show(`Saved ${made.file_name}. It holds the key.`))}>
          Download
        </Button>
      </DialogFoot>
    </Dialog>
  );
}
