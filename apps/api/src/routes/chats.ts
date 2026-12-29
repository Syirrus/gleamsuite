import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CHAT_ADDONS, type ChatAddon, type ChatInfo } from "@gleamsuite/core";
import { requireAdmin, requireUser } from "../auth";
import { db, setSetting } from "../db";
import { researchOn } from "../research";

/*
 * The list of chats. A chat is kept like research (see research.ts), which is also where it is opened, renamed and
 * deleted; only the list and the search in it are its own.
 */

const PAGE = 40;
/** What a pattern takes for itself is looked for as it is written. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** The words around the first place where it says `q`. */
export function wordsAround(text: string, q: string): string {
  const plain = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim();
  const at = plain.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return "";
  const from = at < 40 ? 0 : plain.indexOf(" ", at - 40) + 1;
  const end = plain.slice(from, at + q.length + 90);
  return `${from ? "…" : ""}${end}${from + end.length < plain.length ? "…" : ""}`;
}

export async function chatRoutes(app: FastifyInstance) {
  /**
   * Newest first, a page at a time: `before` is the `next` of the page before. With `q` everything that was said is
   * searched, in chats and in research.
   */
  app.get("/chats", async (req): Promise<{ on: boolean; chats: ChatInfo[]; next: string | null }> => {
    const user = await requireUser(req);
    const { q, before, addon } = z
      .object({ q: z.string().trim().max(200).optional(), addon: z.enum(CHAT_ADDONS).optional(), before: z.string().regex(/^[\d\-+:. ]{10,40}~[\w-]{1,64}$/).optional() })
      .parse(req.query);
    // What is worked on or waits for the person. A chat is listed from its first question on, before there is an answer.
    const open = new Map(
      (
        await db.query<{ research: string | null; status: string }>(
          `select view #>> '{research,id}' as research, view->>'status' as status from ai_runs
           where user_id = $1 and view->>'next' is null and (phase <> 'ended' or view->>'status' in ('asking', 'review')) order by created_at`,
          [user.id],
        )
      ).flatMap((r) => (r.research ? [[r.research, r.status === "asking" || r.status === "review" ? ("waiting" as const) : ("working" as const)]] : [])),
    );
    const [at, last] = before?.split("~") ?? [null, null];
    const rows = await db.query<{ id: string; title: string; kind: string; addon: ChatAddon | null; updated_at: Date; stamp: string; ask: string | null; said: string | null }>(
      `select r.id, r.title, r.kind, r.addon, r.updated_at, r.updated_at::text as stamp, hit.ask, hit.said from research r
       left join lateral (
         select t.turn->>'ask' as ask, t.turn->>'said' as said from research_turns t
         where $2::text is not null and t.research_id = r.id and (t.turn->>'ask' ilike $2 or t.turn->>'said' ilike $2) order by t.n desc limit 1
       ) hit on true
       where r.user_id = $1 and r.trashed_at is null and not r.quick
         and (case when $2::text is null then r.kind = 'chat' else r.title ilike $2 or hit.ask is not null end)
         and (r.id = any($3::text[]) or exists (select 1 from research_turns t where t.research_id = r.id))
         and ($6::text is null or r.addon = $6)
         and ($4::timestamptz is null or (r.updated_at, r.id) < ($4::timestamptz, $5::text))
       order by r.updated_at desc, r.id desc limit ${PAGE + 1}`,
      [user.id, q ? contains(q) : null, [...open.keys()], at, last, addon ?? null],
    );
    const page = rows.slice(0, PAGE);
    const end = page.at(-1);
    return {
      on: await researchOn(),
      chats: page.map((r) => {
        const found = q ? wordsAround(r.said ?? "", q) || wordsAround(r.ask ?? "", q) : "";
        return { id: r.id, title: r.title, chat: r.kind === "chat", ...(r.addon ? { addon: r.addon } : {}), updatedAt: new Date(r.updated_at).toISOString(), state: open.get(r.id) ?? null, ...(found ? { found } : {}) };
      }),
      next: rows.length > PAGE && end ? `${end.stamp}~${end.id}` : null,
    };
  });

  /** Whether the phone app can be used in this workspace. */
  app.put("/settings/app", async (req) => {
    await requireAdmin(req);
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    await setSetting("phone_app", on);
    return { on };
  });
}
