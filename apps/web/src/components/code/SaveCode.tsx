"use client";
import * as React from "react";
import { CODE_CHARS, type CodeKit, type CodeVersion } from "@gleamsuite/core";
import { Button, Dialog, Input, useToast } from "@gleamsuite/ui";
import { uploadFile } from "@/components/drive/upload";
import { ShareDialog } from "@/components/editor/ShareDialog";
import { errorMessage } from "@/lib/api";

const cleanName = (name: string) => name.replace(/[\\/:*?"<>|\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

/** The program as one file with everything in it, which opens in any browser. Python is kept as it is written. */
export async function fileOf(v: Pick<CodeVersion, "lang" | "text" | "name">, name: string): Promise<File> {
  if (v.lang === "py") return new File([v.text], `${name}.py`, { type: "text/x-python" });
  const { kitsOf, oneFile } = await import("@gleamsuite/core/code-run");
  const kits = kitsOf({ lang: v.lang, text: v.text, name });
  const texts = new Map(
    await Promise.all(
      kits.map(async (id): Promise<[CodeKit, string]> => {
        const res = await fetch(`/kit/${id}.js`);
        if (!res.ok) throw new Error("A part of the program could not be read. Check your connection and try again.");
        return [id, await res.text()];
      }),
    ),
  );
  const built = oneFile({ lang: v.lang, text: v.text, name, inline: (id) => texts.get(id) ?? "" });
  if (!built.doc) throw new Error(`It cannot be saved as a page yet: ${built.problem!.text}`);
  return new File([built.doc], `${name}.html`, { type: "text/html" });
}

export function SaveCode({ version, share, folderId, onClose }: { version: CodeVersion; /** It is to be shared: saved first, then its sharing opens. */ share: boolean; folderId: string | null; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = React.useState(cleanName(version.name) || "Program");
  const [busy, setBusy] = React.useState<"drive" | "file" | null>(null);
  const [saved, setSaved] = React.useState<{ id: string; name: string } | null>(null);
  const stop = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => stop.current?.abort(), []);
  const act = async (how: "drive" | "file") => {
    const clean = cleanName(name);
    if (busy || !clean || version.text.length > CODE_CHARS) return;
    setBusy(how);
    try {
      const file = await fileOf(version, clean);
      if (how === "file") {
        const url = URL.createObjectURL(file);
        Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return onClose();
      }
      stop.current = new AbortController();
      const made = await uploadFile(file, folderId, () => {}, stop.current.signal);
      window.dispatchEvent(new Event("gs:drive-changed"));
      if (share) return setSaved(made.file);
      toast(made.newVersion ? `Saved as a new version of ${made.file.name}` : `${made.file.name} is in your Drive`);
      onClose();
    } catch (err) {
      if (!stop.current?.signal.aborted) toast(errorMessage(err), "error");
      setBusy(null);
    }
  };
  if (saved) return <ShareDialog fileId={saved.id} fileName={saved.name} onClose={onClose} />;
  const page = version.lang !== "py";
  return (
    <Dialog open onClose={onClose} title={share ? "Share" : "Save"} width="max-w-md">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void act("drive");
        }}
      >
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Name</span>
          <span className="flex items-center gap-2">
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            <span className="text-muted">{page ? ".html" : ".py"}</span>
          </span>
        </label>
        <p className="text-sm text-muted">
          {page ? "One file with everything in it. It opens in GleamSuite and in any browser, and has no way to the internet there either." : "The program as text. It opens and runs in GleamSuite, and wherever Python is installed."}
          {share && " It is saved in your Drive first, then you choose who gets the link, with a password or an end date if you like."}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" disabled={!!busy} onClick={() => void act("file")}>
            {busy === "file" ? "Making the file…" : "Download"}
          </Button>
          <Button type="submit" variant="primary" disabled={!!busy || !cleanName(name)}>
            {busy === "drive" ? "Saving…" : share ? "Save and share" : "Save to Drive"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
