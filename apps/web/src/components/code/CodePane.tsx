"use client";
import * as React from "react";
import { ArrowUp, Check, ChevronDown, Copy, Download, Ellipsis, Eye, Maximize2, Minimize2, Play, RotateCw, Share2, Sparkles, Square, Undo2, X } from "lucide-react";
import { codeName, madeWith, saidParts, type CodeVersion } from "@gleamsuite/core";
import { Dialog, Menu, type MenuItem, useToast } from "@gleamsuite/ui";
import { copyText } from "@/lib/clipboard";
import { paint } from "./paint";
import { RunFrame, type Told } from "./RunFrame";
import { SaveCode } from "./SaveCode";
import { troubleOf, type Code, type Trouble } from "./useCode";
import "./code.css";

type Tab = "result" | "code" | "messages";
interface Line {
  n: number;
  text: string;
  bad?: boolean;
  /** The line of the program it is about. */
  line?: number;
}
const TABS: [Tab, string][] = [["result", "Result"], ["code", "Code"], ["messages", "Messages"]];
/** A mistake that shows itself this soon was there from the start. */
const SOON_MS = 5_000;
const MOST_LINES = 300;

/**
 * Where a program runs, beside the chat or over it on a phone, with its code, what it printed, its versions, and the
 * ways to keep it.
 */
export function CodePane({ code, live, phone, onClose, folderId }: { code: Code; /** The answer that is being written. */ live: string; phone?: boolean; onClose: () => void; folderId: string | null }) {
  const toast = useToast();
  const v = code.shown;
  const newest = code.versions.at(-1);
  const writing = React.useMemo(() => (code.busy && live ? saidParts(live) : null), [code.busy, live]);
  /** A new program, line by line. A change goes on behind the result that is there. */
  const draft = writing?.lang && !phone ? { lang: writing.lang, text: writing.block.text } : null;

  const [tab, setTab] = React.useState<Tab>("result");
  const [round, setRound] = React.useState(1);
  const [stopped, setStopped] = React.useState(false);
  /** Python comes to an end; a page goes on until it is stopped. */
  const [ended, setEnded] = React.useState(false);
  const [lines, setLines] = React.useState<Line[]>([]);
  const [hush, setHush] = React.useState<Trouble | null>(null);
  const [full, setFull] = React.useState(false);
  const [box, setBox] = React.useState<"versions" | "save" | "share" | null>(null);
  const [edited, setEdited] = React.useState<{ seat: string; text: string } | null>(null);
  const [at, setAt] = React.useState<{ line: number } | null>(null);
  const started = React.useRef(0);
  const count = React.useRef(0);

  // Another version starts afresh.
  const [of, setOf] = React.useState(v?.seat);
  const { draft: tellDraft } = code;
  React.useEffect(() => tellDraft(null), [tellDraft, v?.seat]);
  if (v && of !== v.seat) {
    setOf(v.seat);
    setTab("result");
    setStopped(false);
    setEnded(false);
    setLines([]);
    setHush(null);
    setEdited(null);
    setAt(null);
  }
  const text = v ? (edited?.seat === v.seat ? edited.text : v.text) : "";
  const changed = !!v && text !== v.text;
  const trouble = v ? (code.troubles.get(v.seat) ?? null) : null;

  const known = v ? troubleOf(v) : null;
  const { report } = code;
  React.useEffect(() => {
    if (v && known) report(v.seat, known, true);
  }, [v?.seat, known?.kind, report]);

  const say = (text: string, more: Partial<Line> = {}) => setLines((l) => [...l.slice(1 - MOST_LINES), { n: ++count.current, text, ...more }]);
  const printed = React.useRef(false);
  const onTold = (m: Told) => {
    if (!v) return;
    const script = v.lang === "py";
    if (script && (m.t === "error" || m.t === "stands")) setEnded(true);
    if (m.t === "runs") {
      started.current = Date.now();
      printed.current = false;
    } else if (m.t === "error") {
      say(m.text, { bad: true, line: m.line });
      // The first is the cause; what follows is mostly from it.
      if (!code.troubles.get(v.seat) || code.troubles.get(v.seat)?.kind) code.report(v.seat, { text: m.text, line: m.line }, script || !started.current || Date.now() - started.current < SOON_MS);
    } else if (m.t === "log") {
      printed.current = true;
      say(m.text, { bad: m.warn });
    } else if (m.t === "clear") setLines([]);
    else if (m.t === "picture") code.picture(v.seat, m.src);
    else if (m.t === "escape") setFull(false);
    else if (m.t === "left") {
      setStopped(true);
      say("It tried to go to another address, so it was stopped.", { bad: true });
    } else if (m.t === "stands") {
      if (!m.empty) return void (!known && code.report(v.seat, null, false));
      if (printed.current) setTab((t) => (t === "result" ? "messages" : t));
      else code.report(v.seat, { kind: "blank", text: "It runs, but nothing shows up" }, true);
    }
  };

  const run = () => {
    if (changed) return void code.keep();
    if (v) code.report(v.seat, known, false);
    setLines([]);
    setHush(null);
    setStopped(false);
    setEnded(false);
    setTab("result");
    started.current = 0;
    setRound((r) => r + 1);
  };
  const runs = !stopped && !changed;
  const goTo = (line: number) => {
    setTab("code");
    setAt({ line });
  };

  const name = (draft && codeName(draft.lang, draft.text)) ?? v?.name ?? "New program";
  const shows = draft ? "code" : tab;
  const about = draft ? "Writing" : v ? `${madeWith(v.lang, v.text)} · Version ${v.n}` : "";
  const versions = v ? code.versions.filter((x) => x.project === v.project).reverse() : [];
  const others = v ? code.versions.filter((x, i, all) => x.project !== v.project && all.findLastIndex((y) => y.project === x.project) === i).reverse() : [];
  const more: MenuItem[] = [
    { label: "Start again", icon: <RotateCw size={16} />, disabled: !v, onSelect: run },
    { label: "Share", icon: <Share2 size={16} />, disabled: !v, onSelect: () => setBox("share") },
    { label: "Copy the code", icon: <Copy size={16} />, disabled: !v, onSelect: () => void copyText(text).then((done) => toast(done ? "Copied" : "Could not copy", done ? undefined : "error")) },
    { label: "Fix mistakes by itself", hint: "A new program with a mistake goes back to the assistant once", checked: code.byItself, separator: true, onSelect: () => code.setByItself(!code.byItself) },
  ];
  const list = (
    <Versions
      versions={versions} others={others} now={v} code={code}
      onPick={(seat) => {
        code.look(seat === newest?.seat ? null : seat);
        setBox(null);
      }}
    />
  );
  return (
    <section className="code-pane" data-phone={phone || undefined} data-full={full || undefined} aria-label={name}>
      <header>
        {phone && (
          <button type="button" className="code-ic" aria-label="Back to the chat" onClick={onClose}>
            <ChevronDown size={26} strokeWidth={1.75} />
          </button>
        )}
        <div>
          <b>{name}</b>
          {draft || versions.length + others.length < 2 ? (
            <small role={draft ? "status" : undefined}>{about}</small>
          ) : (
            <button type="button" aria-haspopup="dialog" onClick={() => setBox("versions")}>
              {about} <ChevronDown size={14} strokeWidth={2} />
            </button>
          )}
        </div>
        <button type="button" className="code-ic" aria-label="Save" title="Save" disabled={!v || !!draft} onClick={() => setBox("save")}>
          <Download size={20} strokeWidth={1.75} />
        </button>
        <button type="button" className="code-ic" aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen" : "Full screen"} disabled={!v || !!draft} onClick={() => (setFull(!full), setTab("result"))}>
          {full ? <Minimize2 size={19} strokeWidth={1.75} /> : <Maximize2 size={19} strokeWidth={1.75} />}
        </button>
        <Menu align="end" items={more} trigger={<button type="button" className="code-ic" aria-label="More" title="More"><Ellipsis size={21} strokeWidth={1.75} /></button>} />
        {!phone && (
          <button type="button" className="code-ic" aria-label="Close" title="Close" onClick={onClose}>
            <X size={20} strokeWidth={1.75} />
          </button>
        )}
      </header>

      <div className="code-stage">
        {v && runs && !draft && (
          <div hidden={shows !== "result"}>
            <RunFrame key={`${v.seat}:${round}`} lang={v.lang} text={v.text} name={v.name} keepAs={`${code.research ?? "new"}.${v.project}`} onTold={onTold} />
          </div>
        )}
        {v && !runs && !draft && shows === "result" && (
          <div className="code-off">
            <button type="button" onClick={run} aria-label="Run">
              <Play size={30} strokeWidth={1.75} fill="currentColor" />
            </button>
            <p>{changed ? "Run it to see your change" : "Stopped"}</p>
          </div>
        )}
        {shows === "code" && (draft ? <Editor key="draft" text={draft.text} lang={draft.lang} /> : v && <Editor key={v.seat} text={text} lang={v.lang} bad={changed ? undefined : trouble?.line} at={at} onChange={code.busy ? undefined : (text) => (code.draft(text), setEdited({ seat: v.seat, text }))} onRun={run} />)}
        {shows === "messages" && (
          <div className="code-out" role="log" aria-label="Messages">
            {lines.length ? (
              <ul>
                {lines.map((l) => (
                  <li key={l.n} data-bad={l.bad || undefined}>
                    <span>{l.text}</span>
                    {!!l.line && (
                      <button type="button" onClick={() => goTo(l.line!)}>
                        Line {l.line}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>What the program prints, and what goes wrong in it, shows here.</p>
            )}
          </div>
        )}
        {trouble && trouble !== hush && !draft && !changed && (
          <div className="code-trouble" role="alert">
            <button type="button" className="code-what" disabled={!trouble.line} onClick={() => trouble.line && goTo(trouble.line)}>
              <b>{trouble.kind === "blank" ? "Nothing to see" : trouble.kind ? "Not all of it is there" : trouble.line ? `Something is wrong in line ${trouble.line}` : "Something is wrong"}</b>
              <span>{trouble.text}</span>
            </button>
            <button type="button" className="code-go-btn" disabled={code.busy} onClick={() => code.fix(trouble)}>
              {code.busy ? "Fixing" : "Fix it"}
            </button>
            <button type="button" className="code-ic" aria-label="Dismiss" onClick={() => setHush(trouble)}>
              <X size={17} strokeWidth={2} />
            </button>
          </div>
        )}
      </div>

      <footer>
        {v && !full && v !== newest && !draft && (
          <p className="code-older">
            <Eye size={16} strokeWidth={1.75} /> <span>Version {v.n} is on. A change you ask for goes from here.</span>
            <button type="button" onClick={() => code.look(null)}>
              Latest
            </button>
          </p>
        )}
        <div className="code-tools">
          <div className="code-seg" role="tablist" aria-label="What to show">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={shows === id} disabled={!!draft} onClick={() => setTab(id)}>
                {label}
                {id === "messages" && lines.some((l) => l.bad) && <i aria-label=", with a mistake" />}
              </button>
            ))}
          </div>
          {runs && ended ? (
            <button type="button" className="code-run" disabled={!!draft} aria-label="Run again" onClick={run}>
              <RotateCw size={16} strokeWidth={2.25} /> <span>Run again</span>
            </button>
          ) : runs ? (
            <button type="button" className="code-run" disabled={!v || !!draft} aria-label="Stop" onClick={() => setStopped(true)}>
              <Square size={15} fill="currentColor" /> <span>Stop</span>
            </button>
          ) : (
            <button type="button" className="code-run" data-new={changed || undefined} disabled={!v || !!draft || (changed && code.busy)} aria-label="Run" onClick={run}>
              <Play size={16} fill="currentColor" /> <span>Run</span>
            </button>
          )}
        </div>
        {phone && <Ask code={code} />}
      </footer>

      {box === "versions" && (
        <Dialog open onClose={() => setBox(null)} title="Versions" width="max-w-md">
          {list}
        </Dialog>
      )}
      {(box === "save" || box === "share") && v && <SaveCode version={{ ...v, text }} share={box === "share"} folderId={folderId} onClose={() => setBox(null)} />}
    </section>
  );
}

function Versions({ versions, others, now, code, onPick }: { versions: CodeVersion[]; others: CodeVersion[]; now: CodeVersion | null; code: Code; onPick: (seat: string) => void }) {
  const row = (v: CodeVersion, title: string) => (
    <li key={v.seat}>
      <button type="button" aria-current={v === now || undefined} onClick={() => onPick(v.seat)}>
        {v === now ? <Check size={18} strokeWidth={2} /> : <Undo2 size={18} strokeWidth={1.75} />}
        <span>
          <b>{title}</b>
          <small>
            {v.label}
            {code.troubles.has(v.seat) || v.missed || v.cut ? ", with a mistake" : ""}
          </small>
        </span>
      </button>
    </li>
  );
  return (
    <div className="code-versions">
      <ul>{versions.map((v) => row(v, `Version ${v.n}`))}</ul>
      {others.length > 0 && (
        <>
          <h3>Also in this chat</h3>
          <ul>{others.map((v) => row(v, v.name))}</ul>
        </>
      )}
    </div>
  );
}

/** The box to ask for a change in, where the pane lies over the chat. */
function Ask({ code }: { code: Code }) {
  const [text, setText] = React.useState("");
  return (
    <form
      className="code-ask"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        code.ask(text.trim());
        setText("");
      }}
    >
      {code.busy ? (
        <p role="status">
          <Sparkles size={17} strokeWidth={1.75} /> <span className="gs-shimmer">Working on it</span>
        </p>
      ) : (
        <input value={text} maxLength={10_000} placeholder="Ask for a change" aria-label="Ask for a change" enterKeyHint="send" autoComplete="off" onChange={(e) => setText(e.target.value)} />
      )}
      <button type="submit" aria-label="Send" disabled={code.busy || !text.trim()} onPointerDown={(e) => e.preventDefault()}>
        <ArrowUp size={21} strokeWidth={2} />
      </button>
    </form>
  );
}

const PAIR = 2;
/** The program to read and to change. What is typed lies unseen over the coloured lines. */
export function Editor({ text, lang, bad, at, onChange, onRun }: { text: string; lang: CodeVersion["lang"]; bad?: number; /** The line to show. */ at?: { line: number } | null; onChange?: (text: string) => void; onRun?: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const html = React.useMemo(() => paint(text, lang), [text, lang]);
  const writes = !onRun;
  React.useLayoutEffect(() => {
    const el = box.current;
    // While it is written, its last lines are in sight.
    if (el && writes) el.scrollTop = el.scrollHeight;
  }, [writes, text]);
  React.useLayoutEffect(() => {
    const el = box.current;
    const line = el?.querySelectorAll<HTMLElement>("pre > div")[(at?.line ?? 0) - 1];
    if (el && line) el.scrollTo({ top: Math.max(0, line.offsetTop - el.clientHeight / 3), left: 0 });
  }, [at]);
  return (
    <div ref={box} className="code-editor">
      <div>
        <div className="code-nums" aria-hidden>
          {html.map((_, i) => i + 1).join("\n")}
        </div>
        <div className="code-lines">
          <pre aria-hidden={!writes || undefined} dangerouslySetInnerHTML={{ __html: html.map((l, i) => `<div${i + 1 === bad ? ' class="bad"' : ""}>${l || " "}</div>`).join("") }} />
          {!writes && (
            <textarea
              ref={field} value={text} readOnly={!onChange} spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off" wrap="off" aria-label="Code"
              onChange={(e) => onChange?.(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  return onRun?.();
                }
                // Escape first, then Tab, leaves the field as everywhere.
                if (e.key !== "Tab" || e.shiftKey || !onChange || field.current?.dataset.leaves) return;
                e.preventDefault();
                document.execCommand("insertText", false, " ".repeat(PAIR));
              }}
              onKeyUp={(e) => {
                if (e.key === "Escape") field.current!.dataset.leaves = "1";
                else if (e.key !== "Tab") delete field.current!.dataset.leaves;
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

