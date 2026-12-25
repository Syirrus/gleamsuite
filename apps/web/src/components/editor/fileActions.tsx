"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, FolderInput, Info, Trash2 } from "lucide-react";
import { fileHref, type FileKind } from "@gleamsuite/core";
import { Button, Dialog, Field, Input, Spinner, useToast, type MenuItem } from "@gleamsuite/ui";
import { useHome } from "@/lib/inApp";
import { api, errorMessage } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { MoveDialog } from "@/components/drive/MoveDialog";

interface Details {
  name: string;
  kind: FileKind;
  location: string;
  rows: { label: string; value: string }[];
  notes: string[];
}

/** What Drive knows about a file and what the file itself records, as a list. Used by the Details dialog and panel. */
/** A file's details, as the Details dialog and Drive's details panel show them; fetched again when `refresh` changes. */
export function FileDetailsList({ fileId, refresh }: { fileId: string; refresh?: unknown }) {
  const [details, setDetails] = React.useState<Details | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    setDetails(null);
    setError(null);
    api<Details>(`/files/${fileId}/details`)
      .then((d) => live && setDetails(d))
      .catch((err) => live && setError(errorMessage(err)));
    return () => {
      live = false;
    };
  }, [fileId, refresh]);
  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!details) return <Spinner />;
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">Location</dt>
        <dd className="min-w-0 break-words">{details.location}</dd>
        {details.rows.map((r) => (
          <React.Fragment key={r.label}>
            <dt className="text-muted">{r.label}</dt>
            <dd className="min-w-0 break-words">{r.value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {details.notes.map((n) => (
        <p key={n} className="text-xs text-muted">
          {n}
        </p>
      ))}
    </div>
  );
}

/**
 * The file items every editor's File menu shares, as in Drive: make a copy, move, move to the trash and details.
 * Moving and trashing are for the owner, as the server requires.
 */
export function useFileActions(collab: Collab | null): { items: MenuItem[]; dialogs: React.ReactNode } {
  const router = useRouter();
  const home = useHome();
  const toast = useToast();
  const [open, setOpen] = React.useState<"copy" | "move" | "trash" | "details" | null>(null);
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  if (!collab) return { items: [], dialogs: null };
  const { file, fileId } = collab;
  const owner = collab.role === "owner";
  const word = file.kind === "doc" ? "document" : file.kind === "sheet" ? "spreadsheet" : "presentation";

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const copy = () =>
    run(async () => {
      const { file: made } = await api<{ file: { id: string; kind: FileKind } }>(`/files/${fileId}/copy`, { method: "POST" });
      const wanted = name.trim();
      if (wanted && wanted !== `Copy of ${file.name}`) await api(`/files/${made.id}`, { method: "PATCH", body: { name: wanted } });
      setOpen(null);
      router.push(fileHref(made));
    });

  const trash = () =>
    run(async () => {
      await api(`/files/${fileId}`, { method: "PATCH", body: { trashed: true } });
      setOpen(null);
      toast(`"${file.name}" is in the trash`);
      router.push(home.href);
    });

  const items: MenuItem[] = [
    {
      label: "Make a copy",
      icon: <Copy size={14} />,
      separator: true,
      onSelect: () => {
        setName(`Copy of ${file.name}`);
        setOpen("copy");
      },
    },
    ...(owner
      ? [
          { label: "Move", icon: <FolderInput size={14} />, onSelect: () => setOpen("move") },
          { label: "Move to trash", icon: <Trash2 size={14} />, danger: true, onSelect: () => setOpen("trash") },
        ]
      : []),
    { label: "Details", icon: <Info size={14} />, onSelect: () => setOpen("details") },
  ];

  const dialogs = (
    <>
      <Dialog
        open={open === "copy"}
        onClose={() => setOpen(null)}
        title={`Copy this ${word}`}
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => setOpen(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy || !name.trim()} onClick={() => void copy()}>
              {busy ? "Copying…" : "Make a copy"}
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void copy();
          }}
          className="space-y-3"
        >
          <Field label="Name">
            <Input autoFocus value={name} maxLength={255} onChange={(e) => setName(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">
            {owner ? "The copy is kept in the same folder and opens here." : "The copy goes to the top of your Drive and opens here."} Comments are not copied.
          </p>
        </form>
      </Dialog>
      {open === "move" && (
        <MoveDialog
          ids={[fileId]}
          onClose={() => setOpen(null)}
          onMove={(target) =>
            void run(async () => {
              await api(`/files/${fileId}`, { method: "PATCH", body: { parentId: target } });
              setOpen(null);
              toast("Moved");
            })
          }
        />
      )}
      <Dialog
        open={open === "trash"}
        onClose={() => setOpen(null)}
        title={`Move this ${word} to the trash?`}
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => setOpen(null)}>Cancel</Button>
            <Button variant="danger" disabled={busy} onClick={() => void trash()}>
              Move to trash
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          &ldquo;{file.name}&rdquo; can be restored from the trash in Drive. People it is shared with lose access until then.
        </p>
      </Dialog>
      <Dialog open={open === "details"} onClose={() => setOpen(null)} title="Details" width="max-w-md">
        {open === "details" && <FileDetailsList fileId={fileId} />}
      </Dialog>
    </>
  );
  return { items, dialogs };
}
