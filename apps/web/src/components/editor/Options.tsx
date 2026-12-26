"use client";
import * as React from "react";
import { Check, ChevronLeft, ChevronRight, Cpu, Globe, Plus, ShieldCheck, ShieldOff, SlidersHorizontal, Sparkles, Trash2, X } from "lucide-react";
import { HIDDEN_KINDS, HIDDEN_LABEL, MAX_HIDDEN_CHARS, type AIPublicConfig, type HiddenKind } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { chooseModel } from "@/lib/aiStatus";
import { hideWords, loadAnonymizer, setAnonymizer, showWord, useAnonymizer } from "@/lib/anonymizer";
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

/** The list of what is hidden. Something can be added by hand too, before any file is looked at. */
function Hidden({ attempt }: { attempt: (what: Promise<void>) => void }) {
  const words = useAnonymizer()?.words ?? [];
  const [text, setText] = React.useState("");
  const [kind, setKind] = React.useState<HiddenKind>("person");
  const add = () => {
    if (text.trim()) attempt(hideWords([{ text, kind }]).then(() => setText("")));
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
        <select value={kind} aria-label="What it is" onChange={(e) => setKind(e.target.value as HiddenKind)}>
          {HIDDEN_KINDS.map((k) => (
            <option key={k} value={k}>
              {HIDDEN_LABEL[k]}
            </option>
          ))}
        </select>
        <button type="button" aria-label="Hide it" disabled={!text.trim()} onClick={add}>
          <Plus size={20} />
        </button>
      </div>
      {words.length > 0 && (
        <ul className="gs-opt-words gs-opts-group">
          {[...words].reverse().map((w) => (
            <li key={w.id}>
              <span>{w.text}</span>
              <em className="gs-label">
                {HIDDEN_LABEL[w.kind]} {w.n}
              </em>
              <button type="button" aria-label={`Stop hiding ${w.text}`} onClick={() => attempt(showWord(w.id))}>
                <Trash2 size={18} strokeWidth={1.75} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!words.length && <p className="gs-opt-note">Nothing yet. What you highlight in a file is listed here and stays hidden in every file and message.</p>}
    </>
  );
}

const TITLES = { models: "Model", words: "Hidden", jobs: "What it does" };

export function Options({ status, web, jobs, more, sheet, onDone }: OptionsProps) {
  const toast = useToast();
  const state = useAnonymizer();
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
            {on && <Row className="gs-opt-under" label="Hidden so far" onClick={() => go("words")} end={<><small>{state?.words.length ?? 0}</small> <ChevronRight size={18} className="gs-opt-more" /></>} />}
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
          {shown === "words" && <Hidden attempt={attempt} />}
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
