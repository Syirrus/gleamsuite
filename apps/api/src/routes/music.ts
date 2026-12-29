import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { MUSIC, music, type User } from "@gleamsuite/core";
import { isLocked, personEvenLocked } from "../auth";
import { gate } from "../addons";
import { addTo, albumOf, albumRun, changeAt, chooseCopy, dropPlaylist, keepNow, keepPlace, listenedTo, musicAsk, musicFile, newPlaylist, nowOf, playlist, playlistsOf, recentOf, renamePlaylist, waitsToPlay } from "../music";
import { HttpError, rateLimiter } from "../util";
import { byHand } from "./addons";

const allowLook = rateLimiter(10, 10 * 60_000);
const allowSearch = rateLimiter(300, 60_000);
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
async function evenLocked(req: FastifyRequest, what?: { song?: string; cover?: string }): Promise<User> {
  const who = await personEvenLocked(req);
  if (!who) throw new HttpError(401, "Sign in to continue");
  if (who.locked && what && !(await waitsToPlay(who.user, what))) throw isLocked();
  return who.user;
}

export async function musicRoutes(app: FastifyInstance) {
  const base = `/addons/${MUSIC}`;

  app.get(`${base}/state`, async (req) => musicAsk<music.MusicState>(await byHand(req), "GET", "/state"));
  app.post(`${base}/look`, async (req) => {
    const user = await byHand(req);
    if (!allowLook(user.id)) throw new HttpError(429, "That was often. Wait a few minutes.");
    return musicAsk<music.MusicState>(user, "POST", "/look");
  });
  /** The first screen. */
  app.get(`${base}/home`, async (req): Promise<{ state: music.MusicState; recent: music.Recent[]; fresh: music.Album[] }> => {
    const user = await byHand(req);
    const [state, recent, fresh] = await Promise.all([musicAsk<music.MusicState>(user, "GET", "/state"), recentOf(user), musicAsk<music.MusicList<music.Album>>(user, "GET", "/albums?sort=new&limit=30")]);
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
    const user = await evenLocked(req, { song: id });
    return musicFile(user, `/songs/${one.parse(req.params).id}/file`, req, reply);
  });
  app.get(`${base}/covers/:id/:size`, async (req, reply) => {
    const user = await evenLocked(req, { cover: (req.params as { id: string }).id });
    const { id, size } = one.extend({ size: z.enum(["s", "m", "l"]) }).parse(req.params);
    return musicFile(user, `/covers/${id}/${size}`, req, reply);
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
    const user = await evenLocked(req);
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
