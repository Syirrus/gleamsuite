import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { MUSIC, music, musicTags, type User } from "@gleamsuite/core";
import { isLocked, personEvenLocked, requireAdmin } from "../auth";
import { gate } from "../addons";
import { addTo, albumOf, albumRun, changeAt, chooseCopy, dropPlaylist, keepNow, keepPlace, listenedTo, musicAsk, musicFile, musicHeard, newPlaylist, nowOf, playlist, playlistsOf, recentOf, renamePlaylist, stateOf, switchNotes, waitsToPlay } from "../music";
import { lyricsOf, lyricsOn, switchLyrics } from "../musicLyrics";
import { pictureOf } from "../musicBrainz";
import { choicesFor, choose, findsOf, sayNo, sayYes, switchTags, sweepTags, tagState, takeAllBack, takeBack, wake } from "../musicTags";
import { HttpError, notFound, rateLimiter } from "../util";
import { byHand } from "./addons";

const allowLook = rateLimiter(10, 10 * 60_000);
const allowSearch = rateLimiter(300, 60_000);
/** Songs that are looked up, not those that were before. */
const allowWords = rateLimiter(200, 10 * 60_000);
const allowAsk = rateLimiter(40, 10 * 60_000);
const SONG = z.string().regex(/^[0-9a-f]{16}$/);
const one = z.object({ id: SONG });
const list = z.object({ id: z.string().regex(/^[\w-]{1,64}$/) });
const page = z.object({ offset: z.coerce.number().int().min(0).max(1e7).default(0), limit: z.coerce.number().int().min(1).max(200).default(100) });
const name = z.string().transform((s) => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 100)).refine(Boolean, "A playlist needs a name.");
const queryOf = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)] as [string, string]]))).toString();

/**
 * Music goes on while the phone lies there locked, and the next song is asked for then. So songs, covers and how far
 * it is are the few things that a locked device still gets, as long as it is signed in: of the songs that were waiting
 * to be played when it was locked, and of no others. It hears no names and no lists.
 */
async function evenLocked(req: FastifyRequest, what?: { song?: string; cover?: string }): Promise<{ user: User; session: string }> {
  const who = await personEvenLocked(req);
  if (!who) throw new HttpError(401, "Sign in to continue");
  if (who.locked && what && !(await waitsToPlay(who.user, what))) throw isLocked();
  return who;
}

export async function musicRoutes(app: FastifyInstance) {
  const base = `/addons/${MUSIC}`;

  app.get(`${base}/state`, async (req) => stateOf(await byHand(req)));
  app.post(`${base}/look`, async (req) => {
    const user = await byHand(req);
    if (!allowLook(user.id)) throw new HttpError(429, "That was often. Wait a few minutes.");
    return stateOf(user, "POST");
  });
  /** The first screen. */
  app.get(`${base}/home`, async (req): Promise<{ state: music.MusicState; recent: music.Recent[]; fresh: music.Album[] }> => {
    const user = await byHand(req);
    const [state, recent, fresh] = await Promise.all([stateOf(user), recentOf(user), musicAsk<music.MusicList<music.Album>>(user, "GET", "/albums?sort=new&limit=30")]);
    return { state, recent, fresh: fresh.items };
  });

  /* ---- the library ---- */

  app.get(`${base}/albums`, async (req) => {
    const q = page.extend({ sort: z.enum(["name", "artist", "new"]).default("name"), genre: SONG.optional() }).parse(req.query);
    return musicAsk<music.MusicList<music.Album>>(await byHand(req), "GET", `/albums?${queryOf(q)}`);
  });
  app.get(`${base}/artists`, async (req) => musicAsk<music.MusicList<music.Artist>>(await byHand(req), "GET", `/artists?${queryOf(page.parse(req.query))}`));
  app.get(`${base}/songs`, async (req) => musicAsk<music.MusicList<music.Song>>(await byHand(req), "GET", `/songs?${queryOf(page.parse(req.query))}`));
  app.get(`${base}/genres`, async (req) => musicAsk<{ genres: music.Genre[] }>(await byHand(req), "GET", "/genres"));
  app.get(`${base}/albums/:id`, async (req) => albumOf(await byHand(req), one.parse(req.params).id));
  app.put(`${base}/albums/:id/copy`, async (req) => {
    const user = await byHand(req);
    await chooseCopy(user, one.parse(req.params).id, z.object({ copy: SONG }).strict().parse(req.body).copy);
    return { ok: true };
  });
  for (const what of ["artists", "genres"]) app.get(`${base}/${what}/:id`, async (req) => musicAsk(await byHand(req), "GET", `/${what}/${one.parse(req.params).id}`));
  app.get(`${base}/search`, async (req) => {
    const user = await byHand(req);
    if (!allowSearch(user.id)) throw new HttpError(429, "Too often.");
    return musicAsk<{ artists: music.Artist[]; albums: music.Album[]; songs: music.Song[] }>(user, "GET", `/search?${queryOf(z.object({ q: z.string().max(200) }).parse(req.query))}`);
  });
  /** Songs to be played one after another. */
  app.get(`${base}/run`, async (req) => {
    const user = await byHand(req);
    const q = z.object({ of: z.enum(["songs", "album", "artist", "genre"]), id: SONG.optional(), from: z.coerce.number().int().min(0).max(1e7).default(0), mix: z.literal("1").optional() }).parse(req.query);
    const query = queryOf({ ...q, limit: music.MAX_QUEUE });
    return q.of === "album" && q.id ? albumRun(user, q.id, query) : musicAsk<{ songs: music.Song[] }>(user, "GET", `/run?${query}`);
  });

  app.get(`${base}/songs/:id/file`, async (req, reply) => {
    const { id } = req.params as { id: string };
    const who = await evenLocked(req, { song: id });
    return musicFile(who, `/songs/${one.parse(req.params).id}/file`, req, reply);
  });
  /** For the moving pictures: only for someone who looks at them, so not for a locked device. */
  app.get(`${base}/songs/:id/light`, async (req, reply) => {
    const user = await byHand(req);
    return musicHeard(user, one.parse(req.params).id, "light", reply);
  });
  app.get(`${base}/songs/:id/notes`, async (req, reply) => {
    const user = await byHand(req);
    return musicHeard(user, one.parse(req.params).id, "notes", reply);
  });
  app.get(`${base}/songs/:id/words`, async (req) => {
    const user = await byHand(req);
    return lyricsOf(user, one.parse(req.params).id, () => allowWords(user.id));
  });
  app.get(`${base}/covers/:id/:size`, async (req, reply) => {
    const who = await evenLocked(req, { cover: (req.params as { id: string }).id });
    const { id, size } = one.extend({ size: z.enum(["s", "m", "l"]) }).parse(req.params);
    return musicFile(who, `/covers/${id}/${size}`, req, reply);
  });

  /* ---- covers and tags that are looked up: for admins, since they change what everyone sees ---- */

  const boss = async (req: FastifyRequest): Promise<User> => {
    await byHand(req);
    const user = await requireAdmin(req);
    await gate(user, MUSIC);
    return user;
  };
  const tags = `${base}/tags`;
  const parts = z.array(z.enum(musicTags.PARTS)).min(1).max(musicTags.PARTS.length);
  app.get(tags, async (req) => {
    await boss(req);
    return tagState();
  });
  app.put(tags, async (req) => {
    await boss(req);
    const { on } = z.object({ on: z.boolean() }).strict().parse(req.body);
    await switchTags(on);
    if (on) void sweepTags().catch((err: unknown) => app.log.warn({ err }, "covers and tags could not be looked up"));
    return tagState();
  });
  app.get(`${tags}/finds`, async (req) => {
    await boss(req);
    const q = page.extend({ state: z.enum(["waits", "in", "none"]) }).parse(req.query);
    return findsOf(q.state, q.offset, q.limit);
  });
  app.post(`${tags}/finds/:id/yes`, async (req) => {
    await boss(req);
    await sayYes(list.parse(req.params).id, z.object({ parts: parts.optional() }).strict().parse(req.body ?? {}).parts);
    return tagState();
  });
  app.post(`${tags}/finds/:id/no`, async (req) => {
    await boss(req);
    await sayNo(list.parse(req.params).id);
    return tagState();
  });
  app.post(`${tags}/finds/:id/undo`, async (req) => {
    await boss(req);
    const { album } = await takeBack(list.parse(req.params).id);
    return { ...(await tagState()), album };
  });
  app.post(`${tags}/undo`, async (req) => {
    await boss(req);
    await takeAllBack();
    wake();
    return tagState();
  });
  /* ---- the words of songs: whether they are looked up ---- */
  app.get(`${base}/lyrics`, async (req) => {
    await boss(req);
    return { on: await lyricsOn() };
  });
  app.put(`${base}/lyrics`, async (req) => {
    await boss(req);
    const { on } = z.object({ on: z.boolean() }).strict().parse(req.body);
    await switchLyrics(on);
    return { on };
  });

  app.put(`${base}/notes`, async (req) => {
    const user = await boss(req);
    const { on } = z.object({ on: z.boolean() }).strict().parse(req.body);
    await switchNotes(on);
    return stateOf(user);
  });

  /** What an album may be, by its own names or by those that someone typed. */
  app.get(`${tags}/albums/:id`, async (req) => {
    const user = await boss(req);
    // Hearing how far it is does not count.
    const may = () => {
      if (!allowAsk(user.id)) throw new HttpError(429, "That was often. Wait a few minutes.");
    };
    const said = z.string().max(200).transform((s) => s.trim());
    const { title, artist } = z.object({ title: said.optional(), artist: said.optional() }).parse(req.query);
    return choicesFor(one.parse(req.params).id, title && artist ? { title, artist } : undefined, may);
  });
  app.post(`${tags}/albums/:id`, async (req) => {
    const user = await boss(req);
    if (!allowAsk(user.id)) throw new HttpError(429, "That was often. Wait a few minutes.");
    const o = z.object({ release: z.string().uuid(), parts }).strict().parse(req.body);
    return choose(one.parse(req.params).id, o.release, o.parts);
  });
  /** A found cover to look at. This server fetches it, so that nobody's device asks the outside for it. */
  app.get(`${tags}/picture`, async (req, reply) => {
    await boss(req);
    const { name } = z.object({ name: z.string().regex(musicTags.PICTURE) }).parse(req.query);
    if (!(await tagState()).on) throw notFound();
    const picture = await pictureOf(name, 250);
    if (!picture) throw notFound();
    return reply.header("content-type", picture.type).header("cache-control", "private, max-age=86400").header("x-content-type-options", "nosniff").header("content-security-policy", "default-src 'none'; sandbox").send(picture.body);
  });

  /* ---- playlists ---- */

  const songs = z.array(SONG).max(music.MAX_QUEUE);
  const lists = `${base}/playlists`;
  app.get(lists, async (req) => ({ playlists: await playlistsOf(await byHand(req)) }));
  app.post(lists, async (req) => {
    const user = await byHand(req);
    const o = z.object({ name, songs: songs.default([]) }).strict().parse(req.body);
    return { playlist: await newPlaylist(user, o.name, o.songs) };
  });
  app.get(`${lists}/:id`, async (req) => playlist(await byHand(req), list.parse(req.params).id));
  app.patch(`${lists}/:id`, async (req) => {
    const user = await byHand(req);
    await gate(user, MUSIC);
    await renamePlaylist(user, list.parse(req.params).id, z.object({ name }).strict().parse(req.body).name);
    return { ok: true };
  });
  app.delete(`${lists}/:id`, async (req) => {
    const user = await byHand(req);
    await gate(user, MUSIC);
    await dropPlaylist(user, list.parse(req.params).id);
    return { ok: true };
  });
  app.post(`${lists}/:id/songs`, async (req) => ({ added: await addTo(await byHand(req), list.parse(req.params).id, z.object({ songs: songs.min(1) }).strict().parse(req.body).songs) }));
  const place = z.object({ at: z.number().int().min(0).max(music.MAX_PLAYLIST), song: SONG });
  app.post(`${lists}/:id/take`, async (req) => {
    const user = await byHand(req);
    await gate(user, MUSIC);
    await changeAt(user, list.parse(req.params).id, place.strict().parse(req.body));
    return { ok: true };
  });
  app.post(`${lists}/:id/move`, async (req) => {
    const user = await byHand(req);
    await gate(user, MUSIC);
    await changeAt(user, list.parse(req.params).id, place.extend({ to: z.number().int().min(0).max(music.MAX_PLAYLIST) }).strict().parse(req.body));
    return { ok: true };
  });

  /* ---- what plays ---- */

  const seconds = z.number().min(0).max(1e6);
  const at = z.number().int().min(0).max(music.MAX_QUEUE);
  app.get(`${base}/now`, async (req) => ({ now: await nowOf(await byHand(req)) }));
  app.put(`${base}/now`, async (req) => {
    const user = await byHand(req);
    await gate(user, MUSIC);
    await keepNow(user, z.object({ songs, before: songs.nullable(), at, seconds, repeat: z.enum(music.REPEATS) }).strict().parse(req.body));
    return { ok: true };
  });
  app.patch(`${base}/now`, async (req) => {
    const { user } = await evenLocked(req);
    await gate(user, MUSIC);
    await keepPlace(user, z.object({ song: SONG, at, seconds }).strict().parse(req.body));
    return { ok: true };
  });
  app.post(`${base}/listened`, async (req) => {
    const user = await byHand(req);
    await gate(user, MUSIC);
    const { kind, id } = z.object({ kind: z.enum(["album", "playlist"]), id: z.string().regex(/^[\w-]{1,64}$/) }).strict().parse(req.body);
    await listenedTo(user, kind, id);
    return { ok: true };
  });
}
