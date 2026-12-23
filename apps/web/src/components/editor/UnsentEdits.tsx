"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Eye, Loader2, Wifi, WifiOff } from "lucide-react";
import { fileHref, type FileMeta, type User } from "@gleamsuite/core";
import { Button, Dialog, cn } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { useSaveStatus, type Collab } from "@/lib/collab";
import { dropCopies, listCopies, type UnsentCopy } from "@/lib/unsent";

/** On the title row: whether what was typed here is stored on the server. */
export function SaveStatusLabel({ collab, connected }: { collab: Collab; connected: boolean }) {
  const { save, kept } = useSaveStatus(collab);
  const box = "shrink-0 items-center gap-1 text-xs";
  if (collab.readOnly) {
    return (
      <span className={cn(box, "hidden text-muted sm:flex")}>
        <Eye size={13} /> {collab.canComment ? "Comment only" : "View only"}
      </span>
    );
  }
  if (!connected && !kept) {
    return (
      <span className={cn(box, "flex font-medium text-danger")} title="This browser could not keep a copy of your latest edits. They are sent when the connection is back, as long as this tab stays open.">
        <WifiOff size={13} /> Offline, keep this tab open
      </span>
    );
  }
  if (!connected) {
    return (
      <span className={cn(box, "flex text-muted")} title="No connection. You can keep working: your edits are kept in this browser and sent when the connection is back.">
        <WifiOff size={13} /> <span className="max-sm:sr-only">Offline</span>
      </span>
    );
  }
  // The same width for both words, so the menus beside it do not shift while typing.
  return save === "saved" ? (
    <span className={cn(box, "hidden min-w-16 text-muted sm:flex")} title="All your changes are saved">
      <Wifi size={13} /> Saved
    </span>
  ) : (
    <span className={cn(box, "hidden min-w-16 text-muted sm:flex")} title="Your latest changes are on their way to the server">
      <Loader2 size={13} className="animate-spin motion-reduce:animate-none" /> Saving
    </span>
  );
}

/**
 * Edits that can no longer be added to their file, because an older version was restored meanwhile or this person may
 * not edit it any more. They become a file of their own, or go, but only when the person says so.
 */
export function LostEditsDialog({ lost, denied }: { lost: UnsentCopy[]; denied: boolean }) {
  const path = usePathname();
  const [left, setLeft] = React.useState<UnsentCopy[]>([]);
  React.useEffect(() => setLeft(lost), [lost]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<FileMeta | null>(null);
  const [guest, setGuest] = React.useState(false);
  const copy = left[0];

  React.useEffect(() => {
    if (!lost.length) return;
    api<{ user: User }>("/auth/me").then(() => setGuest(false), () => setGuest(true));
  }, [lost]);

  const next = () => {
    setSaved(null);
    setError(null);
    setLeft((all) => all.slice(1));
  };

  if (saved) {
    return (
      <Dialog
        open
        onClose={next}
        title="Your edits are saved"
        footer={
          <>
            <Button onClick={next}>Stay here</Button>
            <Link href={fileHref(saved)} className="inline-flex h-9 items-center rounded-md bg-accent px-3.5 text-sm font-medium text-accent-fg hover:opacity-90">
              Open it
            </Link>
          </>
        }
      >
        <p className="text-sm">
          They are in a new file, <strong className="font-medium">{saved.name}</strong>.
        </p>
      </Dialog>
    );
  }
  if (!copy) return null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const name = `${copy.name.slice(0, 230)} (my unsent edits)`;
      const query = new URLSearchParams({ name, kind: copy.kind, from: copy.fileId });
      const { file } = await api<{ file: FileMeta }>(`/files/recovered?${query}`, { method: "POST", body: new Blob([copy.state as Uint8Array<ArrayBuffer>]) });
      await dropCopies([copy.key]);
      setSaved(file);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    if (!window.confirm("Discard these edits? They cannot be brought back.")) return;
    await dropCopies([copy.key]);
    next();
  };

  return (
    <Dialog
      open
      onClose={next}
      title="Some of your edits were not added"
      footer={
        <>
          <Button onClick={discard} disabled={busy}>
            Discard them
          </Button>
          {guest ? (
            <Link href={`/login?next=${encodeURIComponent(path)}`} className="inline-flex h-9 items-center rounded-md bg-accent px-3.5 text-sm font-medium text-accent-fg hover:opacity-90">
              Sign in to save them
            </Link>
          ) : (
            <Button variant="primary" onClick={save} disabled={busy}>
              Save as a separate file
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-left text-sm">
        <p>
          {denied ? (
            <>You can no longer edit <strong className="font-medium">{copy.name}</strong>, and your last edits had not reached the server.</>
          ) : (
            <>
              An earlier version of <strong className="font-medium">{copy.name}</strong> was restored before your last edits reached the server, so they do not fit the file any more.
            </>
          )}
        </p>
        <p className="text-muted">Your version, with those edits, is still in this browser from {new Date(copy.savedAt).toLocaleString()}. Close this to decide later.</p>
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}

/** In Drive: files with edits that are still waiting in this browser. Opening one sends them. */
export function UnsentNotice({ userId }: { userId: string }) {
  const [copies, setCopies] = React.useState<UnsentCopy[]>([]);
  React.useEffect(() => {
    let gone = false;
    const look = () => void listCopies(userId).then((all) => !gone && setCopies(all));
    look();
    // A file closed a moment ago may still be sending, or be closed in another tab.
    const soon = setTimeout(look, 6000);
    window.addEventListener("focus", look);
    return () => {
      gone = true;
      clearTimeout(soon);
      window.removeEventListener("focus", look);
    };
  }, [userId]);
  const files = copies.filter((c, i) => copies.findIndex((d) => d.fileId === c.fileId) === i);
  if (!files.length) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-surface-2 px-4 py-2 text-sm">
      <WifiOff size={15} className="shrink-0 text-muted" />
      <span>{files.length === 1 ? "A file has edits that were not sent yet. Open it to add them:" : "Some files have edits that were not sent yet. Open them to add those:"}</span>
      {files.slice(0, 5).map((c) => (
        <Link key={c.key} href={fileHref({ id: c.fileId, kind: c.kind })} className="max-w-60 truncate font-medium text-accent hover:underline">
          {c.name}
        </Link>
      ))}
      {files.length > 5 && <span className="text-muted">and {files.length - 5} more</span>}
    </div>
  );
}
