import type { FastifyInstance } from "fastify";
import { MUSIC, music, musicTags as tags } from "@gleamsuite/core";
import { ask, Away, placeOf, settingOf, type Place } from "./addons";
import { db, deleteSetting, getSetting, setSetting } from "./db";
import { findReleases, pictureOf, picturesOf, releaseOf, shutFor } from "./musicBrainz";
import { HttpError, id, notFound } from "./util";

/*
 * Missing covers and tags of the music. Once it is switched on, this server looks albums up that lack something, one
 * after the other. What is beyond doubt and fills a gap is taken; all else waits for an admin. What was taken is kept
 * here and lent to the Music container, which shows it in place of what the files say: taking it back leaves no trace.
 */

const ON = "music-tags";
/** Another one each time that what is lent changes. */
const REV = "music-tags-rev";
const TURN = "music-tags-turn";
const DAY = 86_400_000;
/** What was not found may be known one day. */
const AGAIN = 60 * DAY;
type Changes = { id: string; fix: tags.Fix }[];
interface Row {
  id: string;
  mark: string;
  album: string;
  song: string;
  state: tags.FindState | "no";
  title: string;
  artist: string | null;
  cover: string | null;
  found: (NonNullable<tags.TagFind["found"]> & { release: string }) | null;
  wants: Changes;
  want_picture: string | null;
  parts: tags.PartOf[];
  fixes: Changes;
  picture: string | null;
  over: boolean;
  did: tags.PartOf[];
  at: Date | string;
}

async function told<T>(place: Place, method: string, path: string, body?: unknown, seconds = 60): Promise<T> {
  const { status, body: said } = await ask(place, method, path, { body, seconds });
  if (status === 404) throw notFound();
  if (status >= 400) throw new HttpError(502, "Music could not do that.");
  return said as T;
}
const placeNow = async (): Promise<Place> => {
  const place = placeOf(MUSIC);
  if (!place || !(await settingOf(MUSIC))?.on) throw new HttpError(404, "Music is not switched on in this workspace.");
  return place;
};
const isOn = async () => (await getSetting<{ on: boolean }>(ON))?.on === true;
/** Asks again and again while it goes on: neither this nor Music itself may have been switched off meanwhile. */
const stillOn = async () => (await isOn()) && (await settingOf(MUSIC))?.on === true;
async function needsOn(): Promise<void> {
  if (!(await isOn())) throw new HttpError(409, "Switch on looking up covers and tags first.");
}

/* ---- pictures into the container ---- */

/** Gives a found picture to the container, which draws it anew. Null: there is none, or it is none that can be used. */
async function givePicture(place: Place, name: string, seconds?: number): Promise<string | null> {
  const picture = await pictureOf(name, 1200, seconds);
  if (!picture) return null;
  let res: Response;
  try {
    res = await fetch(`${place.url}/found?name=${encodeURIComponent(name)}`, { method: "PUT", redirect: "error", signal: AbortSignal.timeout(60_000), headers: { authorization: `Bearer ${place.key}`, "content-type": "application/octet-stream" }, body: new Uint8Array(picture.body) });
  } catch {
    throw new Away("away", MUSIC);
  }
  if (res.status === 422) return null;
  if (!res.ok) throw new Away(res.status === 401 ? "refused" : "away", MUSIC);
  return ((await res.json()) as { cover: string }).cover;
}

/* ---- one album ---- */

/** With what the files say instead of what is shown. */
const asInFiles = (a: tags.TagAlbum): tags.TagAlbum => ({ ...a, songs: a.songs.map(({ raw, ...s }) => ({ ...s, ...raw })) });
const main = (a: tags.TagAlbum) => a.songs.filter((s) => s.as === s.id).length;
const coverPart = (a: tags.TagAlbum): tags.PartOf => ({ part: "cover", songs: main(a), rows: [] });

/**
 * Puts down what is to be shown for an album, over what was there. By itself (`alone`) it never does so over what a
 * person chose while it was looking; false then.
 */
const keep = (a: tags.TagAlbum, o: Kept): Promise<boolean> => db.tx((q) => keepIn(q, a, o));
interface Kept { state: Row["state"]; found?: Row["found"]; wants?: Changes; wantPicture?: string | null; parts?: tags.PartOf[]; fixes?: Changes; picture?: string | null; over?: boolean; alone?: boolean }
async function keepIn(q: Parameters<Parameters<typeof db.tx>[0]>[0], a: tags.TagAlbum, o: Kept): Promise<boolean> {
  const [old] = await q<Row>("select * from music_tags where mark = $1 for update", [a.mark]);
  if (o.alone && old && old.state !== "none") return false;
  const fixes = tags.together([old?.fixes ?? [], o.fixes ?? []]);
  const picture = o.picture ?? old?.picture ?? null;
  // How it was called before anything was done to it.
  const was = old?.did.length ? { title: old.title, artist: old.artist, cover: old.cover } : { title: a.title, artist: a.artist, cover: a.cover };
  const did = [...(picture ? [coverPart(a)] : []), ...tags.partsOf({ ...asInFiles(a), artist: was.artist }, fixes)];
  const row = [
    old?.id ?? id(), a.mark, a.id, a.songs.find((s) => s.as === s.id)?.id ?? a.songs[0]?.id ?? "", o.state === "none" && did.length ? "in" : o.state, was.title, was.artist, was.cover,
    JSON.stringify(o.found ?? old?.found ?? null), JSON.stringify(o.wants ?? []), o.wantPicture ?? null, JSON.stringify(o.parts ?? []), JSON.stringify(fixes), picture, o.picture ? o.over === true : (old?.over ?? false), JSON.stringify(did), o.alone === true,
  ];
  const done = await q(
    `insert into music_tags (id, mark, album, song, state, title, artist, cover, found, wants, want_picture, parts, fixes, picture, over, did)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12::jsonb, $13::jsonb, $14, $15, $16::jsonb)
     on conflict (mark) do update set album = excluded.album, song = excluded.song, state = excluded.state, title = excluded.title, artist = excluded.artist, cover = excluded.cover,
       found = excluded.found, wants = excluded.wants, want_picture = excluded.want_picture, parts = excluded.parts, fixes = excluded.fixes, picture = excluded.picture, over = excluded.over, did = excluded.did, at = now()
     where not $17::boolean or music_tags.state = 'none' returning id`, row);
  return done.length > 0;
}
const foundOf = (r: tags.Release): Row["found"] => ({ release: r.id, title: r.title, artist: r.artist, year: r.year });

/** Looks one album up and takes what is beyond doubt. True when something was filled in. */
async function lookUp(place: Place, a: tags.TagAlbum): Promise<boolean> {
  const asks = tags.asksFor(a);
  const fits: { r: tags.Release; fit: tags.Fit }[] = [];
  for (const one of asks.length ? await findReleases(asks, main(a), 3) : []) {
    if (!(await stillOn())) return false;
    const r = await releaseOf(one);
    if (!r) continue;
    const fit = tags.fitOf(a, r, asks);
    fits.push({ r, fit });
    if (fit.sure && r.tracks.length === main(a)) break;
  }
  fits.sort((x, y) => y.fit.score - x.fit.score);
  const [best, next] = fits;
  if (!best || best.fit.part < 0.5) {
    await keep(a, { state: "none", alone: true });
    return false;
  }
  const { r, fit } = best;
  // Two albums that fit equally well, from different years: nobody but a person can tell.
  const sure = fit.sure && !(next?.fit.sure && next.r.group !== r.group && next.r.year !== r.year && fit.score - next.fit.score < 0.03);
  const { fill, ask: other } = tags.changesOf(a, r, fit.pairs);
  let picture: string | null = null;
  if (!a.cover) {
    for (const name of picturesOf(r)) {
      if (!(await stillOn())) return false;
      if (sure ? await givePicture(place, name) : await pictureOf(name, 250)) {
        picture = name;
        break;
      }
    }
  }
  const wants = sure ? other : tags.together([fill, other]);
  const wantPicture = sure ? null : picture;
  const parts = [...(wantPicture ? [coverPart(a)] : []), ...tags.partsOf(a, wants)];
  const fills = sure && (fill.length > 0 || !!picture);
  const kept = await keep(a, { state: parts.length ? "waits" : fills ? "in" : "none", found: foundOf(r), wants, wantPicture, parts, ...(sure ? { fixes: fill, picture } : {}), alone: true });
  return kept && fills;
}

/* ---- lending it to the container ---- */

const changed = () => setSetting(REV, id());
let lending: Promise<void> = Promise.resolve();
/** Gives the container all of it, waits until it shows, and lets what people chose follow albums that have another name now. */
export function lend(place: Place): Promise<void> {
  const next = lending.then(async () => {
    const rev = await getSetting<string>(REV);
    if (!rev) return;
    const rows = await db.query<Pick<Row, "id" | "fixes" | "picture" | "over" | "song">>("select id, fixes, picture, over, song from music_tags where picture is not null or fixes <> '[]'::jsonb order by at, id");
    const songs = new Map<string, { id: string; tags: tags.Fix; cover: string | null; over: boolean }>();
    const at = (one: string) => songs.get(one) ?? songs.set(one, { id: one, tags: {}, cover: null, over: false }).get(one)!;
    for (const r of rows) {
      for (const f of r.fixes) Object.assign(at(f.id).tags, f.fix);
      if (r.picture) Object.assign(at(r.song), { cover: r.picture, over: r.over });
    }
    const send = async (rev: string) => {
      await told(place, "POST", "/order", { rev, songs: [] });
      for (let n = 0; n < 240; n++) {
        if (!(await told<music.MusicState>(place, "GET", "/state")).ordering) return;
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    const { lacks } = await told<{ lacks: string[] }>(place, "PUT", "/fixes", { rev, songs: [...songs.values()] });
    if (lacks.length && (await stillOn())) {
      // The container is new. Names first, then the pictures one by one.
      await send(`${rev}-part`);
      for (const name of lacks) {
        if (!(await stillOn())) break;
        if (!(await givePicture(place, name))) await db.query("update music_tags set picture = null, over = false where picture = $1", [name]);
      }
    }
    await send(rev);
    await follow(place);
  });
  lending = next.catch(() => {});
  return next;
}
async function follow(place: Place): Promise<void> {
  const rows = await db.query<{ id: string; album: string; song: string }>("select id, album, song from music_tags order by at desc");
  for (let n = 0; n < rows.length; n += 500) {
    const some = rows.slice(n, n + 500);
    const { songs } = await told<{ songs: music.Song[] }>(place, "POST", "/songs", { ids: some.map((r) => r.song) });
    const now = new Map(songs.map((s) => [s.id, s.albumId]));
    for (const r of some) {
      const to = now.get(r.song);
      if (!to || to === r.album) continue;
      await db.tx(async (q) => {
        await q("update music_tags set album = $2 where id = $1", [r.id, to]);
        await q("insert into music_recent (user_id, kind, ref, at) select user_id, kind, $2, at from music_recent where kind = 'album' and ref = $1 on conflict do nothing", [r.album, to]);
        await q("insert into music_copies (user_id, album, copy, at) select user_id, $2, copy, at from music_copies where album = $1 on conflict do nothing", [r.album, to]);
        await q("delete from music_recent where kind = 'album' and ref = $1", [r.album]);
        await q("delete from music_copies where album = $1", [r.album]);
      });
    }
  }
}

/* ---- one album after the other ---- */

interface Turn {
  who: string;
  until: number;
  done: number;
  total: number;
  trouble: string | null;
}
/** Only one server at a time does it, also when several run. */
async function takeTurn(who: string, o: Partial<Turn> = {}): Promise<boolean> {
  const turn: Turn = { who, until: Date.now() + 5 * 60_000, done: 0, total: 0, trouble: null, ...o };
  const rows = await db.query("insert into settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value where (settings.value ->> 'until')::bigint < $3::bigint or settings.value ->> 'who' = $4 returning key", [TURN, JSON.stringify(turn), Date.now(), who]);
  return rows.length > 0;
}
const me = id();
let seen: string | null = null;
let waitUntil = 0;
/** Asked for by a person: now, and not at the next chance. */
export function wake(): void {
  seen = null;
  waitUntil = 0;
}

let running: Promise<void> | null = null;
export function sweepTags(stopped?: () => boolean): Promise<void> {
  return (running ??= sweep(stopped).finally(() => (running = null)));
}
async function sweep(stopped: () => boolean = () => false): Promise<void> {
  const place = placeOf(MUSIC);
  if (!place || Date.now() < waitUntil || !(await settingOf(MUSIC))?.on) return;
  const [on, rev] = [await isOn(), await getSetting<string>(REV)];
  if (!on && !rev) return;
  const state = await told<music.MusicState>(place, "GET", "/state", undefined, 20).catch(() => null);
  if (!state?.last || state.looking || state.trouble) return;
  const lent = !rev || state.fixes === rev;
  const mark = `${state.last.at} ${state.fixes}`;
  if (lent && (!on || seen === mark)) return;
  if (!(await takeTurn(me))) return;
  let trouble: string | null = null;
  try {
    if (!lent) await lend(place);
    if (on) await goThrough(place, stopped);
  } catch (err) {
    trouble = err instanceof HttpError ? err.message : "Looking up covers and tags went wrong. It is tried again.";
    waitUntil = Date.now() + 10 * 60_000;
    if (!(err instanceof HttpError)) throw err;
  } finally {
    await takeTurn(me, { until: 0, trouble });
  }
}
async function goThrough(place: Place, stopped: () => boolean): Promise<void> {
  const { albums } = await told<{ albums: { id: string; mark: string; gaps: tags.Gap[] }[] }>(place, "GET", "/tags");
  const marks = albums.map((a) => a.mark);
  // What was looked up for files that are different by now, and of which nothing is shown.
  await db.query("delete from music_tags where picture is null and fixes = '[]'::jsonb and not (mark = any($1::text[]))", [marks]);
  const known = new Map((await db.query<{ mark: string; state: string; at: Date | string }>("select mark, state, at from music_tags")).map((r) => [r.mark, r]));
  const todo = albums.filter((a) => {
    const k = known.get(a.mark);
    return !k || (k.state === "none" && Date.now() - new Date(k.at).getTime() > AGAIN);
  });
  let fresh = 0;
  let since = Date.now();
  const show = async () => {
    if (!fresh) return;
    fresh = 0;
    since = Date.now();
    await changed();
    await lend(place);
  };
  try {
    for (const [n, { id: album }] of todo.entries()) {
      if (stopped() || !(await stillOn()) || !(await takeTurn(me, { done: n, total: todo.length }))) return;
      const a = await told<tags.TagAlbum>(place, "GET", `/tags/${album}`).catch((err: unknown) => {
        // It is gone, or is called something else by now.
        if (err instanceof HttpError && err.status === 404) return null;
        throw err;
      });
      if (!a || (known.has(a.mark) && known.get(a.mark)!.state !== "none")) continue;
      if (await lookUp(place, a)) fresh++;
      if (fresh >= 40 || (fresh && Date.now() - since > 20_000)) await show();
    }
  } finally {
    await show();
  }
  const state = await told<music.MusicState>(place, "GET", "/state");
  seen = `${state.last?.at} ${state.fixes}`;
}
export function startTagging(app: FastifyInstance, every = 30_000): () => Promise<void> {
  let busy = false;
  let stop = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void sweepTags(() => stop)
      .catch((err: unknown) => app.log.warn({ err }, "covers and tags could not be looked up"))
      .finally(() => (busy = false));
  }, every);
  timer.unref();
  return async () => {
    stop = true;
    clearInterval(timer);
    // Whoever starts next need not wait for the turn to run out.
    await db.query("update settings set value = value || '{\"until\": 0}'::jsonb where key = $1 and value ->> 'who' = $2", [TURN, me]).catch(() => {});
  };
}

/* ---- for an admin ---- */

export async function tagState(): Promise<tags.TagState> {
  const [on, turn, counts] = await Promise.all([
    isOn(), getSetting<Turn>(TURN),
    db.query<{ waits: number; filled: number; missed: number }>("select count(*) filter (where state = 'waits')::int as waits, count(*) filter (where did <> '[]'::jsonb)::int as filled, count(*) filter (where state = 'none')::int as missed from music_tags"),
  ]);
  const busy = on && !!turn && turn.until > Date.now() && turn.total > 0;
  return { on, busy, done: busy ? turn.done : 0, total: busy ? turn.total : 0, trouble: on ? (turn?.trouble ?? null) : null, ...counts[0]! };
}
/** What was taken stays when it is switched off. */
export async function switchTags(on: boolean): Promise<void> {
  await setSetting(ON, { on });
  if (on) wake();
}
const seenAs = (r: Row, state: tags.FindState): tags.TagFind => ({
  id: r.id, album: r.album, state, title: r.title, artist: r.artist, cover: r.cover,
  found: r.found && { title: r.found.title, artist: r.found.artist, year: r.found.year },
  picture: state === "waits" ? r.want_picture : state === "in" ? r.picture : null, parts: state === "waits" ? r.parts : state === "in" ? r.did : [], at: new Date(r.at).toISOString(),
});
export async function findsOf(state: tags.FindState, offset: number, limit: number): Promise<{ total: number; finds: tags.TagFind[] }> {
  const where = state === "in" ? "did <> '[]'::jsonb" : `state = '${state === "waits" ? "waits" : "none"}'`;
  const [[n], rows] = await Promise.all([db.query<{ n: number }>(`select count(*)::int as n from music_tags where ${where}`), db.query<Row>(`select * from music_tags where ${where} order by at desc, id limit $1 offset $2`, [limit, offset])]);
  const finds = rows.map((r) => seenAs(r, state));
  if (state !== "in" || !finds.length) return { total: n!.n, finds };
  // As they look now.
  const { albums } = await told<{ albums: music.Album[] }>(await placeNow(), "POST", "/albums", { ids: [...new Set(finds.map((f) => f.album))] });
  const covers = new Map(albums.map((a) => [a.id, a.cover]));
  return { total: n!.n, finds: finds.map((f) => ({ ...f, cover: covers.get(f.album) ?? null })) };
}
async function rowOf(find: string): Promise<Row> {
  const [row] = await db.query<Row>("select * from music_tags where id = $1", [find]);
  if (!row) throw notFound();
  return row;
}
/** Shows it soon. When the container is away, the clock does it later. */
const soon = (place: Place) => void lend(place).catch(() => {});
/** Someone waits for it. A phone hangs up after a minute, so it goes on without them before that. */
const WAIT = 20;
const shown = (place: Place) => Promise.race([lend(place).catch(() => {}), new Promise<void>((r) => setTimeout(r, WAIT * 1000).unref())]);

export async function sayYes(find: string, only?: tags.Part[]): Promise<void> {
  const place = await placeNow();
  const row = await rowOf(find);
  if (row.state !== "waits") throw new HttpError(409, "This was answered already.");
  const takes = (p: tags.Part) => !only || only.includes(p);
  let picture = takes("cover") ? row.want_picture : null;
  if (picture) {
    await needsOn();
    if (!(await givePicture(place, picture, WAIT))) picture = null;
  }
  const more = only ? tags.onlyParts(row.wants, only) : row.wants;
  const did = [...row.did, ...row.parts.filter((p) => takes(p.part) && (p.part !== "cover" || picture))];
  const done = await db.query("update music_tags set state = $2, wants = '[]'::jsonb, want_picture = null, parts = '[]'::jsonb, fixes = $3::jsonb, picture = coalesce($4, picture), did = $5::jsonb, at = now() where id = $1 and state = 'waits' returning id",
    [find, did.length ? "in" : "no", JSON.stringify(tags.together([row.fixes, more])), picture, JSON.stringify(did)]);
  if (!done.length) throw new HttpError(409, "This was answered already.");
  looks.clear();
  await changed();
  soon(place);
}
export async function sayNo(find: string): Promise<void> {
  const done = await db.query("update music_tags set state = case when did <> '[]'::jsonb then 'in' else 'no' end, wants = '[]'::jsonb, want_picture = null, parts = '[]'::jsonb where id = $1 and state = 'waits' returning id", [find]);
  if (!done.length) throw notFound();
}
const BACK = "state = 'no', wants = '[]'::jsonb, want_picture = null, parts = '[]'::jsonb, fixes = '[]'::jsonb, picture = null, over = false, did = '[]'::jsonb, at = now()";
/** As the files have it. It is not filled in again by itself. Gives back where the album is now, since its id comes from its names. */
export async function takeBack(find: string): Promise<{ album: string }> {
  const place = await placeNow();
  if (!(await db.query(`update music_tags set ${BACK} where id = $1 returning id`, [find])).length) throw notFound();
  looks.clear();
  await changed();
  await shown(place);
  return { album: (await rowOf(find)).album };
}
/** All of it, and it stops looking. Switched on again, it begins anew. */
export async function takeAllBack(): Promise<void> {
  const place = await placeNow();
  await setSetting(ON, { on: false });
  // An album that is being looked up at this moment comes to its end first.
  await running?.catch(() => {});
  looks.clear();
  await db.query(`update music_tags set ${BACK}`);
  await changed();
  await lend(place);
  await db.query("delete from music_tags where fixes = '[]'::jsonb and picture is null");
  await deleteSetting(TURN);
}

/* What an album may be, for a person to choose from. Asked one by one that takes a while, longer than a phone waits for
 * an answer. So it goes on by itself, and whoever asks hears at once what is there by now. */
interface Look {
  of: tags.TagAlbum;
  asked: tags.Ask | null;
  choices: (tags.TagChoice & { score: number })[];
  more: boolean;
  problem: unknown;
  at: number;
  done: Promise<void>;
}
const looks = new Map<string, Look>();
const FRESH = 10 * 60_000;

function choiceOf(a: tags.TagAlbum, r: tags.Release, asks: tags.Ask[], picture: string | null): Look["choices"][number] {
  const fit = tags.fitOf(a, r, asks);
  const { fill, ask: other, fine } = tags.changesOf(a, r, fit.pairs);
  const parts = [...(picture ? [coverPart(a)] : []), ...tags.partsOf(a, tags.together([fine, fill, other]))];
  const best = fit.part >= 0.5 ? [...(picture && !a.cover ? ["cover" as const] : []), ...tags.partsOf(a, tags.together([fill, other])).map((p) => p.part)] : [];
  return { release: r.id, title: r.title, artist: r.artist, year: r.year, tracks: r.tracks.length, fits: fit.part, picture, parts, best, score: fit.score };
}
async function lookFor(look: Look, asks: tags.Ask[]): Promise<void> {
  const { of: a, choices } = look;
  const pictures: Promise<void>[] = [];
  try {
    for (const one of asks.length ? await findReleases(asks, main(a), 3, true) : []) {
      const r = await releaseOf(one, true);
      if (!r) continue;
      // Of an edition it says whether there is a picture. Of the album one has to look, or it is offered in vain.
      const [first] = picturesOf(r);
      const known = first?.startsWith("release/") ? first : null;
      const n = choices.push(choiceOf(a, r, asks, known)) - 1;
      if (first && !known) pictures.push(pictureOf(first, 250, WAIT).then((p) => void (p && (choices[n] = choiceOf(a, r, asks, first))), () => {}));
    }
  } catch (err) {
    // What was found until then is of use too.
    look.problem = err;
  }
  await Promise.all(pictures);
  choices.sort((x, y) => y.score - x.score);
  look.more = false;
}
export async function choicesFor(album: string, by: tags.Ask | undefined, may: () => void): Promise<tags.TagChoices> {
  const place = await placeNow();
  await needsOn();
  for (const [key, l] of looks) if (Date.now() - l.at > FRESH) looks.delete(key);
  const key = JSON.stringify([album, by?.title, by?.artist]);
  let look = looks.get(key);
  if (!look) {
    may();
    const of = await told<tags.TagAlbum>(place, "GET", `/tags/${album}`);
    // Someone else may have begun it meanwhile.
    look = looks.get(key);
    if (!look) {
      const asks = by ? [by] : tags.asksFor(of);
      looks.set(key, (look = { of, asked: asks[0] ?? null, choices: [], more: true, problem: null, at: Date.now(), done: Promise.resolve() }));
      look.done = lookFor(look, asks);
    }
  }
  await Promise.race([look.done, new Promise((r) => setTimeout(r, 1_500).unref())]);
  // The next one to ask begins anew.
  if (look.problem && !look.more) {
    if (looks.get(key) === look) looks.delete(key);
    if (!look.choices.length) throw look.problem;
  }
  const [old] = await db.query<{ id: string }>("select id from music_tags where mark = $1 and did <> '[]'::jsonb", [look.of.mark]);
  return { title: look.of.title, artist: look.of.artist, asked: look.asked, find: old?.id ?? null, more: look.more, waits: look.more ? shutFor() : 0, choices: look.choices.map(({ score: _, ...c }) => c) };
}
/** Takes the chosen parts of a release for an album, also over what is there. Gives back where the album is now. */
export async function choose(album: string, release: string, parts: tags.Part[]): Promise<{ album: string }> {
  const place = await placeNow();
  await needsOn();
  const a = await told<tags.TagAlbum>(place, "GET", `/tags/${album}`);
  const r = await releaseOf(release);
  if (!r) throw notFound();
  const asks = [...tags.asksFor(a), { title: r.title, artist: r.artist }];
  const { fill, ask: other, fine } = tags.changesOf(a, r, tags.fitOf(a, r, asks).pairs);
  let picture: string | null = null;
  if (parts.includes("cover")) {
    for (const name of picturesOf(r)) if (!picture && (await givePicture(place, name, WAIT))) picture = name;
    if (!picture) throw new HttpError(404, "There is no cover of this one. Choose without it, or another.");
  }
  await keep(a, { state: "in", found: foundOf(r), fixes: tags.onlyParts(tags.together([fine, fill, other]), parts), picture, over: true });
  looks.clear();
  await changed();
  await shown(place);
  const [row] = await db.query<{ album: string }>("select album from music_tags where mark = $1", [a.mark]);
  return { album: row?.album ?? album };
}
