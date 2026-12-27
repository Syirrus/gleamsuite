"use client";
import * as React from "react";
import { ChevronRight, Lightbulb, PencilLine, Trash2 } from "lucide-react";
import { MAX_SKILL_STEPS, SKILL_IDLE_DAYS, SKILL_LIMITS, needsOf, type AddonSkill, type SkillRef, type SkillStep } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { changeSkill, dropSkill, keepSkill, letSkillsOut, useServers, useSkills } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { useOpenDoc } from "./DocFrom";
import { Switch } from "./PlusSheet";
import { Sheet } from "./Sheet";

/*
 * Skills of Sys:Admin: how something is done on a person's servers, once it worked there. One is offered under the
 * answer that found it out, and counts only after a tap on Keep.
 */

const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
const idle = (s: AddonSkill, now: number) => now - Date.parse(s.usedAt ?? s.at) > SKILL_IDLE_DAYS * 24 * 3600_000;
const placeOf = (s: AddonSkill) => (!s.server ? "Any server" : (s.server.name ?? "Its server was removed"));

/** The commands, as they will be asked for. */
const Steps = ({ steps }: { steps: SkillStep[] }) => (
  <ol className="grid min-w-0 gap-2.5">
    {steps.map((s, i) => (
      <li key={i} className="grid min-w-0 gap-1.5">
        <pre className="app-run-line">{s.command}</pre>
        {s.admin && <p className="app-hint">As administrator</p>}
      </li>
    ))}
  </ol>
);

/** Does something with a skill, and says so when it did not work. */
function useAct() {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const act = async (what: () => Promise<unknown>, said?: string) => {
    setBusy(true);
    try {
      await what();
      if (said) toast(said);
      return true;
    } catch (err) {
      toast(errorMessage(err), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
}

const Two = ({ skill, busy, act, after }: { skill: AddonSkill; busy: boolean; act: ReturnType<typeof useAct>["act"]; after?: () => void }) => (
  <div className="app-two">
    <button type="button" className="app-btn" disabled={busy} onClick={() => void act(() => dropSkill(skill.id)).then((ok) => ok && after?.())}>
      Not now
    </button>
    <button type="button" className="app-btn" data-go disabled={busy} onClick={() => void act(() => keepSkill(skill.id), skill.updates ? "Skill updated" : "Skill kept").then((ok) => ok && after?.())}>
      {skill.updates ? "Update" : "Keep"}
    </button>
  </div>
);

/** Under the answer that found out how something is done. */
export function SkillCard({ skill: ref, fresh }: { skill: SkillRef; fresh: boolean }) {
  const { skills, load } = useSkills();
  const { busy, act } = useAct();
  const [open, setOpen] = React.useState(false);
  const skill = skills?.find((s) => s.id === ref.id);
  React.useEffect(() => void load(), [ref.id, load]);
  if (!skill) return null;
  const needs = needsOf(skill.steps);
  return (
    <>
      {skill.draft ? (
        <section aria-label="A skill to keep" className="app-card" data-in={fresh ? "" : undefined}>
          <p className="app-card-head flex gap-2.5">
            <Lightbulb size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" />
            <span className="min-w-0 break-words">{skill.updates ? `Update the skill “${skill.updates.name}”?` : "Remember how this is done?"}</span>
          </p>
          <div className="app-card-body grid gap-2.5">
            <p className="break-words">
              <b className="font-semibold">{skill.name}</b>
              {skill.when && <span className="block text-muted">{skill.when}</span>}
            </p>
            <Steps steps={skill.steps} />
            {/* All that the AI gets of it later stands here, before anybody keeps it. */}
            {(skill.finished || skill.mind) && (
              <dl className="app-about">
                {skill.finished && (
                  <>
                    <dt>Finished when</dt>
                    <dd>{skill.finished}</dd>
                  </>
                )}
                {skill.mind && (
                  <>
                    <dt>Noted by the AI</dt>
                    <dd>{skill.mind}</dd>
                  </>
                )}
              </dl>
            )}
            <p className="app-hint">
              {needs.length > 0 && `${needs.join(" and ")} ${needs.length === 1 ? "is" : "are"} filled in each time. `}
              Next time it begins with {skill.steps.length === 1 ? "this command" : "these commands"} on {placeOf(skill)}, and still asks you before each.
            </p>
            <button type="button" className="app-link justify-self-start" onClick={() => setOpen(true)}>
              Change it first
            </button>
          </div>
          <Two skill={skill} busy={busy} act={act} />
        </section>
      ) : (
        <section aria-label="Skill" className="app-card">
          <SkillRow skill={skill} about="Kept as a skill" onOpen={() => setOpen(true)} />
        </section>
      )}
      {open && <SkillSheet id={ref.id} onClose={() => setOpen(false)} />}
    </>
  );
}

function SkillRow({ skill, about, bad, onOpen }: { skill: Pick<AddonSkill, "name">; about: string; bad?: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="app-row" style={{ minHeight: 56 }} onClick={onOpen}>
      <Lightbulb size={20} strokeWidth={1.75} className="shrink-0 text-muted" />
      <span>
        <b>{skill.name}</b>
        <small className={bad ? "text-danger" : undefined}>{about}</small>
      </span>
      <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
    </button>
  );
}

/** The skills an answer went by. One that was deleted since is only named. */
export function WentBySkills({ by }: { by: SkillRef[] }) {
  const { skills, load } = useSkills();
  const [open, setOpen] = React.useState<string | null>(null);
  React.useEffect(() => void load(), [load]);
  return (
    <section aria-label="Skills" className="app-card">
      <p className="app-card-head">It went by a skill</p>
      {by.map((ref) => {
        const now = skills?.find((s) => s.id === ref.id);
        return now ? <SkillRow key={ref.id} skill={now} about={now.when} onOpen={() => setOpen(now.id)} /> : <p key={ref.id} className="app-card-body break-words">{ref.name}</p>;
      })}
      {open && <SkillSheet id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function Change({ skill, onDone }: { skill: AddonSkill; onDone: () => void }) {
  const { busy, act } = useAct();
  const { servers } = useServers();
  const [text, setText] = React.useState(() => ({ name: skill.name, when: skill.when, finished: skill.finished, mind: skill.mind }));
  const [steps, setSteps] = React.useState(skill.steps);
  const [server, setServer] = React.useState(skill.server?.id ?? "");
  const step = (i: number, to: SkillStep | null) => setSteps(steps.flatMap((s, n) => (n !== i ? [s] : to ? [to] : [])));
  const area = (key: "when" | "finished" | "mind", label: string, about?: string) => (
    <label>
      <span>{label}</span>
      <textarea className="app-field resize-none" style={{ borderRadius: 20 }} rows={3} maxLength={SKILL_LIMITS[key]} value={text[key]} onChange={(e) => setText({ ...text, [key]: e.target.value })} />
      {about && <small>{about}</small>}
    </label>
  );
  return (
    <form
      className="app-form"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => changeSkill(skill.id, { ...text, steps: steps.map((s) => ({ command: s.command.trim(), ...(s.admin ? { admin: true as const } : {}) })), server: server || null }), "Saved").then((ok) => ok && onDone());
      }}
    >
      <h2>Change the skill</h2>
      <label>
        <span>Name</span>
        <input className="app-field" value={text.name} maxLength={SKILL_LIMITS.name} required onChange={(e) => setText({ ...text, name: e.target.value })} />
      </label>
      {area("when", "Use when", "By these words it is found.")}
      {steps.map((s, i) => (
        <div key={i} className="grid gap-1.5">
          <label>
            <span>{steps.length > 1 ? `Command ${i + 1}` : "Command"}</span>
            <textarea
              className="app-field app-key" rows={Math.min(9, 1 + Math.ceil(s.command.length / 34))} maxLength={SKILL_LIMITS.command} required value={s.command} autoCapitalize="off" autoCorrect="off" spellCheck={false}
              onChange={(e) => step(i, { ...s, command: e.target.value })}
            />
          </label>
          <Switch on={!!s.admin} label="As administrator" onChange={(on) => step(i, { command: s.command, ...(on ? { admin: true as const } : {}) })} />
          {steps.length > 1 && (
            <button type="button" className="app-link justify-self-start px-1.5" onClick={() => step(i, null)}>
              Leave this command out
            </button>
          )}
        </div>
      ))}
      <p className="app-hint px-1.5">What changes each time stands in braces and capitals, such as {"{LINK}"}.</p>
      {steps.length < MAX_SKILL_STEPS && (
        <button type="button" className="app-link" onClick={() => setSteps([...steps, { command: "" }])}>
          Add a command
        </button>
      )}
      {area("finished", "Finished when")}
      {area("mind", "Good to know")}
      <label>
        <span>Server</span>
        <select className="app-field" value={server} onChange={(e) => setServer(e.target.value)}>
          <option value="">Any server</option>
          {skill.server && !servers?.some((s) => s.id === skill.server!.id) && <option value={skill.server.id}>{placeOf(skill)}</option>}
          {servers?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="app-two" style={{ padding: 0 }}>
        <button type="button" className="app-btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="app-btn" data-go disabled={busy || !text.name.trim() || steps.some((s) => !s.command.trim())}>
          Save
        </button>
      </div>
    </form>
  );
}

export function SkillSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { skills } = useSkills();
  const { busy, act } = useAct();
  const openDoc = useOpenDoc();
  const [change, setChange] = React.useState(false);
  const [sure, setSure] = React.useState(false);
  // It stays readable while the sheet goes down after a delete.
  const found = skills?.find((s) => s.id === id) ?? null;
  const [last, setLast] = React.useState(found);
  if (found && found !== last) setLast(found);
  const skill = found ?? last;
  const top = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => void top.current?.closest(".app-sheet")?.scrollTo(0, 0), [change]);
  if (!skill) return null;
  const needs = needsOf(skill.steps);
  return (
    <Sheet label="Skill" onClose={onClose}>
      {(close) => (
        <>
          <span ref={top} />
          {change ? (
            <Change skill={skill} onDone={() => setChange(false)} />
          ) : (
            <div className="app-form">
              <h2 className="break-words">{skill.name}</h2>
              {skill.failedAt && <p className="app-note" data-bad>{`It did not work on ${day(skill.failedAt)}. The next time it finds out how it is done now, and offers you a new version.`}</p>}
              <dl className="app-about">
                {skill.when && (
                  <>
                    <dt>Use when</dt>
                    <dd>{skill.when}</dd>
                  </>
                )}
                <dt>Server</dt>
                <dd>{placeOf(skill)}</dd>
                {needs.length > 0 && (
                  <>
                    <dt>Needs</dt>
                    <dd>{needs.join(", ")}</dd>
                  </>
                )}
                {skill.finished && (
                  <>
                    <dt>Finished</dt>
                    <dd>{skill.finished}</dd>
                  </>
                )}
                {skill.mind && (
                  <>
                    <dt>Good to know</dt>
                    <dd>{skill.mind}</dd>
                  </>
                )}
                {skill.from && (
                  <>
                    <dt>From</dt>
                    <dd>
                      <button type="button" className="text-left font-semibold text-accent" onClick={() => openDoc(skill.from!)}>
                        {skill.from.title}
                      </button>
                    </dd>
                  </>
                )}
                {!skill.draft && (
                  <>
                    <dt>Used</dt>
                    <dd>{skill.used ? `${skill.used === 1 ? "Once" : `${skill.used} times`}, last on ${day(skill.usedAt!)}` : "Not yet"}</dd>
                  </>
                )}
              </dl>
              <Steps steps={skill.steps} />
              {!skill.draft && (
                <div className="app-group">
                  <Switch on={skill.on} disabled={busy} label="Use this skill" about="Each command still waits for your yes." onChange={(on) => void act(() => changeSkill(skill.id, { on }))} />
                </div>
              )}
              <button type="button" className="app-btn" data-wide onClick={() => setChange(true)}>
                <PencilLine size={19} strokeWidth={1.75} /> Change
              </button>
              {skill.draft ? (
                <div className="-mx-4 -mt-1">
                  <Two skill={skill} busy={busy} act={act} after={close} />
                </div>
              ) : (
                <button type="button" className="app-btn" data-bad data-wide disabled={busy} onClick={() => (sure ? void act(() => dropSkill(skill.id), "Skill deleted").then((ok) => ok && close()) : setSure(true))}>
                  <Trash2 size={19} strokeWidth={1.75} /> {sure ? "Tap again to delete" : "Delete"}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

const FIRST = 6;

/** What it has learned, on the start screen of Sys:Admin. */
export function Skills() {
  const { skills, load } = useSkills();
  const { busy, act } = useAct();
  const [open, setOpen] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);
  const [now] = React.useState(() => Date.now());
  React.useEffect(() => void load(), [load]);
  if (!skills) return null;
  const kept = skills.filter((s) => !s.draft);
  const away = kept.filter((s) => s.away).length;
  const unused = kept.filter((s) => s.on && idle(s, now)).length;
  const about = (s: AddonSkill) =>
    s.failedAt ? "Did not work the last time" : !s.on ? "Switched off" : s.server && !s.server.name ? "Its server was removed" : idle(s, now) ? `Not used since ${day(s.usedAt ?? s.at)}` : [placeOf(s), s.used ? `used ${s.used === 1 ? "once" : `${s.used} times`}` : "not used yet"].join(" · ");
  return (
    <>
      <h2 className="app-sec" id="skills">
        Skills
      </h2>
      {!kept.length && <p className="app-hint px-[22px] pb-4">When something took finding out and then worked, it offers to remember how. What you keep stands here.</p>}
      {kept.length > 0 && (
        <div className="app-group" role="group" aria-labelledby="skills">
          {(all ? kept : kept.slice(0, FIRST)).map((s) => (
            <SkillRow key={s.id} skill={s} about={about(s)} bad={!!s.failedAt} onOpen={() => setOpen(s.id)} />
          ))}
          {!all && kept.length > FIRST && (
            <button type="button" className="app-row text-accent" style={{ minHeight: 52 }} onClick={() => setAll(true)}>
              <span>{kept.length - FIRST} more</span>
            </button>
          )}
          {away > 0 && (
            <button type="button" className="app-row text-accent" style={{ minHeight: 52 }} disabled={busy} onClick={() => void act(letSkillsOut)}>
              <span>
                Let this AI read them
                <small style={{ whiteSpace: "normal" }}>{away === kept.length ? "They were" : `${away} of them ${away === 1 ? "was" : "were"}`} kept with an AI on your own network. The one in use now is outside it.</small>
              </span>
            </button>
          )}
        </div>
      )}
      {unused > 0 && <p className="app-hint -mt-1 px-[22px] pb-3">{unused === 1 ? "One was" : `${unused} were`} not used for two months. Delete what you no longer need, so that it does not get in the way.</p>}
      {open && <SkillSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
