"use client";
import * as React from "react";
import { ChevronRight, CircleAlert, Ellipsis, KeyRound, Pencil, Trash2 } from "lucide-react";
import { SYS_ADMIN, shortWhen, type AddonLogEntry, type AddonServer } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { placeName, ranOn, refreshServer, removeServer, renameServer, useServers, wayTo } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { RESEARCH_CHANGED } from "@/lib/research";
import { About, Line } from "./AddServer";
import type { Chat } from "./chat";
import { Composer } from "./Composer";
import { useApp, useWebSwitch } from "./context";
import { SavedResearch } from "./Documentation";
import { useKept } from "./kept";
import { Commands } from "./Looks";
import { ShutOut, Undos } from "./Undo";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { useAlong } from "./PlusSheet";
import { Watch } from "./Watch";
import { Sheet } from "./Sheet";

const ASKS = ["How is it doing?", "Errors in the logs?", "What fills the disk?", "Updates due?"];
const drafts = new Map<string, string>();
const going = new Map<string, Pick<Chat, "attached">>();
const goingWith = (id: string) => going.get(id) ?? going.set(id, { attached: [] }).get(id)!;

function Entry({ e }: { e: AddonLogEntry }) {
  const app = useApp();
  const [open, setOpen] = React.useState(false);
  return (
    <div className="app-entry">
      <button type="button" className="app-row" style={{ minHeight: 56 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        {!e.ok && <CircleAlert size={18} strokeWidth={1.75} className="shrink-0 text-danger" aria-label="Did not work" />}
        <span>
          <b>{[...new Set(e.looks.map((l) => l.title))].join(", ") || "Could not connect"}</b>
        </span>
        <small className="!mt-0 shrink-0">{shortWhen(e.at)}</small>
        <ChevronRight size={17} strokeWidth={1.75} className="app-turnable text-muted" />
      </button>
      {open && (
        <div className="px-4 pb-4">
          <Commands looks={e.looks} />
          <ShutOut looks={e.looks} />
          <Undos looks={e.looks} />
          {e.chat && (
            <button type="button" className="app-link" onClick={() => app.openChat(e.chat!.id)}>
              Asked in “{e.chat.title}”
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Its name, and how to be rid of it. */
function Manage({ server, onClose }: { server: AddonServer; onClose: () => void }) {
  const app = useApp();
  const toast = useToast();
  const [doing, setDoing] = React.useState<"name" | "key" | "remove" | null>(null);
  const [name, setName] = React.useState(server.name);
  const [busy, setBusy] = React.useState(false);
  const attempt = async (what: () => Promise<unknown>, then: () => void) => {
    setBusy(true);
    try {
      await what();
      then();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet label={server.name} onClose={onClose}>
      {(close) =>
        doing === "name" ? (
          <form className="app-form" onSubmit={(e) => (e.preventDefault(), void attempt(() => renameServer(server.id, name), close))}>
            <h2>Rename</h2>
            <input className="app-field" value={name} maxLength={60} aria-label="Name" autoFocus autoCapitalize="off" spellCheck={false} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} enterKeyHint="done" />
            <button type="submit" className="app-btn" data-go data-wide disabled={busy || !name.trim()}>
              Save
            </button>
          </form>
        ) : doing === "key" ? (
          <div className="app-form">
            <h2>The key of {server.name}</h2>
            <p className="px-1.5">Sys:Admin signs in with this key. The secret half is encrypted, and the AI never sees it. This is the public half:</p>
            <Line text={server.publicKey} label="Copy the key" />
            <p className="px-1.5">The server is known by this fingerprint. If it ever shows another one, Sys:Admin stops and says so.</p>
            <div className="app-code" data-wrap>
              <code>{server.fingerprint}</code>
            </div>
          </div>
        ) : doing === "remove" ? (
          <div className="app-form">
            <h2>Remove {server.name}?</h2>
            <p className="px-1.5">Sys:Admin forgets it: its key, its address and the list of what ran there. Your chats stay, and nothing changes on the server.</p>
            <p className="px-1.5">
              {server.way === "own" ? "Your key still opens the server." : "The public half stays on the server, where it opens nothing any more. To take it out, delete the line that ends in “sys-admin” from ~/.ssh/authorized_keys."}
            </p>
            <div className="app-two" style={{ padding: 0 }}>
              <button type="button" className="app-btn" onClick={close}>
                Keep it
              </button>
              <button type="button" className="app-btn" data-bad disabled={busy} onClick={() => void attempt(() => removeServer(server.id), () => (close(), app.back()))}>
                Remove
              </button>
            </div>
          </div>
        ) : (
          <>
            <h2>{server.name}</h2>
            <button type="button" className="app-row" onClick={() => setDoing("name")}>
              <Pencil size={22} strokeWidth={1.75} className="shrink-0" /> <span>Rename</span>
            </button>
            <button type="button" className="app-row" onClick={() => setDoing("key")}>
              <KeyRound size={22} strokeWidth={1.75} className="shrink-0" /> <span>Key and fingerprint</span>
            </button>
            <button type="button" className="app-row text-danger" onClick={() => setDoing("remove")}>
              <Trash2 size={22} strokeWidth={1.75} className="shrink-0" /> <span>Remove</span>
            </button>
          </>
        )
      }
    </Sheet>
  );
}

/** One server: what it is, questions about it, and everything that ran on it. */
export function ServerScreen({ id }: { id: string }) {
  const app = useApp();
  const { servers, error, load } = useServers();
  const server = servers?.find((s) => s.id === id);
  const ran = useKept(`servers:ran:${id}`, () => ranOn(id));
  const [managing, setManaging] = React.useState(false);
  const [trouble, setTrouble] = React.useState<string | null>(null);
  const web = useWebSwitch(app.status);
  const along = useAlong(goingWith(id));
  const ready = !!server?.ready;
  const { reload } = ran;
  React.useEffect(() => {
    window.addEventListener(RESEARCH_CHANGED, reload);
    return () => window.removeEventListener(RESEARCH_CHANGED, reload);
  }, [reload]);
  // A notification brought them back here: what it told of has to show.
  React.useEffect(() => {
    const back = () => void (document.visibilityState === "visible" && load());
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [load]);
  // Disk and memory as they are now, and whether it can be reached at all.
  React.useEffect(() => {
    if (!ready) return;
    let live = true;
    refreshServer(id).then(() => live && setTrouble(null), (err) => live && setTrouble(errorMessage(err)));
    return () => {
      live = false;
    };
  }, [id, ready]);
  const send = (text: string) => app.begin(text, { addon: { id: SYS_ADMIN, on: id }, web: !!web?.on, refs: along.take() });
  if (!server?.ready) {
    return (
      <>
        <ScreenBar title={server?.name ?? ""} />
        <div className="app-scroll">
          {!servers ? (
            error ? <Failed what="This server" again={() => void load()} /> : <ListGhost />
          ) : (
            <div className="app-empty">
              <h2>This server is not on your list</h2>
              <button type="button" className="app-btn" data-go onClick={app.back}>
                Back
              </button>
            </div>
          )}
        </div>
      </>
    );
  }
  return (
    <>
      <ScreenBar big={server.name}>
        <button type="button" className="app-ic" aria-label={`${server.name}: options`} onClick={() => setManaging(true)}>
          <Ellipsis size={22} strokeWidth={1.75} />
        </button>
      </ScreenBar>
      <div className="app-scroll pb-6">
        <div className="app-column">
          <h1 className="app-big" style={{ paddingBottom: 6 }}>
            {server.name}
          </h1>
          <p className="app-hint px-[22px] pb-5 [overflow-wrap:anywhere]" style={{ fontSize: "0.9375rem" }}>
            {placeName(server)}, {wayTo(server.host)}
          </p>
          {trouble && (
            <p role="alert" className="app-note mx-4 mb-4" data-bad>
              <CircleAlert size={19} strokeWidth={1.75} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{trouble}</span>
            </p>
          )}
          <div className="app-group p-[18px]">
            <About server={server} />
          </div>
          {!server.about?.admin && <p className="app-hint px-[22px] pb-2">{server.user} has no admin rights there, so some logs cannot be read.</p>}
          <Watch server={server} onAsk={app.status?.configured ? send : undefined} />
          <h2 className="app-sec">What ran here</h2>
          {!ran.data ? (
            ran.error ? <Failed what="The list" again={ran.reload} /> : <ListGhost />
          ) : ran.data.length ? (
            <div className="app-group">
              {ran.data.map((e) => (
                <Entry key={e.id} e={e} />
              ))}
            </div>
          ) : (
            <p className="app-hint px-[22px]">Nothing yet. Every command that Sys:Admin runs is listed here for 90 days, but not the checks.</p>
          )}
        </div>
      </div>
      <footer className="app-dock">
        {app.status?.configured !== false && (
          <div className="app-chips">
            {ASKS.map((s) => (
              <button key={s} type="button" className="app-chip" disabled={!app.status} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <Composer placeholder={`Ask about ${server.name}`} draft={{ get: () => drafts.get(id) ?? "", set: (t) => void drafts.set(id, t) }} disabled={!app.status?.configured} onSend={send} options={{ web, more: <SavedResearch /> }} {...along.box} />
      </footer>
      {along.sheet}
      {managing && <Manage server={server} onClose={() => setManaging(false)} />}
    </>
  );
}
