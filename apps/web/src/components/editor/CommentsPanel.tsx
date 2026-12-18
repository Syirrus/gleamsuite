"use client";
import * as React from "react";
import { Check, CornerDownRight, Trash2, X } from "lucide-react";
import type { Comment } from "@gleamsuite/core";
import { colorFor } from "@gleamsuite/core";
import { Avatar, Button, IconButton, useToast } from "@gleamsuite/ui";
import { MentionBox, type MentionPerson } from "./MentionBox";
import { api, errorMessage } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import type { CommentsConfig } from "./EditorChrome";

/** Threaded comments for a file. Editors anchor threads through `config.getAnchor`. */
export function CommentsPanel({ collab, config, onClose }: { collab: Collab; config: CommentsConfig; onClose: () => void }) {
  const toast = useToast();
  const [comments, setComments] = React.useState<Comment[]>([]);
  const [draft, setDraft] = React.useState("");
  const [replyTo, setReplyTo] = React.useState<string | null>(null);
  const [reply, setReply] = React.useState("");
  const [showResolved, setShowResolved] = React.useState(false);
  const [people, setPeople] = React.useState<MentionPerson[]>([]);

  // Guests who came through a link get no list; they can still comment.
  React.useEffect(() => {
    if (!collab.canComment) return;
    api<{ people: MentionPerson[] }>(`/files/${collab.fileId}/people`)
      .then((res) => setPeople(res.people.filter((p) => p.id !== collab.user.id)))
      .catch(() => {});
  }, [collab.fileId, collab.canComment, collab.user.id]);

  const load = React.useCallback(async () => {
    try {
      setComments((await api<{ comments: Comment[] }>(`/files/${collab.fileId}/comments`)).comments);
    } catch {}
  }, [collab.fileId]);

  React.useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await load();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    const where = config.getAnchor?.() ?? { anchor: null, quote: null };
    act(async () => {
      await api(`/files/${collab.fileId}/comments`, { body: { body, anchor: where.anchor, quote: where.quote } });
      setDraft("");
    });
  };

  const sendReply = (parent: Comment) => {
    const body = reply.trim();
    if (!body) return;
    act(async () => {
      await api(`/files/${collab.fileId}/comments`, { body: { body, parentId: parent.id } });
      setReply("");
      setReplyTo(null);
    });
  };

  const roots = comments.filter((c) => !c.parentId && (showResolved || !c.resolved));
  const resolvedCount = comments.filter((c) => !c.parentId && c.resolved).length;
  const canModerate = (c: Comment) => collab.role === "owner" || !collab.readOnly || c.authorId === collab.user.id;

  return (
    <aside className="no-print flex w-80 shrink-0 flex-col border-l max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full border-border bg-surface" aria-label="Comments">
      <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="text-sm font-semibold">Comments</h2>
        <IconButton label="Close comments" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {roots.length === 0 && <p className="px-1 py-6 text-center text-sm text-muted">No open comments.</p>}
        {roots.map((c) => (
          <article key={c.id} className="rounded-lg border border-border p-3">
            <button
              type="button"
              className="block w-full text-left"
              onClick={() => config.onSelect?.(c)}
              title={c.anchor ? "Go to this place in the document" : undefined}
            >
              <div className="flex items-center gap-2">
                <Avatar name={c.authorName} color={colorFor(c.authorId ?? c.authorName)} size={22} />
                <span className="truncate text-sm font-medium">{c.authorName}</span>
                <time className="ml-auto shrink-0 text-xs text-muted">{new Date(c.createdAt).toLocaleDateString()}</time>
              </div>
              {c.quote && <blockquote className="mt-2 line-clamp-2 border-l-2 border-accent pl-2 text-xs text-muted">{c.quote}</blockquote>}
              <p className="mt-2 whitespace-pre-wrap text-sm">{c.body}</p>
            </button>

            {comments
              .filter((r) => r.parentId === c.id)
              .map((r) => (
                <div key={r.id} className="mt-2 border-t border-border pt-2">
                  <div className="flex items-center gap-2">
                    <Avatar name={r.authorName} color={colorFor(r.authorId ?? r.authorName)} size={18} />
                    <span className="truncate text-xs font-medium">{r.authorName}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{r.body}</p>
                </div>
              ))}

            {collab.canComment && (
              <div className="mt-2 flex items-center gap-1">
                {!c.resolved && (
                  <Button size="sm" variant="ghost" onClick={() => setReplyTo(replyTo === c.id ? null : c.id)}>
                    <CornerDownRight size={13} /> Reply
                  </Button>
                )}
                {canModerate(c) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      act(async () => {
                        await api(`/comments/${c.id}`, { method: "PATCH", body: { resolved: !c.resolved } });
                        if (!c.resolved) config.onClosed?.(c);
                      })
                    }
                  >
                    <Check size={13} /> {c.resolved ? "Reopen" : "Resolve"}
                  </Button>
                )}
                {canModerate(c) && (
                  <IconButton
                    label="Delete thread"
                    className="ml-auto h-7 w-7"
                    onClick={() =>
                      act(async () => {
                        await api(`/comments/${c.id}`, { method: "DELETE" });
                        config.onClosed?.(c);
                      })
                    }
                  >
                    <Trash2 size={13} />
                  </IconButton>
                )}
              </div>
            )}
            {replyTo === c.id && (
              <div className="mt-2 space-y-2">
                <MentionBox autoFocus rows={2} placeholder="Reply" value={reply} onChange={setReply} people={people} />
                <Button size="sm" variant="primary" onClick={() => sendReply(c)}>
                  Send
                </Button>
              </div>
            )}
          </article>
        ))}
        {resolvedCount > 0 && (
          <button type="button" className="px-1 text-xs text-accent hover:underline" onClick={() => setShowResolved((v) => !v)}>
            {showResolved ? "Hide" : "Show"} {resolvedCount} resolved
          </button>
        )}
      </div>

      {collab.canComment ? (
        <form onSubmit={add} className="space-y-2 border-t border-border p-3">
          <MentionBox
            rows={3}
            placeholder={config.getAnchor ? "Comment on the selection; type @ to mention someone" : "Add a comment; type @ to mention someone"}
            people={people}
            value={draft}
            onChange={setDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add(e);
            }}
          />
          <Button type="submit" variant="primary" size="sm" disabled={!draft.trim()}>
            Comment
          </Button>
        </form>
      ) : (
        <p className="border-t border-border p-3 text-xs text-muted">You can view comments but not add them.</p>
      )}
    </aside>
  );
}
