"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import { ArrowDown, BookOpen, ChevronDown, ChevronLeft, ExternalLink, Pencil, SquarePen, Trash2, Sparkles } from "lucide-react";
import { RESEARCH_TITLE, chosenServers, greeting, serverNames, type AddonChoice } from "@gleamsuite/core";
import type { FileRun } from "@gleamsuite/core/agent";
import { WorkspaceLogo, useToast } from "@gleamsuite/ui";
import { useServers } from "@/lib/addons";
import { MusicOpen } from "@/components/music/bits";
import { MiniBar } from "@/components/music/Playing";
import { errorMessage } from "@/lib/api";
import { fetchResearch, keepAsResearch, renameResearch, researchSources, saveChecked, trashResearch, type KeyedTurn } from "@/lib/research";
import { useJobs } from "@/components/jobs/JobsHost";
import { Glide, heightOf } from "@/lib/glide";
import { comeFrom } from "@/lib/motion";
import { OptionSwitch } from "@/components/editor/Options";
import { takeHandoffs } from "@/lib/serverRun";
import { useCode, CodeContext } from "@/components/code/useCode";
import { useAttach } from "./attach";
import { BellOffer } from "./Bell";
import { forget, useChat, working, type Attached, type Chat } from "./chat";
import { SavedResearch } from "./Documentation";
import { Composer, countOf } from "./Composer";
import { keepWeb, useApp, webKept } from "./context";
import { Exchange, Question } from "./Exchange";
import { MenuIcon } from "./MenuIcon";
import { PlusSheet } from "./PlusSheet";
import { useServerPick } from "./ServerPick";
import { Sheet } from "./Sheet";

// These are large and rarely needed at first.
const FactCheckDialog = dynamic(() => import("@/components/editor/FactCheck").then((m) => m.FactCheckDialog), { ssr: false });
const CodeLayer = dynamic(() => import("@/components/code/CodeLayer").then((m) => m.CodeLayer), { ssr: false });
const Starts = dynamic(() => import("@/components/code/Starts").then((m) => m.Starts), { ssr: false });
const MakeDialog = dynamic(() => import("@/components/research/MakeDialog").then((m) => m.MakeDialog), { ssr: false });

const STARTS = ["What did I work on this week?", "Tidy my Drive", "Write a thank-you note", "Help me plan my weekend"];
const SERVER_STARTS = ["How are my servers doing?", "Anything wrong in the logs?", "Which updates are due?"];
/** So many exchanges are drawn at once; the older ones follow when there is time. */
const AT_FIRST = 6;
const THEN = 12;

/** Name, "Research this" and the trash: what can be done with a chat as a whole. */
function ChatOptions({ chat, onClose, onGone }: { chat: Chat; onClose: () => void; onGone: () => void }) {
  const view = useChat(chat);
  const toast = useToast();
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState(view.title);
  const id = view.id!;
  return (
    <Sheet label="About this chat" onClose={onClose}>
      {(close) => {
        const attempt = async (what: () => Promise<void>) => {
          try {
            await what();
            close();
          } catch (err) {
            toast(errorMessage(err), "error");
          }
        };
        if (naming) {
          return (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const title = name.trim();
                if (title) void attempt(async () => (await renameResearch(id, title), chat.about({ title })));
              }}
            >
              <h2>Rename</h2>
              <input className="app-field" value={name} maxLength={RESEARCH_TITLE} aria-label="Name" autoFocus onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} enterKeyHint="done" />
              <button type="submit" className="app-btn mt-4" data-go data-wide disabled={!name.trim()}>
                Save
              </button>
            </form>
          );
        }
        return (
          <>
            <h2>{view.title}</h2>
            <button type="button" className="app-row" onClick={() => setNaming(true)}>
              <Pencil size={22} strokeWidth={1.75} className="shrink-0" /> <span>Rename</span>
            </button>
            {!view.research && !view.addon && (
              <button type="button" className="app-row" onClick={() => void attempt(async () => (await keepAsResearch(id), chat.about({ research: true }), toast("Now a topic in Re:Search")))}>
                <BookOpen size={22} strokeWidth={1.75} className="shrink-0" />
                <span>
                  Research this
                  <small style={{ whiteSpace: "normal" }}>Makes it a topic in Re:Search, and what you ask next is looked into thoroughly</small>
                </span>
              </button>
            )}
            {view.research && (
              <a className="app-row" href={`/research/${id}`}>
                <ExternalLink size={22} strokeWidth={1.75} className="shrink-0" />
                <span>
                  All sources and files
                  <small>In the web version</small>
                </span>
              </a>
            )}
            <button
              type="button"
              className="app-row text-danger"
              onClick={() =>
                void attempt(async () => {
                  await trashResearch(id, true);
                  forget(id);
                  onGone();
                  toast("Moved to the trash", "info", { label: "Undo", onClick: () => void trashResearch(id, false).catch((err) => toast(errorMessage(err), "error")) });
                })
              }
            >
              <Trash2 size={22} strokeWidth={1.75} className="shrink-0" /> <span>Move to the trash</span>
            </button>
          </>
        );
      }}
    </Sheet>
  );
}

function Loading() {
  return (
    <div className="app-feed app-column" role="status" aria-label="Opening the chat">
      <div className="app-ghost ml-auto h-12 w-3/5 !rounded-[22px]" />
      <div className="grid gap-3">
        {["w-full", "w-11/12", "w-4/5", "w-2/5"].map((w) => (
          <div key={w} className={`app-ghost h-4 ${w}`} />
        ))}
      </div>
    </div>
  );
}

/** Which server a chat of Sys:Admin is about, under its title. */
function About({ choice }: { choice: AddonChoice }) {
  const { servers } = useServers();
  const names = chosenServers(servers ?? [], choice).map((s) => s.name);
  return <small>{names.length ? `Sys:Admin, ${serverNames(names)}` : "Sys:Admin"}</small>;
}

export function ChatScreen({ chat, front }: { chat: Chat; /** Nothing lies on top of it. */ front: boolean }) {
  const app = useApp();
  const { status } = app;
  const view = useChat(chat);
  const toast = useToast();
  const jobs = useJobs();
  const [sheet, setSheet] = React.useState<"plus" | "about" | null>(null);
  const [web, setWeb] = React.useState(false);
  React.useEffect(() => setWeb(webKept()), []);
  /** Asked for once with the switch; a chat that is research stays it. */
  const [study, setStudy] = React.useState(false);
  const [checking, setChecking] = React.useState<string | null>(null);
  const [making, setMaking] = React.useState(false);
  const fill = React.useRef<((text: string) => void) | null>(null);
  const attach = useAttach(chat, (text) => toast(text, "error"));

  React.useEffect(() => {
    chat.onTrouble = (text) => toast(text, "error");
    chat.onReturn = (text) => fill.current?.(text);
    chat.onEffect = (e) => e.do === "open" && app.openFile(e.item);
  });
  React.useEffect(() => {
    chat.show(true);
    // Out of sight it goes on without this screen. What could not be opened is tried again on coming back.
    const look = () => (document.hidden ? chat.missed() : chat.view.load === "failed" && void chat.load());
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
      chat.show(false);
    };
  }, [chat]);

  const { run, sending } = view;
  const busy = working(run) || (!!sending && !sending.problem);
  const canWeb = !!status?.webSearch && !status.simple;
  const last = run?.turn;
  const [beginning, setBeginning] = React.useState(false);
  const { code, ready: program } = useCode({
    on: !!status?.runCode && !view.addon, of: chat, turns: React.useMemo(() => (last ? [...view.turns, last] : view.turns), [view.turns, last]), busy, front, research: view.id,
    ask: (text) => void chat.ask(text, status, { research: false, web: web && canWeb, refs: [], code: program }),
  });
  const send = (text: string, refs: Attached[] = attach.list) => {
    void chat.ask(text, status, { research: study, web: web && canWeb, refs, code: program });
    if (refs === attach.list) attach.clear();
    setStudy(false);
  };
  const ask = React.useRef(send);
  ask.current = send;
  const onAsk = React.useCallback((text: string, files: Attached[] = []) => ask.current(text, files), []);

  // Undo and other chats go by the list of tasks, so it is read again when this one gets anywhere.
  const stage = run && `${run.id} ${run.status} ${!!run.settled}`;
  const check = jobs?.check;
  React.useEffect(() => {
    if (stage) check?.();
  }, [stage, check]);

  // Work for a kind of file that the server cannot work in runs in the open app: the first screen that sees it starts it.
  const handing = React.useRef<string | null>(null);
  const waits = !working(run) && !!run?.settled?.handoffs.length ? run.id : null;
  React.useEffect(() => {
    if (!waits || handing.current === waits || !front) return;
    handing.current = waits;
    takeHandoffs(waits).then((list) => list.length && jobs?.startHandoffs(list), () => (handing.current = null));
  }, [waits, front, jobs]);

  /* ---------------- the feed ---------------- */

  const list: { turn: KeyedTurn | null; mine: boolean }[] = [...view.turns.map((turn) => ({ turn, mine: false })), ...(run ? [{ turn: null, mine: true }] : [])];
  const count = list.length + (sending ? 1 : 0);
  const empty = count === 0;
  const box = React.useRef<HTMLDivElement>(null);
  const feed = React.useRef<HTMLDivElement>(null);
  const newest = React.useRef<HTMLDivElement>(null);
  const end = React.useRef<HTMLDivElement>(null);
  const dock = React.useRef<HTMLElement>(null);
  const glide = React.useRef<Glide | null>(null);
  const isBusy = React.useRef(busy);
  isBusy.current = busy;
  const [away, setAway] = React.useState(false);
  const [from, setFrom] = React.useState(() => Math.max(0, count - AT_FIRST));
  const known = React.useRef(count);
  // Opened just now, or gone on with elsewhere: again only the latest ones at first.
  if (Math.abs(count - known.current) > 1) setFrom(Math.max(0, count - AT_FIRST));
  known.current = count;

  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || empty) return;
    const g = (glide.current = new Glide(el, {
      marks: () => (newest.current && end.current ? { question: newest.current, end: end.current, rest: newest.current.querySelector("[data-rest]") } : null),
      busy: () => isBusy.current,
      onAway: setAway,
      onRide: () => room.current(),
    }));
    g.jump();
    const watch = new ResizeObserver(() => {
      room.current();
      g.kick();
    });
    watch.observe(el);
    watch.observe(feed.current!);
    return () => {
      watch.disconnect();
      g.destroy();
      glide.current = null;
      setAway(false);
    };
  }, [empty]);

  // The newest question can go all the way to the top: its exchange is as high as the feed.
  const roomy = React.useRef<HTMLElement | null>(null);
  const room = React.useRef(() => {});
  React.useLayoutEffect(() => {
    room.current = () => {
      const now = view.fresh ? newest.current : null;
      if (roomy.current && roomy.current !== now) roomy.current.style.minHeight = "";
      roomy.current = now;
      if (now && box.current) now.style.minHeight = `${Math.max(0, heightOf(box.current) - parseFloat(getComputedStyle(box.current).paddingTop) - 54)}px`;
    };
    room.current();
  }, [count, view.fresh]);

  // A new question rises from the box it was written in, and the feed glides along until it is at the top. What was
  // saved and just came in stands at its end at once.
  const seen = React.useRef(count);
  React.useLayoutEffect(() => {
    const more = count - seen.current;
    seen.current = count;
    if (more === 1 && view.fresh) {
      const [item, below] = [newest.current, dock.current];
      if (item?.firstElementChild && below) comeFrom(item.firstElementChild, Math.max(14, below.getBoundingClientRect().top - 56 - item.getBoundingClientRect().top), true);
      glide.current?.follow();
    }
    else if (more) glide.current?.jump();
  }, [count, view.fresh]);

  // The older ones come in above, while nothing moves.
  const before = React.useRef<{ el: HTMLElement; top: number } | null>(null);
  React.useEffect(() => {
    if (!from || busy) return;
    const t = setTimeout(() => {
      const el = newest.current;
      before.current = el && { el, top: el.offsetTop };
      setFrom(Math.max(0, from - THEN));
    }, 250);
    return () => clearTimeout(t);
  }, [from, busy]);
  React.useLayoutEffect(() => {
    // By how far the newest one moved, not by how much there is: a line of its answer may have come in at the same time.
    if (before.current?.el.isConnected) glide.current?.shift(before.current.el.offsetTop - before.current.top);
    before.current = null;
  }, [from]);

  const canPlay = !!React.useContext(MusicOpen) && !app.desk;
  const servers = useServerPick(view.addon ?? undefined, (choice) => chat.choose(choice));
  const kept = status?.research !== false;
  const unset = status?.configured === false;
  // One list with the one on its way at the end: when the server has taken it, the same place on the page goes on.
  const items = list.slice(from).map(({ turn, mine }, i) => {
    const n = from + i;
    const last = n === count - 1;
    return (
      <article key={n} ref={last ? newest : undefined} className="app-turn">
        <div>
          <Exchange
            chat={chat} at={n} view={view} turn={turn} run={mine ? run : null} steps={chat.steps.get(n) ?? null} handed={chat.handed.get(n) ?? NOBODY} files={chat.went.get(n) ?? NONE} last={last}
            onAsk={onAsk} onLookUp={canWeb && last ? () => void chat.ask(run?.asked.text ?? turn?.ask ?? "", status, { research: false, web: true, refs: [] }) : null} onMake={() => setMaking(true)} onCheck={setChecking} end={last ? end : null}
          />
        </div>
      </article>
    );
  });
  if (sending) {
    items.push(
      <article key={list.length} ref={newest} className="app-turn">
        <div>
          <Question text={sending.text} added={[]} files={chat.went.get(list.length) ?? NONE} />
          <div ref={end} className="app-ai">
            {sending.problem ? (
              <>
                <p role="alert" className="app-note" data-bad>
                  {sending.problem}
                </p>
                <div className="app-more">
                  <button type="button" className="app-chip" onClick={() => send(sending.text, chat.went.get(list.length) ?? [])}>
                    Send again
                  </button>
                  <button type="button" className="app-chip" onClick={() => fill.current?.(chat.takeBack())}>
                    Change it
                  </button>
                </div>
              </>
            ) : (
              <p className="app-work">
                <span className="app-dot" data-busy /> <span role="status">{app.online ? "Sending" : "Waiting for a connection"}</span>
              </p>
            )}
          </div>
        </div>
      </article>,
    );
  }
  const ready = empty && view.load === "ready";
  const greeted = React.useRef(ready);
  if (ready) greeted.current = true;
  const hello = (
    <div className="app-empty">
      <span className="app-mark">
        <WorkspaceLogo name={app.branding.workspaceName} logoUrl={app.branding.logoUrl} logoDarkUrl={app.branding.logoDarkUrl} size={54} showName={false} />
      </span>
      {/* The hour is the phone's own, which the server does not know. */}
      <h2 suppressHydrationWarning>{view.addon ? "What about your servers?" : greeting(app.user.name)}</h2>
      {unset ? (
        <p>The assistant is not set up yet. An admin can connect one in the web version, in Settings › AI.</p>
      ) : (
        !kept && <p>Chats are not kept in this workspace: this one is gone a day after its last answer.</p>
      )}
    </div>
  );
  return (
    <CodeContext value={code}>
      <header className="app-bar">
        {app.desk ? (
          <button type="button" className="app-ic" aria-label="Back to Sys:Admin" onClick={() => app.openServers()}>
            <ChevronLeft size={26} strokeWidth={1.75} />
          </button>
        ) : (
          <button type="button" className="app-ic" aria-label="Open the menu" onClick={app.openMenu}>
            <MenuIcon />
          </button>
        )}
        {view.id && view.load !== "gone" ? (
          <button type="button" className="app-bar-title" aria-label={`${view.title || "Chat"}: options`} onClick={() => setSheet("about")}>
            <span>
              {view.title}
              {view.addon && <About choice={view.addon} />}
            </span>
            <ChevronDown size={16} strokeWidth={2} className="shrink-0 text-muted" />
          </button>
        ) : (
          <h1 className="app-bar-title">
            <span>
              {view.title}
              {view.addon && <About choice={view.addon} />}
            </span>
          </h1>
        )}
        <button type="button" className="app-ic" aria-label="New chat" disabled={empty && !view.id} onClick={app.newChat}>
          <SquarePen size={22} strokeWidth={1.75} />
        </button>
      </header>
      {!app.online && <p role="status" className="app-offline">No connection. What is being worked on goes on without {app.desk ? "this page" : "your phone"}.</p>}
      <div className="app-feedbox">
        {empty ? (
          <div className="app-scroll">
            {view.load === "loading" ? (
              <Loading />
            ) : view.load === "gone" ? (
              <div className="app-empty">
                <h2>This chat is gone</h2>
                <p>It was deleted, here or on another device.</p>
                <button type="button" className="app-btn" data-go onClick={app.newChat}>
                  New chat
                </button>
              </div>
            ) : view.load === "failed" ? (
              <div className="app-empty">
                <h2>The chat could not be opened</h2>
                <p>Your GleamSuite did not answer. Check the connection, and that you can reach it from here.</p>
                <button type="button" className="app-btn" data-go onClick={() => void chat.load()}>
                  Try again
                </button>
              </div>
            ) : (
              hello
            )}
          </div>
        ) : (
          <div ref={box} className="app-scroll app-feed-scroll" tabIndex={-1}>
            <div ref={feed} className="app-feed app-column">
              {items}
            </div>
          </div>
        )}
        {greeted.current && count === 1 && view.fresh && (
          <div className="app-bye" aria-hidden>
            {hello}
          </div>
        )}
      </div>
      <footer ref={dock} className="app-dock">
        <button type="button" className="app-down" data-on={away || undefined} aria-label="Go to the end" inert={!away} onClick={() => glide.current?.follow()}>
          <ArrowDown size={21} strokeWidth={2} />
        </button>
        {empty && view.load === "ready" && !unset && (
          <div className="app-chips">
            {!view.addon && status?.runCode && status.research && (
              <button type="button" className="app-chip" onClick={() => setBeginning(true)}>
                <Sparkles size={17} className="shrink-0 text-accent" /> Games, pages and tools
              </button>
            )}
            {(view.addon ? SERVER_STARTS : STARTS).map((s) => (
              <button key={s} type="button" className="app-chip" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {view.queue.length > 0 && (
          <ul className="app-queue" aria-label="Messages that wait their turn">
            {view.queue.map((q) => (
              <li key={q.id}>
                <span>{q.text}</span>
                {!q.now && (
                  <button type="button" onClick={() => chat.now(q.id)}>
                    Now
                  </button>
                )}
                <button type="button" onClick={() => fill.current?.(chat.unqueue(q.id))}>
                  Change
                </button>
              </li>
            ))}
          </ul>
        )}
        {busy && run && !app.desk && <BellOffer key={run.id} />}
        {canPlay && <MiniBar />}
        <Composer
          placeholder={run?.question && !busy ? "Your answer" : busy ? "Add something" : view.research ? "Ask a follow-up" : view.addon ? "Ask about servers" : "Ask anything"}
          draft={{ get: () => chat.draft, set: (t) => (chat.draft = t) }}
          busy={busy}
          disabled={unset || view.load === "gone" || view.load === "trashed"}
          onSend={send}
          onStop={() => void chat.stop()}
          onPlus={status?.refsAllowed === false ? undefined : () => setSheet("plus")}
          options={{
            web: canWeb && !view.research && !study ? { on: web, set: (on) => (keepWeb(on), setWeb(on)) } : null,
            more: view.addon ? <SavedResearch /> : canWeb && !view.research && <OptionSwitch on={study} set={setStudy} icon={<BookOpen size={22} strokeWidth={1.75} />} label="Research" about="Reads more, kept as a topic" />,
          }}
          attach={attach}
          adding={sheet === "plus"}
          fill={fill}
          count={{ ...countOf(run, status?.contextTokens), ...(sending ? { rate: null, compacted: null } : {}), texts: () => [...view.turns.flatMap((t) => [t.ask, t.said]), run?.asked.text] }}
          about={servers.chip}
          talk={{ files: [...(run?.refs ?? []), ...[...chat.went.values()].flat().map((f) => f.id)], hid: chat.hid }}
          tags={study && !view.research ? [{ label: "Research", off: () => setStudy(false) }] : []}
        />
        {view.load === "trashed" && (
          <p className="app-line">
            This chat is in the trash.
            <button type="button" className="min-h-11 font-semibold text-accent" onClick={() => void trashResearch(view.id!, false).then(() => chat.about({ load: "ready" }), (err) => toast(errorMessage(err), "error"))}>
              Restore it
            </button>
          </p>
        )}
      </footer>
      {servers.sheet}
      {code?.open && <CodeLayer code={code} live={run?.output ?? ""} folderId={chat.folderId} />}
      {sheet === "plus" && (
        <PlusSheet attach={attach} onClose={() => setSheet(null)} />
      )}
      {sheet === "about" && view.id && <ChatOptions chat={chat} onClose={() => setSheet(null)} onGone={app.newChat} />}
      {beginning && (
        <Sheet label="Games, pages and tools" onClose={() => setBeginning(false)}>
          <h2>Games, pages and tools</h2>
          <p className="app-hint" style={{ margin: "0 0 14px" }}>
            Pick one, and it runs. Then say what you want changed. Or just ask for what you have in mind.
          </p>
          <Starts
            chat
            onOpen={(made) => {
              setBeginning(false);
              app.openChat(made.id);
            }}
          />
        </Sheet>
      )}
      {making && view.id && <MakeDialog research={{ id: view.id, title: view.title }} kind="doc" onClose={() => setMaking(false)} />}
      {checking !== null && (
        <FactCheckDialog
          answer={checking} sources={run?.evidence ?? []} refIds={run?.refs ?? []} load={view.id ? async () => researchSources(await fetchResearch(view.id!)) : undefined} verdicts={chat.verdicts}
          save={view.id ? { title: view.title, run: (name, markdown) => saveChecked(view.id!, name, markdown) } : undefined}
          onVerdict={(s, v) => chat.judge(s, v)} onAsk={(text) => (setChecking(null), send(text, []))} onClose={() => setChecking(null)}
        />
      )}
    </CodeContext>
  );
}
const NONE: Attached[] = [];
const NOBODY: FileRun[] = [];
