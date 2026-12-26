"use client";
import * as React from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Cpu, Globe, Plus, ShieldCheck, ShieldOff, SlidersHorizontal, Sparkles, Trash2, X } from "lucide-react";
import { HIDDEN_KINDS, HIDDEN_LABEL, KIND_NAME, MAX_HIDDEN_CHARS, type AIPublicConfig, type HiddenKind, type HiddenWord } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { chooseModel } from "@/lib/aiStatus";
import { hideWords, loadAnonymizer, setAnonymizer, showWord, useAnonymizer, wordsHere } from "@/lib/anonymizer";
import { errorMessage } from "@/lib/api";
import "./options.css";

/*
 * What the assistant works with: the model, the anonymizer, the web. On the phone it is a sheet like the one that adds
 * files, which is pulled down to close it. On the web it slides up over the box to write in: see CounterPlace in
 * Counter.tsx.
 */

interface Toggle {
  on: boolean;
  set: (on: boolean) => void;
}
export interface OptionsProps {
  status: AIPublicConfig | null;
  /** Null where it cannot be used. */
  web?: Toggle | null;
  /** What the assistant is there for, where it can do more than one thing. */
  jobs?: { now: string; items: { label: string; checked?: boolean; onSelect?: () => void }[] };
  /** More that this box can do, under the rest. */
  more?: React.ReactNode;
  /** The conversation it is about. */
  here?: Here;
  /** In a sheet of the app, which has its own way to close. */
  sheet?: boolean;
  onDone?: () => void;
}

function Row({ icon, label, about, end, className, ...props }: { icon?: React.ReactNode; label: React.ReactNode; about?: React.ReactNode; end?: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cn("gs-opt", className)} {...props}>
      {icon}
      <span>
        <b>{label}</b>
        {about && <small>{about}</small>}
      </span>
      {end}
    </button>
  );
}
export function OptionSwitch({ on, set, ...row }: Toggle & { icon: React.ReactNode; label: string; about?: string; disabled?: boolean }) {
  return <Row role="switch" aria-checked={on} onClick={() => set(!on)} end={<i className="gs-opt-switch" />} {...row} />;
}

function Models({ status, attempt, isAdmin }: { status: AIPublicConfig; attempt: (what: Promise<void>) => void; isAdmin: boolean }) {
  const all = status.models ?? [];
  const groups = [
    { name: "Outside your network", list: all.filter((m) => !m.local) },
    { name: "On your network", list: all.filter((m) => m.local) },
  ].filter((g) => g.list.length);
  return (
    <>
      {groups.map((g) => (
    <section key={g.name} aria-label={g.name}>
      <h3>{g.name}</h3>
      <div className="gs-opts-group">
        {g.list.map((m) => {
          const chosen = (status.chosen ?? null) === m.id;
          return <Row key={m.id ?? ""} aria-pressed={chosen} label={m.name} about={m.by} onClick={() => chosen || attempt(chooseModel(m.id).then(loadAnonymizer))} end={chosen && <Check size={20} className="gs-opt-ok" />} />;
        })}
      </div>
    </section>
      ))}
      {isAdmin && (
        <p className="gs-opt-note">
          More models are added in <a href="/settings/ai">Settings › AI</a>. Everyone here can choose among them.
        </p>
      )}
    </>
  );
}

/** One hidden word: what the AI gets for it, which can be changed, and the way off the list. */
function Word({ word, from, attempt }: { word: HiddenWord; from?: string; attempt: (what: Promise<void>) => void }) {
  return (
    <li>
      <span>
        {word.text}
        {from && <small>{from}</small>}
      </span>
      <label className="gs-label gs-opt-kind">
        {HIDDEN_LABEL[word.kind]} {word.n}
        <ChevronDown size={13} strokeWidth={2.4} />
        <KindPick value={word.kind} label={`What “${word.text}” is`} onPick={(kind) => attempt(hideWords([{ text: word.text, kind }]))} />
      </label>
      <button type="button" aria-label={`Stop hiding ${word.text}`} onClick={() => attempt(showWord(word.id))}>
        <Trash2 size={18} strokeWidth={1.75} />
      </button>
    </li>
  );
}
const KindPick = ({ value, label, onPick }: { value: HiddenKind; label: string; onPick: (kind: HiddenKind) => void }) => (
  <select value={value} aria-label={label} onChange={(e) => onPick(e.target.value as HiddenKind)}>
    {HIDDEN_KINDS.map((k) => (
      <option key={k} value={k}>
        {KIND_NAME[k]}
      </option>
    ))}
  </select>
);

/** What this conversation has to do with, to tell its own hidden words from those of other files and chats. */
export interface Here {
  /** What was said and typed in it. */
  texts: () => (string | undefined)[];
  /** The files that go along. */
  files: readonly string[];
  /** Words that were put on the list here. */
  added: Set<string>;
}
const NOWHERE: Here = { texts: () => [], files: [], added: new Set() };
const useWords = (here: Here | undefined) => {
  const words = useAnonymizer()?.words;
  const { texts, files, added } = here ?? NOWHERE;
  const key = files.join(" ");
  return React.useMemo(() => {
    const ids = wordsHere(texts(), key ? key.split(" ") : []);
    const all = [...(words ?? [])].reverse();
    return { mine: all.filter((w) => ids.has(w.id) || added.has(w.id)), others: all.filter((w) => !ids.has(w.id) && !added.has(w.id)) };
    // The texts are read when the list changes or is opened.
  }, [words, key, added]);
};

/** The list of what is hidden. Something can be added by hand too, before any file is looked at. */
function Hidden({ here, attempt }: { here?: Here; attempt: (what: Promise<void>) => void }) {
  const { mine, others } = useWords(here);
  const files = useAnonymizer()?.files;
  const [text, setText] = React.useState("");
  const [kind, setKind] = React.useState<HiddenKind>("person");
  const add = () => {
    if (!text.trim()) return;
    attempt(
      hideWords([{ text, kind }], (id) => here?.added.add(id)).then(() => setText("")),
    );
  };
  const from = (w: HiddenWord) => {
    const names = (files ?? []).filter((f) => f.words.includes(w.id)).map((f) => f.name);
    return names.length ? `From ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}` : "Added in a chat or by hand";
  };
  return (
    <>
      {/* No form: on the web this stands inside the one of the message box, and browsers keep the submit of a form in a form to themselves and load the page anew. */}
      <div className="gs-opt-add" role="group" aria-label="Hide a name or word">
        <input
          value={text} maxLength={MAX_HIDDEN_CHARS} placeholder="Name or word" aria-label="Name or word" enterKeyHint="done" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
        />
        <KindPick value={kind} label="What it is" onPick={setKind} />
        <button type="button" aria-label="Hide it" disabled={!text.trim()} onClick={add}>
          <Plus size={20} />
        </button>
      </div>
      <section aria-label="In this chat">
        {others.length > 0 && <h3>In this chat</h3>}
        {mine.length > 0 ? (
          <ul className="gs-opt-words gs-opts-group">
            {mine.map((w) => (
              <Word key={w.id} word={w} attempt={attempt} />
            ))}
          </ul>
        ) : (
          <p className="gs-opt-note">Nothing yet. What you highlight in a file, or add here, is listed here.</p>
        )}
      </section>
      {others.length > 0 && (
        <section aria-label="From other files and chats">
          <h3>From other files and chats</h3>
          <p className="gs-opt-note">Not part of this chat. They stay hidden if they ever come up in it.</p>
          <ul className="gs-opt-words gs-opts-group">
            {others.map((w) => (
              <Word key={w.id} word={w} from={from(w)} attempt={attempt} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const TITLES = { models: "Model", words: "Hidden", jobs: "What it does" };

export function Options({ status, web, jobs, more, here, sheet, onDone }: OptionsProps) {
  const toast = useToast();
  const state = useAnonymizer();
  const { mine: hidden } = useWords(here);
  const [sub, setSub] = React.useState<keyof typeof TITLES | null>(null);
  const [shown, setShown] = React.useState<keyof typeof TITLES>("models");
  const go = (to: keyof typeof TITLES | null) => {
    if (to) setShown(to);
    setSub(to);
  };
  const attempt = (what: Promise<void>) => void what.catch((err) => toast(errorMessage(err), "error"));
  // What another device or a file added meanwhile.
  React.useEffect(() => void loadAnonymizer(), []);
  const models = status?.models ?? [];
  const mine = models.find((m) => m.id === (status?.chosen ?? null));
  const outside = state?.outside ?? true;
  const on = !!state?.on;
  const isAdmin = !!state?.admin;
  const head = (title: string, back = false) => (
    <div className="gs-opts-head">
      {back && (
        <button type="button" aria-label="Back" onClick={() => go(null)}>
          <ChevronLeft size={sheet ? 24 : 18} strokeWidth={1.9} />
        </button>
      )}
      <b>{title}</b>
      {!sheet && (
        <button type="button" className="gs-opts-done" aria-label="Close the options" onClick={onDone}>
          <X size={16} strokeWidth={1.9} />
        </button>
      )}
    </div>
  );
  return (
    <div className="gs-opts-views" data-sheet={sheet || undefined} data-sub={sub ?? undefined}>
      <div className="gs-opts-root" inert={!!sub}>
        {!sheet && head("Options")}
        <div className="gs-opts-list">
          {status?.configured && (
            <div className="gs-opts-group">
              <Row
                icon={<Cpu size={22} strokeWidth={1.75} />} label={mine?.name ?? status.model ?? "Model"} disabled={models.length < 2 && !isAdmin} onClick={() => go("models")}
                about={`${mine ? `${mine.by}, ` : ""}${outside ? "outside" : "on"} your network`}
                end={(models.length > 1 || isAdmin) && <ChevronRight size={18} className="gs-opt-more" />}
              />
            </div>
          )}
          <div className="gs-opts-group">
            <OptionSwitch
              on={on} set={(next) => attempt(setAnonymizer(next === outside ? "auto" : next ? "on" : "off"))} disabled={!state} label="Anonymizer"
              icon={on ? <ShieldCheck size={22} strokeWidth={1.9} className="gs-opt-ok" /> : <ShieldOff size={22} strokeWidth={1.75} />}
              about={on ? (status?.voice && !status.voiceLive ? "Covers text, not your voice" : "The AI gets labels instead") : outside ? "Off: the AI sees everything" : "Not needed on your network"}
            />
            {on && <Row className="gs-opt-under" label="Hidden in this chat" onClick={() => go("words")} end={<><small>{hidden.length}</small> <ChevronRight size={18} className="gs-opt-more" /></>} />}
          </div>
          {(web || more || jobs) && (
            <div className="gs-opts-group">
              {web && <OptionSwitch on={web.on} set={web.set} icon={<Globe size={22} strokeWidth={1.75} />} label="Web search" />}
              {more}
              {jobs && <Row icon={<Sparkles size={22} strokeWidth={1.75} />} label="What it does" about={jobs.now} onClick={() => go("jobs")} end={<ChevronRight size={18} className="gs-opt-more" />} />}
            </div>
          )}
        </div>
      </div>
      <div className="gs-opts-sub" inert={!sub}>
        {head(TITLES[shown], true)}
        <div className="gs-opts-list">
          {shown === "models" && status && <Models status={status} attempt={attempt} isAdmin={isAdmin} />}
          {shown === "words" && <Hidden here={here} attempt={attempt} />}
          {shown === "jobs" && jobs?.items.map((j) => <Row key={j.label} aria-pressed={!!j.checked} label={j.label} onClick={() => (j.onSelect?.(), onDone?.())} end={j.checked && <Check size={20} className="gs-opt-ok" />} />)}
        </div>
      </div>
    </div>
  );
}

/** Opens the options. While the anonymizer is on it says so, and how much of what is being written is hidden. */
export function OptionsButton({ on, hidden, onClick, className, size = 22 }: { on: boolean; hidden: number; onClick: () => void; className?: string; size?: number }) {
  return (
    <button type="button" className={cn("gs-opts-button", className)} data-on={on || undefined} aria-label={`Options${on ? `. The anonymizer is on${hidden ? `, ${hidden} hidden in your message` : ""}` : ""}`} onClick={onClick}>
      <span>
        <SlidersHorizontal size={size} strokeWidth={1.75} />
        {on && <ShieldCheck size={13} strokeWidth={2.4} className="gs-opts-badge" />}
      </span>
      {on && hidden > 0 && (
        <span className="gs-opts-count" data-late>
          {hidden} hidden
        </span>
      )}
    </button>
  );
}
