"use client";
import * as React from "react";
import { Disc3, ListEnd, ListPlus, ListStart, MicVocal, Trash2 } from "lucide-react";
import { music } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { addTo, newPlaylist, usePlaylists } from "@/lib/music/library";
import { add } from "@/lib/music/player";
import { Sheet } from "@/components/app/Sheet";
import { Cover, Mosaic, useOpen } from "./bits";
import { closeNow } from "./open";

export interface Chosen {
  song: music.Song;
  /** It stands in a playlist. */
  onTakeOut?: () => void;
}

export function Option({ icon: Icon, children, onClick, bad }: { icon: typeof Disc3; children: React.ReactNode; onClick: () => void; bad?: boolean }) {
  return (
    <button type="button" className="app-row" style={{ minHeight: 56, ...(bad ? { color: "var(--danger)" } : {}) }} onClick={onClick}>
      <Icon size={22} strokeWidth={1.75} className={`shrink-0 ${bad ? "" : "text-muted"}`} />
      <span>{children}</span>
    </button>
  );
}

/** What can be done with songs: with one of them, or with all of an album. */
export function SongSheet({ chosen: { song, onTakeOut }, onClose }: { chosen: Chosen; onClose: () => void }) {
  const open = useOpen();
  const [putting, setPutting] = React.useState(false);
  return (
    <Sheet mid label={song.title} onClose={onClose}>
      {(close) => {
        const go = (path: string) => {
          close();
          closeNow();
          open(path);
        };
        return putting ? (
          <PutInto songs={[song.id]} close={close} />
        ) : (
          <>
            <div className="mu-r mu-about">
              <Cover id={song.cover} tint={song.tint} size="s" />
              <span className="mu-t">
                <b>{song.title}</b>
                <small>{song.artist}</small>
              </span>
            </div>
            <Option icon={ListStart} onClick={() => (add([song], "next"), close())}>
              Play next
            </Option>
            <Option icon={ListEnd} onClick={() => (add([song], "last"), close())}>
              Add to the queue
            </Option>
            <Option icon={ListPlus} onClick={() => setPutting(true)}>
              Add to a playlist
            </Option>
            {onTakeOut && (
              <Option icon={Trash2} onClick={() => (onTakeOut(), close())}>
                Take out of this playlist
              </Option>
            )}
            <Option icon={Disc3} onClick={() => go(`album/${song.albumId}`)}>
              Go to the album
            </Option>
            <Option icon={MicVocal} onClick={() => go(`artist/${song.artistId}`)}>
              Go to the artist
            </Option>
          </>
        );
      }}
    </Sheet>
  );
}

/** The playlists, to put songs into one of them or into a new one. */
export function PutInto({ songs, close }: { songs: string[]; close: () => void }) {
  const toast = useToast();
  const { lists } = usePlaylists();
  const [busy, setBusy] = React.useState(false);
  const run = async (what: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    try {
      toast(await what());
      close();
    } catch (err) {
      toast(errorMessage(err), "error");
      setBusy(false);
    }
  };
  return (
    <>
      <h2>Add to a playlist</h2>
      <NameField label="Name of a new playlist" action="Create" busy={busy} onName={(name) => void run(async () => (await newPlaylist(name, songs), `Added to “${name}”`))} />
      {lists?.map((l) => (
        <button
          key={l.id}
          type="button"
          className="app-row"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const n = await addTo(l.id, songs);
              return n ? `Added to “${l.name}”` : "Already in there";
            })
          }
        >
          <Mosaic covers={l.covers} tint={l.tint} size="s" />
          <span>
            <b>{l.name}</b>
            <small>{music.many(l.songs, "song")}</small>
          </span>
        </button>
      ))}
    </>
  );
}

export function NameField({ label, action, start = "", busy, onName }: { label: string; action: string; start?: string; busy: boolean; onName: (name: string) => void }) {
  const [name, setName] = React.useState(start);
  return (
    <form
      className="mu-name"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onName(name.trim());
      }}
    >
      <input className="app-field" value={name} onChange={(e) => setName(e.target.value)} placeholder={label} aria-label={label} maxLength={100} autoComplete="off" enterKeyHint="done" />
      <button type="submit" className="app-btn" data-go disabled={busy || !name.trim()}>
        {action}
      </button>
    </form>
  );
}
