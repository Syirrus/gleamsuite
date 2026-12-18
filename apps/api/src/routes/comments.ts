import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { roleAtLeast, type Comment } from "@gleamsuite/core";
import { getCtx, requireUser } from "../auth";
import { ancestry, requireAccess } from "../access";
import { config } from "../config";
import { db } from "../db";
import { mailReady, sendMail, workspaceName } from "../mail";
import { HttpError, forbidden, id, notFound, rateLimiter } from "../util";

const allowComment = rateLimiter(30, 5 * 60 * 1000);
const allowFileComments = rateLimiter(200, 5 * 60 * 1000);

const toComment = (row: any): Comment => ({
  id: row.id,
  fileId: row.file_id,
  parentId: row.parent_id,
  authorId: row.author_id,
  authorName: row.author_name,
  anchor: row.anchor,
  quote: row.quote,
  body: row.body,
  resolved: row.resolved,
  createdAt: new Date(row.created_at).toISOString(),
});

interface Person {
  id: string;
  name: string;
  email: string;
  notify: boolean;
}

/** Everyone with an account who can open the file: its owner, the owners of the folders it sits in, and the people it is shared with. */
async function peopleWithAccess(fileId: string): Promise<Person[]> {
  const chain = await ancestry(fileId);
  if (!chain.length) return [];
  return db.query<Person>(
    `select u.id, u.name, u.email, u.notify_comments as notify from users u
     where u.disabled_at is null and (u.id = any($1::text[]) or u.id in (select user_id from permissions where file_id = any($2::text[])))
     order by u.name limit 200`,
    [chain.map((f) => f.owner_id), chain.map((f) => f.id)],
  );
}

const sendOne = (message: Parameters<typeof sendMail>[0]) => sendMail(message).catch((err) => console.error("[comments] a notice was not sent:", (err as Error).message));

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

/** The people a comment mentions: "@Full Name" or "@email", for people who can open the file. */
export function mentioned(body: string, people: Person[]): Person[] {
  const text = body.toLowerCase();
  // Where each person is named, and how long the name is there. At one place only the longest name counts,
  // so "@Ann Lee" does not also reach someone called Ann.
  const hits: { person: Person; at: number; length: number }[] = [];
  for (const person of people) {
    for (const label of [person.name, person.email]) {
      const needle = `@${label.trim().toLowerCase()}`;
      if (needle.length < 2) continue;
      for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
        // "@Ann" must not match inside "@Anna", and the "@" inside an email address is not a mention.
        if (!isWordChar(text[i + needle.length]) && !isWordChar(text[i - 1])) hits.push({ person, at: i, length: needle.length });
      }
    }
  }
  const longest = new Map<number, number>();
  for (const hit of hits) longest.set(hit.at, Math.max(longest.get(hit.at) ?? 0, hit.length));
  const found = new Set(hits.filter((hit) => hit.length === longest.get(hit.at)).map((hit) => hit.person));
  return people.filter((p) => found.has(p));
}

const EDITOR_PATH: Record<string, string> = { doc: "docs", sheet: "sheets", slides: "slides" };

/** Emails the people a new comment mentions, and for a reply the others in the thread. Never the author, and only where mail is set up. */
async function notify(fileId: string, comment: { body: string; quote: string | null; parentId: string | null }, author: { id: string | null; name: string }) {
  if (!(await mailReady())) return;
  const people = (await peopleWithAccess(fileId)).filter((p) => p.id !== author.id && p.notify);
  if (!people.length) return;
  const reasons = new Map<string, "mention" | "reply">();
  if (comment.parentId) {
    const thread = await db.query<{ author_id: string | null }>("select author_id from comments where id = $1 or parent_id = $1", [comment.parentId]);
    for (const row of thread) if (row.author_id) reasons.set(row.author_id, "reply");
  }
  for (const p of mentioned(comment.body, people)) reasons.set(p.id, "mention");
  const to = people.filter((p) => reasons.has(p.id)).slice(0, 25);
  if (!to.length) return;
  const file = (await db.query<{ name: string; kind: string }>("select name, kind from files where id = $1", [fileId]))[0];
  if (!file) return;
  const workspace = await workspaceName();
  const link = EDITOR_PATH[file.kind] ? `${config.publicWebUrl}/${EDITOR_PATH[file.kind]}/${fileId}` : `${config.publicWebUrl}/drive`;
  for (const person of to) {
    const mention = reasons.get(person.id) === "mention";
    // One address the mail server refuses must not stop the others.
    await sendOne({
      to: person.email,
      subject: `${author.name} ${mention ? "mentioned you in" : "replied in"} "${file.name}"`,
      text: [
        `Hello ${person.name},`,
        "",
        `${author.name} ${mention ? "mentioned you in a comment on" : "replied to a comment thread you are part of in"} "${file.name}":`,
        "",
        ...(comment.quote ? [`On: "${comment.quote}"`, ""] : []),
        comment.body,
        "",
        `Open it: ${link}`,
        "",
        `You get this because comment emails are on in your ${workspace} account. Turn them off under Settings.`,
      ].join("\n"),
    });
  }
}

export async function commentRoutes(app: FastifyInstance) {
  /** Names of the people who can be mentioned in a comment on this file. Only for signed-in people who may comment. */
  app.get("/files/:id/people", async (req) => {
    await requireUser(req);
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    await requireAccess(ctx, fileId, "commenter");
    return { people: (await peopleWithAccess(fileId)).map((p) => ({ id: p.id, name: p.name })) };
  });

  app.get("/files/:id/comments", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    await requireAccess(ctx, fileId, "viewer");
    const rows = await db.query("select * from comments where file_id = $1 order by created_at limit 2000", [fileId]);
    return { comments: rows.map(toComment) };
  });

  app.post("/files/:id/comments", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    // Each comment can send mail, so nobody posts them in bulk.
    if (!allowComment(`${ctx.user?.id ?? `guest:${req.ip}`}:${fileId}`) || !allowFileComments(fileId)) throw new HttpError(429, "Too many comments at once. Wait a few minutes.");
    const body = z
      .object({
        body: z.string().trim().min(1).max(5000),
        anchor: z.string().max(200).nullable().optional(),
        quote: z.string().max(500).nullable().optional(),
        parentId: z.string().nullable().optional(),
      })
      .parse(req.body);
    await requireAccess(ctx, fileId, "commenter");
    if (body.parentId) {
      const parent = await db.query("select 1 from comments where id = $1 and file_id = $2 and parent_id is null", [body.parentId, fileId]);
      if (!parent[0]) throw new HttpError(400, "That thread no longer exists");
    }
    const commentId = id();
    await db.query(
      "insert into comments (id, file_id, parent_id, author_id, author_name, anchor, quote, body) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [commentId, fileId, body.parentId ?? null, ctx.user?.id ?? null, ctx.user?.name ?? "Guest", body.anchor ?? null, body.quote?.slice(0, 500) ?? null, body.body],
    );
    notify(fileId, { body: body.body, quote: body.quote ?? null, parentId: body.parentId ?? null }, { id: ctx.user?.id ?? null, name: ctx.user?.name ?? "A guest" }).catch(
      (err) => req.log.error(err, "comment notification failed"),
    );
    return { comment: toComment((await db.query("select * from comments where id = $1", [commentId]))[0]) };
  });

  const load = async (req: any) => {
    const ctx = await getCtx(req);
    const { id: commentId } = req.params as { id: string };
    const rows = await db.query("select * from comments where id = $1", [commentId]);
    if (!rows[0]) throw notFound();
    const { role } = await requireAccess(ctx, rows[0].file_id, "commenter");
    // Authors manage their own comments; editors can moderate any.
    const own = !!ctx.user && rows[0].author_id === ctx.user.id;
    if (!own && !roleAtLeast(role, "editor")) throw forbidden();
    return rows[0];
  };

  app.patch("/comments/:id", async (req) => {
    const row = await load(req);
    const body = z.object({ resolved: z.boolean() }).parse(req.body);
    await db.query("update comments set resolved = $2 where id = $1", [row.id, body.resolved]);
    return { ok: true };
  });

  app.delete("/comments/:id", async (req) => {
    const row = await load(req);
    await db.query("delete from comments where id = $1", [row.id]);
    return { ok: true };
  });
}
