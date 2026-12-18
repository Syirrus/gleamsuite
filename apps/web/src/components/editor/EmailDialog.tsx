"use client";
import * as React from "react";
import { Button, Dialog, Field, Input, Textarea, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

export type EmailAttachment = () => Promise<{ blob: Blob; filename: string } | null>;

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("The copy could not be prepared"));
    reader.readAsDataURL(blob);
  });

/** Sends a link to the file, and optionally a copy of it, to the addresses typed in. */
export function EmailDialog({ fileId, fileName, attachment, attachmentLabel, onClose }: { fileId: string; fileName: string; attachment?: EmailAttachment; attachmentLabel?: string; onClose: () => void }) {
  const toast = useToast();
  const [to, setTo] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [attach, setAttach] = React.useState(!!attachment);
  const [busy, setBusy] = React.useState(false);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const list = to.split(/[\s,;]+/).map((a) => a.trim()).filter(Boolean);
    if (!list.length) return;
    setBusy(true);
    try {
      let file: { filename: string; base64: string } | undefined;
      if (attach && attachment) {
        const made = await attachment();
        if (made) {
          if (made.blob.size > 10 * 1024 * 1024) throw new Error("The copy is larger than 10 MB, which is too big to attach. Untick the attachment to send the link only.");
          file = { filename: made.filename, base64: await toBase64(made.blob) };
        }
      }
      await api(`/files/${fileId}/email`, { body: { to: list, message: message.trim() || undefined, attachment: file } });
      toast(`Sent to ${list.length === 1 ? list[0] : `${list.length} people`}`);
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={`Email "${fileName}"`} width="max-w-md">
      <form onSubmit={send} className="space-y-4">
        <Field label="To" hint="Up to 10 addresses, separated by commas.">
          <Input autoFocus required value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com" />
        </Field>
        <Field label="Message (optional)">
          <Textarea rows={4} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        {attachment && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
            Attach a copy{attachmentLabel ? ` (${attachmentLabel})` : ""}
          </label>
        )}
        <p className="text-xs text-muted">
          The message carries your name and a link to this file. The link opens only for people the file is shared with; sending this email does not
          share it.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !to.trim()}>
            {busy ? "Sending" : "Send"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
