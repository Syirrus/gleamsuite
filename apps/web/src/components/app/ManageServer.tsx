"use client";
import * as React from "react";
import { KeyRound, Pencil, Trash2 } from "lucide-react";
import type { AddonServer } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { removeServer, renameServer } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { Line } from "./AddServer";
import { Sheet } from "./Sheet";

/** Its name, its key, and how to be rid of it. `removing` goes straight to the question whether to. */
export function ManageServer({ server, removing, onRemoved, onClose }: { server: AddonServer; removing?: boolean; onRemoved?: () => void; onClose: () => void }) {
  const toast = useToast();
  const [doing, setDoing] = React.useState<"name" | "key" | "remove" | null>(removing ? "remove" : null);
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
            <p className="px-1.5">Sys:Admin forgets it: its key, its address and the list of what ran there, with the output. Your chats stay, and nothing changes on the server.</p>
            <p className="px-1.5">
              {server.way === "own" ? "Your key still opens the server." : "The public half stays on the server, where it opens nothing any more. To take it out, delete the line that ends in “sys-admin” from ~/.ssh/authorized_keys."}
            </p>
            <div className="app-two" style={{ padding: 0 }}>
              <button type="button" className="app-btn" onClick={close}>
                Keep it
              </button>
              <button type="button" className="app-btn" data-bad disabled={busy} onClick={() => void attempt(() => removeServer(server.id), () => (close(), onRemoved?.()))}>
                Remove
              </button>
            </div>
          </div>
        ) : (
          <>
            <h2>{server.name}</h2>
            {server.ready && (
              <>
                <button type="button" className="app-row" onClick={() => setDoing("name")}>
                  <Pencil size={22} strokeWidth={1.75} className="shrink-0" /> <span>Rename</span>
                </button>
                <button type="button" className="app-row" onClick={() => setDoing("key")}>
                  <KeyRound size={22} strokeWidth={1.75} className="shrink-0" /> <span>Key and fingerprint</span>
                </button>
              </>
            )}
            <button type="button" className="app-row text-danger" onClick={() => setDoing("remove")}>
              <Trash2 size={22} strokeWidth={1.75} className="shrink-0" /> <span>Remove</span>
            </button>
          </>
        )
      }
    </Sheet>
  );
}
