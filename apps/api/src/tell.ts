import type { FastifyInstance } from "fastify";
import { askTitle, newsWords, type NewsAbout, type NewsKind } from "@gleamsuite/core";
import { openQuestion, type RunState } from "@gleamsuite/core/agent";
import { config } from "./config";
import { db } from "./db";
import { mailReady, sendMail, workspaceName } from "./mail";
import { sendPush } from "./push";

/*
 * Tells people what came of their requests while they were away. Someone who has GleamSuite in front of them is not
 * told: they see it, or their app shows a banner. What nobody has looked at after all is told when they are gone.
 * What was told is written down, so a restart, or a second server, neither forgets it nor tells it twice.
 */

const LOOK_MS = 5_000;
/** An app in front says so once a minute. */
const FRONT = "75 seconds";
/** A screen that nobody has touched for this long has nobody before it: a computer left on keeps no phone quiet. */
const TOUCHED = "3 minutes";
/** Someone who is here, on whatever device, has this long to see it for themselves. */
const HERE = "60 seconds";
/** What ended longer ago is no news any more. */
const NEWS = "15 minutes";
/** An email is for long work that nobody came back for. */
const [MAIL_AFTER, MAIL_UNTIL, LONG_S] = ["10 minutes", "12 hours", 120];

interface PushRow {
  id: string;
  address: string;
  detail: boolean;
  /** Its app is on the screen now. */
  front: boolean;
}

const KIND: Partial<Record<RunState["status"], NewsKind>> = { done: "done", review: "review", asking: "asking", failed: "failed" };

/** What there is to say of a run, for the devices that may show it. */
const aboutOf = (s: RunState): NewsAbout => ({
  title: s.file?.name || s.research?.title || s.asked.text,
  answer: s.turn?.said ?? s.output,
  changes: s.staged.map((c) => c.summary),
  question: s.question?.text ?? (s.held ? "May this be looked up on the web?" : s.opening ? openQuestion(s.opening) : s.asks ? askTitle(s.asks) : s.where ? "Where are you? It is needed for the map." : undefined),
});
/** The chat it belongs to: work that a chat handed to a file shows there. */
const chatOf = (s: RunState) => (s.from ? s.from.research : s.file ? null : s.research?.id) ?? null;
const CHAT = "coalesce(r.view #>> '{from,research}', case when r.view->'file' is null then r.view #>> '{research,id}' end, r.id)";
const pageOf = (s: RunState) => {
  const chat = chatOf(s);
  return chat ? `/m/c/${chat}` : s.file ? `/m/file/${s.file.id}` : s.chat ? "/m" : "/drive";
};
/** What was handed on to files is told of when that is done. */
const HANDED_ON = "coalesce(jsonb_array_length(view #> '{settled,runs}'), 0) > 0";

/** The person's devices that get notifications, and whether they are at one of their devices now. */
async function devicesOf(userId: string): Promise<{ devices: PushRow[]; here: boolean }> {
  const devices = await db.query<PushRow>(
    `select p.id, p.address, p.detail, coalesce(s.front_at > now() - interval '${FRONT}', false) as front
     from push_devices p join sessions s on s.id = p.session_id join users u on u.id = s.user_id where p.user_id = $1 and s.expires_at > now() and u.disabled_at is null`,
    [userId],
  );
  const [row] = await db.query<{ here: boolean }>(`select exists (select 1 from sessions where user_id = $1 and front_at > now() - interval '${FRONT}' and used_at > now() - interval '${TOUCHED}') as here`, [userId]);
  return { devices, here: row!.here };
}

interface Told {
  about: string;
  /** The page of the app that a tap opens. */
  url: string;
  words: (detail: boolean) => { title: string; body: string };
}

async function deliver(app: FastifyInstance, userId: string, devices: PushRow[], o: Told, not: string): Promise<void> {
  // The number on the app's icon: the chats with news since the person last had the app on this device open.
  const counts = await db.query<{ id: string; n: number }>(
    `select p.id, count(distinct ${CHAT})::int as n
     from push_devices p join sessions d on d.id = p.session_id join ai_runs r on r.user_id = p.user_id
     where p.user_id = $1 and r.told_at > coalesce(d.away_at, d.created_at) and r.looked_at is null and r.view->>'next' is null
       and r.view->>'status' in ('done', 'review', 'asking', 'failed') and ${CHAT} <> $2 group by p.id`,
    [userId, not],
  );
  await Promise.all(
    devices.map((d) =>
      sendPush(d, { ...o.words(d.detail), url: o.url, about: o.about, count: 1 + (counts.find((c) => c.id === d.id)?.n ?? 0) }).catch((err: Error & { statusCode?: number }) =>
        // The address of the device stays out of the log: whoever has it could write to the phone's service about it.
        app.log.warn({ status: err.statusCode, reason: err.message }, "a notification could not be delivered"),
      ),
    ),
  );
}

async function send(app: FastifyInstance, userId: string, devices: PushRow[], kind: NewsKind, s: RunState): Promise<void> {
  const chat = chatOf(s) ?? s.id;
  await deliver(app, userId, devices, { about: chat, url: pageOf(s), words: (detail) => newsWords(kind, detail ? aboutOf(s) : null) }, chat);
}

/** News that belongs to no request, for every device that takes notifications: also one that is in use, where nothing else would say it. */
export async function tellOf(app: FastifyInstance, userId: string, o: Told): Promise<void> {
  const { devices } = await devicesOf(userId);
  if (devices.length) await deliver(app, userId, devices, o, "");
}

/** Tells of one run that ended, if there is someone to tell and they are not here to see it. */
export async function tell(app: FastifyInstance, runId: string): Promise<void> {
  const [run] = await db.query<{ user_id: string; view: RunState; fresh: boolean }>(
    `select user_id, view, updated_at > now() - interval '${HERE}' as fresh from ai_runs where id = $1 and phase = 'ended' and told_at is null and looked_at is null and view->>'next' is null and not ${HANDED_ON}`,
    [runId],
  );
  const kind = run && KIND[run.view.status];
  if (!run || !kind) return;
  const { devices, here } = await devicesOf(run.user_id);
  if (here && run.fresh) return;
  const away = devices.filter((d) => !d.front);
  if (devices.length && !away.length) return;
  const mine = await db.query("update ai_runs set told_at = now() where id = $1 and told_at is null and looked_at is null returning id", [runId]);
  if (mine.length && away.length) await send(app, run.user_id, away, kind, run.view);
}

/** The same, for whoever has just written down that a run ended. */
export function tellSoon(app: FastifyInstance, runId: string): void {
  void tell(app, runId).catch((err) => app.log.warn({ err }, "what came of a request could not be told"));
}

/** A run waits for the person on its way. Tells them once they are gone; returns how to stop. */
export function tellAsking(app: FastifyInstance, userId: string, state: () => RunState): () => void {
  const from = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let over = false;
  const look = async () => {
    const s = state();
    if (over || !(s.held || s.opening || s.asks || s.where)) return;
    const { devices, here } = await devicesOf(userId);
    const away = devices.filter((d) => !d.front);
    if (over || !devices.length) return;
    if ((here && Date.now() - from < 60_000) || !away.length) timer = setTimeout(again, LOOK_MS);
    else await send(app, userId, away, "asking", s);
  };
  const again = () => void look().catch((err) => app.log.warn({ err }, "what a request waits for could not be told"));
  // What it asks for is often answered at once, by the phone itself.
  timer = setTimeout(again, 1_500);
  return () => {
    over = true;
    if (timer) clearTimeout(timer);
  };
}

/** Runs whose end nobody was told of yet: the person was here then, or the server stopped at that moment. */
async function sweep(app: FastifyInstance): Promise<void> {
  const rows = await db.query<{ id: string }>(
    `select id from ai_runs where phase = 'ended' and told_at is null and looked_at is null and updated_at > now() - interval '${NEWS}' and updated_at < now() - interval '3 seconds'
       and view->>'next' is null and view->>'status' in ('done', 'review', 'asking', 'failed')
       and not ${HANDED_ON} and jsonb_array_length(case when view->>'ended' = 'done' and view->>'status' = 'done' then view->'queue' else '[]'::jsonb end) = 0
     order by updated_at limit 50`,
  );
  for (const { id } of rows) await tell(app, id);
}

/** One email for a long task that nobody has looked at, when no device of the person can get notifications. It never says what it is about. */
export async function sweepMail(app: FastifyInstance): Promise<void> {
  const rows = await db.query<{ id: string }>(
    `select r.id from ai_runs r join users u on u.id = r.user_id join ai_jobs j on j.id = r.job_id
     where r.phase = 'ended' and r.mailed_at is null and r.looked_at is null and r.updated_at < now() - interval '${MAIL_AFTER}' and r.updated_at > now() - interval '${MAIL_UNTIL}'
       and (r.view->>'seconds')::numeric > ${LONG_S} and r.view->>'next' is null and not ${HANDED_ON} and r.view->>'status' in ('done', 'review', 'asking', 'failed')
       and u.prefs->>'mailTasks' = 'true' and u.disabled_at is null and j.seen_at is null and j.cleared_at is null
       and not exists (select 1 from push_devices p join sessions s on s.id = p.session_id where p.user_id = u.id and s.expires_at > now())
     order by r.updated_at limit 20`,
  );
  if (!rows.length || !(await mailReady())) return;
  for (const { id } of rows) {
    const [run] = await db.query<{ email: string; name: string; view: RunState }>(
      `update ai_runs r set mailed_at = now() from users u where r.id = $1 and r.mailed_at is null and u.id = r.user_id returning u.email, u.name, r.view`,
      [id],
    );
    if (!run) continue;
    const { title } = newsWords(KIND[run.view.status]!, null);
    const workspace = await workspaceName();
    await sendMail({
      to: run.email,
      subject: `${title} on ${workspace}`,
      text: `Hello ${run.name},\n\n${title}. Open it here:\n\n${config.publicWebUrl}${pageOf(run.view)}\n\nThis mail does not say what it is about, because mail is not encrypted. You can switch these emails off in the app, under Settings > Notifications.`,
    }).catch((err: Error) => app.log.warn({ reason: err.message }, "an email about a finished task could not be sent"));
  }
}

/** Looks after what is still to be told. Returns how to stop. */
export function startTelling(app: FastifyInstance): () => void {
  let busy = false;
  let round = 0;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void sweep(app)
      .then(() => (round++ % 12 ? undefined : sweepMail(app)))
      .catch((err) => app.log.warn({ err }, "news could not be looked after"))
      .finally(() => (busy = false));
  }, LOOK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
