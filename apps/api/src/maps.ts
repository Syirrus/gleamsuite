import { PLACE_KINDS, SPORTS, holdsName, kindName, kmBetween, onlyKind, sameName, serves, sportWords, type MapView, type Place, type PlaceKind, type Point, type Route, type TravelBy } from "@gleamsuite/core";
import { config } from "./config";
import { HttpError } from "./util";

/*
 * Maps for searches. Places, routes and the map's own pictures are all fetched by this server, so the services see
 * the server and never the person looking. They run on OpenStreetMap data and are free to use with care: every
 * request says which program it comes from, places and routes are asked for one a second at most, and answers are kept
 * for a while and reused.
 */

const AGENT = "GleamSuite maps";
const TIMEOUT_MS = 8000;
/** More than any answer or piece of map needs. */
const MAX_BYTES = 6 * 1024 * 1024;

async function get(url: string, init: RequestInit = {}): Promise<{ status: number; type: string; body: Buffer }> {
  const res = await fetch(url, { ...init, headers: { "user-agent": AGENT, ...(init.headers as Record<string, string>) }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > MAX_BYTES) throw new Error("too large");
    parts.push(part);
  }
  return { status: res.status, type: res.headers.get("content-type") ?? "", body: Buffer.concat(parts) };
}

/** Keeps the latest answers, so the same question is not asked twice in a row. */
class Recent<T> {
  private kept = new Map<string, { at: number; value: T }>();
  constructor(
    private max: number,
    private ms: number,
  ) {}
  get(key: string): T | undefined {
    const hit = this.kept.get(key);
    return hit && Date.now() - hit.at < this.ms ? hit.value : undefined;
  }
  set(key: string, value: T): T {
    this.kept.delete(key);
    this.kept.set(key, { at: Date.now(), value });
    if (this.kept.size > this.max) this.kept.delete(this.kept.keys().next().value!);
    return value;
  }
}

/** Both the place and the route service ask for at most one request a second from a program, so requests wait their turn. */
const GAP_MS = 1050;
class Line {
  private turn: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  next<T>(run: () => Promise<T>): Promise<T> {
    if (this.waiting >= 16) return Promise.reject(new HttpError(429, "Many maps are being looked up. Try again in a few seconds."));
    this.waiting++;
    const mine = this.turn.then(run).finally(() => this.waiting--);
    const pause = () => new Promise((r) => setTimeout(r, GAP_MS));
    this.turn = mine.then(pause, pause);
    return mine;
  }
}

/* ----------------------------- Places ----------------------------- */

/** How far around a point still counts as near it. */
const NEAR_KM = 40;
/** Looked at first is what is close; only when that gives little, farther out. Shops of one name are spread wider than, say, cafés. */
const AROUND_NAMED = [6, NEAR_KM, 120];
const AROUND_KIND = [2, 12, NEAR_KM, 100];
/** Places for one sport lie far apart, so they are looked for this far at once. */
const SPORT_KM = 60;
/** Beyond this nothing is near any more, whatever it is called. */
const FAR_KM = 170;
/** How well known a place is, from 0 to 1, as the service sees it. The Eiffel Tower has 0.6, a shop nearly nothing. */
const WELL_KNOWN = 0.3;
const ENOUGH = 3;
const MOST_PLACES = 8;

/** One result of the place service (Nominatim), as far as it is used. */
export interface Found {
  osm_type?: unknown;
  osm_id?: unknown;
  lat?: unknown;
  lon?: unknown;
  name?: unknown;
  boundingbox?: unknown;
  address?: Record<string, unknown>;
  /** Its names in every language, and the chain it belongs to. */
  namedetails?: Record<string, unknown> | null;
  extratags?: Record<string, unknown> | null;
  category?: unknown;
  importance?: unknown;
}

/** A place with what only the search itself looks at. */
export interface Spot extends Place {
  sport?: string;
  category?: string;
  country?: string;
  wellKnown?: boolean;
}
const bare = ({ sport: _s, category: _c, country: _l, wellKnown: _w, ...place }: Spot): Place => place;

const text = (v: unknown, cap = 120) => (typeof v === "string" ? v.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, cap) : "");
const number = (v: unknown) => (typeof v === "string" && v.trim() ? Number(v) : typeof v === "number" ? v : NaN);
const onEarth = (lat: number, lon: number) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** A result of the place service as a place, or null when it has no name or no position. It goes by the name that was asked for, when that is one of its own; a playground without one goes by its kind. */
export function toPlace(f: Found, asked = "", kind = ""): Spot | null {
  const [lat, lon] = [number(f.lat), number(f.lon)];
  if (!onEarth(lat, lon)) return null;
  const a = f.address ?? {};
  const street = [text(a.road) || text(a.pedestrian) || text(a.square), text(a.house_number, 20)].filter(Boolean).join(" ");
  const own = [f.name, f.namedetails?.name, f.namedetails?.brand, f.namedetails?.short_name, f.namedetails?.alt_name].map((n) => text(n)).filter(Boolean);
  const name = (asked && own.find((n) => holdsName(n, asked))) || own[0] || kind || street;
  if (!name) return null;
  const town = ["city", "town", "village", "municipality", "county", "state"].map((k) => text(a[k])).find(Boolean) ?? "";
  const address = [...new Set([street, street ? [text(a.postcode, 16), town].filter(Boolean).join(" ") : town, text(a.country)])].filter((part) => part && part !== name).join(", ");
  const [s, n, w, e] = (Array.isArray(f.boundingbox) ? f.boundingbox : []).map(number) as [number, number, number, number];
  // Only for what is larger than a building; a shop is simply a point.
  const large = onEarth(s, w) && onEarth(n, e) && kmBetween({ lat: s, lon: w }, { lat: n, lon: e }) > 0.4;
  const about = text(f.extratags?.cuisine).split(/\s*;\s*/).slice(0, 3).join(", ").replace(/_/g, " ");
  return { id: `${text(f.osm_type, 1).toUpperCase()}${typeof f.osm_id === "number" ? f.osm_id : `${lat},${lon}`}`, name, address, lat, lon, ...(about ? { about } : {}), ...(large ? { box: [w, s, e, n] as Place["box"] } : {}) };
}

/** What the search itself needs to know about a result. */
const withSearch = (place: Spot | null, f: Found): Spot | null =>
  place && { ...place, sport: text(f.extratags?.sport), category: text(f.category, 40), country: text(f.address?.country_code, 2), wellKnown: number(f.importance) >= WELL_KNOWN };
/** A pool in someone's garden is no answer to "a swimming pool near me". */
const open = (f: Found) => !["private", "no"].includes(text(f.extratags?.access));

const TOWNS = ["city", "town", "village", "suburb", "hamlet"];
/**
 * A town is often listed several times: as a municipality, whose middle may lie in the fields, and as the town itself,
 * which is tied to its centre. The one tied to its centre goes first. As a start or an end of a trip, a town also goes
 * before a country or province of the same name: Luxembourg.
 */
export function centred(found: Found[], town: boolean): Found[] {
  const [first] = found;
  const tied = (f: Found) => text(f.extratags?.linked_place);
  if (!first || (town ? TOWNS.includes(tied(first)) : tied(first)) || !(first.boundingbox && toPlace(first)?.box)) return found;
  const at = { lat: number(first.lat), lon: number(first.lon) };
  const better = found.find((f) => TOWNS.includes(tied(f)) && sameName(text(f.name), text(first.name)) && kmBetween(at, { lat: number(f.lat), lon: number(f.lon) }) < 60);
  return better ? [better, ...found.filter((f) => f !== better)] : found;
}

const looked = new Recent<Spot[]>(300, 60 * 60 * 1000);
const placeLine = new Line();

/** Asks the place service: within so many kilometres of a point, or for a town to start from. */
async function look(q: string, lang: string, limit: number, around?: (Point & { km: number; streets: boolean }) | "town", kind = ""): Promise<Spot[]> {
  const url = new URL(`${config.maps.places}/search`);
  for (const [k, v] of Object.entries({ q, format: "jsonv2", addressdetails: "1", namedetails: "1", extratags: "1", limit: String(limit), "accept-language": lang })) url.searchParams.set(k, v);
  if (typeof around === "object") {
    const dy = around.km / 111;
    const dx = around.km / (111 * Math.max(0.05, Math.cos((around.lat * Math.PI) / 180)));
    url.searchParams.set("viewbox", [around.lon - dx, around.lat + dy, around.lon + dx, around.lat - dy].map((n) => n.toFixed(4)).join(","));
    url.searchParams.set("bounded", "1");
    // A shop or museum is wanted, not the street or the house that shares its name.
    if (!around.streets) url.searchParams.set("layer", "poi,railway,natural,manmade");
  }
  const key = `${url.href} ${around === "town"}`;
  const kept = looked.get(key);
  if (kept) return kept;
  const res = await placeLine.next(() => get(url.href)).catch((err) => {
    throw err instanceof HttpError ? err : new HttpError(502, "The map service did not answer");
  });
  if (res.status !== 200) throw new HttpError(502, res.status === 429 || res.status === 403 ? "The map service is not taking requests right now" : `The map service answered with an error (${res.status})`);
  let data: unknown;
  try {
    data = JSON.parse(res.body.toString("utf8"));
  } catch {
    throw new HttpError(502, "The map service sent something unreadable");
  }
  return looked.set(key, centred(Array.isArray(data) ? (data as Found[]) : [], around === "town").filter((f) => !kind || open(f)).map((f) => withSearch(toPlace(f, kind ? "" : q.split(",")[0], kind), f)).filter((p) => p !== null));
}

/** Two entries for one spot, such as a shop and the building it is in, count once. */
function eachOnce<T extends Place>(places: T[]): T[] {
  const out: T[] = [];
  for (const p of places) if (!out.some((o) => o.id === p.id || (sameName(o.name, p.name) && kmBetween(o, p) < 0.08))) out.push(p);
  return out;
}

/** The nearest first, each with its distance; only those that can be called near. */
export function nearest<T extends Place>(places: T[], from: Point, within = NEAR_KM, max = MOST_PLACES): T[] {
  return eachOnce(places)
    .map((p) => ({ ...p, km: Math.round(kmBetween(from, p) * 1000) / 1000 }))
    .filter((p) => p.km <= within)
    .sort((a, b) => a.km - b.km)
    .slice(0, max);
}

/** Without a place to look around, the best match, and others of the very same name close to it: a chain's shops in the town named. */
export function bestMatch<T extends Place>(places: T[]): T[] {
  const [first, ...rest] = eachOnce(places);
  if (!first) return [];
  return [first, ...rest.filter((p) => sameName(p.name, first.name) && !first.box && kmBetween(first, p) <= NEAR_KM)].slice(0, MOST_PLACES);
}

/** Whether everything lies in one spot, as a square does with the tram stop, the car park and the shop named after it. */
export const oneSpot = (places: Place[]) => places.every((p) => kmBetween(places[0]!, p) < 0.5);

/** Whether the results are many shops of one name rather than one place. */
export function isChain(places: Place[]): boolean {
  const same = places.filter((p) => sameName(p.name, places[0]!.name));
  return same.length >= 3 && !places[0]!.box && !oneSpot(same);
}

export interface PlacesAsk {
  of: string;
  kind?: PlaceKind;
  /** A place by name, or the person's own rough position. */
  near?: string | Point;
  /** The words of the search itself, which may say what kind of food is wanted when `of` does not. They stay here. */
  hint?: string;
  /** Other words for something that is none of the kinds. */
  also?: string[];
  /** One particular place is wanted, as the end of a route or a town to start from. */
  one?: boolean;
  lang?: string;
}

/** The country around a point, as two letters: it tells which languages the names there are in. Empty when unknown. */
async function countryAt(at: Point, lang: string): Promise<string> {
  const q = `${at.lat.toFixed(1)},${at.lon.toFixed(1)}`;
  const kept = countries.get(q);
  if (kept !== undefined) return kept;
  const url = `${config.maps.places}/reverse?${new URLSearchParams({ lat: at.lat.toFixed(2), lon: at.lon.toFixed(2), zoom: "3", format: "jsonv2", "accept-language": lang })}`;
  try {
    const res = await placeLine.next(() => get(url));
    return countries.set(q, text((JSON.parse(res.body.toString("utf8")) as Found).address?.country_code, 2));
  } catch {
    return "";
  }
}
const countries = new Recent<string>(200, 24 * 60 * 60 * 1000);

/** Of the places found by a word in their name, those marked with the sport; a marked ladder in a park is no climbing hall. */
export function forSport(found: Spot[], marked: string): Spot[] {
  const sports = marked.split(" ");
  return found.filter((p) => (p.sport ?? "").split(/\s*;\s*/).some((s) => sports.includes(s)));
}
/** What people go to, unlike a street, a bus stop or a car park named after it. */
const VISITED = ["leisure", "amenity", "shop", "tourism", "club", "sport", "craft", "office", "healthcare", "natural", "historic"];

/** Looks up what a search wants on its map. Null when nothing fitting was found: never something far off instead. */
export async function findPlaces(ask: PlacesAsk): Promise<MapView | null> {
  const found = await find(ask);
  return found?.places.length ? { ...found, places: found.places.map(bare) } : null;
}

async function find(ask: PlacesAsk): Promise<MapView | null> {
  const lang = ask.lang ?? "en";
  const { kind } = ask;
  const title = ask.of;
  let from: MapView["from"];
  let country = "";
  if (typeof ask.near === "string" && ask.near) {
    const [spot] = await look(ask.near, lang, 4, "town");
    if (spot) from = { lat: spot.lat, lon: spot.lon, label: spot.name };
    country = spot?.country ?? "";
  } else if (ask.near) from = { ...(ask.near as Point), label: "", me: true };
  if (!from) {
    // The area named could not be found: it may still help as part of the words.
    const places = bestMatch(await look([ask.of, ask.near].filter(Boolean).join(", "), lang, 12, ask.one ? "town" : undefined));
    return { title, places: ask.one ? places.slice(0, 1) : places };
  }
  const at = { lat: from.lat, lon: from.lon };
  const away = <T extends Place>(p: T): T => ({ ...p, km: Math.round(kmBetween(at, p) * 1000) / 1000 });
  const around = async (q: string, steps: number[], fits: (p: Spot) => boolean = () => true, streets = true, kindly = "") => {
    let places: Spot[] = [];
    for (const km of steps) {
      const found = (await look(q, lang, 40, { ...at, km, streets }, kindly)).filter(fits);
      places = nearest(found, at, FAR_KM);
      // One square, not a list of its stops: the service names the square itself first.
      if (!kind && places.length > 1 && oneSpot(places)) return nearest(found.slice(0, 1), at, FAR_KM);
      if (places.length >= ENOUGH || (places.length && km >= NEAR_KM)) break;
    }
    return places;
  };
  /** Everything with one of these words in its name; close by once more when there is more than one answer holds. */
  const byWords = async (words: string[]) => {
    const all: Spot[] = [];
    for (const word of words) {
      const wide = await look(word, lang, 40, { ...at, km: SPORT_KM, streets: false });
      all.push(...wide, ...(wide.length >= 40 ? await look(word, lang, 40, { ...at, km: 10, streets: false }) : []));
    }
    return all.filter((p) => VISITED.includes(p.category ?? ""));
  };
  const ofKind = async (fits?: (p: Spot) => boolean): Promise<Spot[]> => {
    if (!kind) return [];
    const sport = SPORTS[kind];
    if (sport) return nearest(forSport(await byWords(sportWords(kind, country || (await countryAt(at, lang)))), sport.marked), at, FAR_KM);
    return around(`[${PLACE_KINDS[kind][0].replace(":", "=")}]`, AROUND_KIND, fits, true, kindName(kind));
  };
  if (kind && onlyKind(ask.of, kind)) {
    const food = ask.hint && ["restaurant", "fast_food"].includes(kind) ? await ofKind((p) => serves(p.about, ask.hint!)) : [];
    return { title, places: food.length ? food : await ofKind(), from };
  }
  const withTown = ask.of.includes(",");
  // The end of a route, or a place given with its town, is one particular place wherever it is: the way from Utrecht to
  // the Eiffel Tower. A name many places share is a chain, and then the nearest one is meant; and a place far away that
  // nobody knows only happens to have that name.
  if ((ask.one && !kind) || withTown) {
    const found = eachOnce(await look(ask.of, lang, 10, "town"));
    const [first] = found;
    if (first && !isChain(found) && (withTown || first.wellKnown || kmBetween(at, first) <= NEAR_KM)) return { title, places: [away(first)], from };
  }
  // Around a point only the name itself counts: "McDonald's, Utrecht" near Utrecht.
  const name = ask.of.split(",")[0]!.trim() || ask.of;
  const near = await around(name, AROUND_NAMED, (p) => holdsName(p.name, name), !kind);
  if (near.length) {
    const exact = near.filter((p) => sameName(p.name, name));
    return { title, places: exact.length ? exact : near, from };
  }
  if (!kind) {
    const others = ask.also?.length ? nearest(await byWords(ask.also), at, FAR_KM) : [];
    if (others.length) return { title, places: others, from };
    // "How far is the Eiffel Tower from me?": far away, but known to everyone.
    const [far] = bestMatch(await look(ask.of, lang, 5));
    return { title, places: far?.wellKnown ? [away(far)] : [], from };
  }
  // "Italian restaurant": of the restaurants, those that serve it; otherwise simply the nearest ones.
  const fitting = await ofKind((p) => serves(p.about, ask.of));
  if (fitting.length) return { title, places: fitting, from };
  return { title, places: await ofKind(), from, anyOfKind: kind };
}

/* ----------------------------- Routes ----------------------------- */

const COSTING: Record<TravelBy, string> = { car: "auto", bike: "bicycle", walk: "pedestrian" };
const ROUTE_LANGS: Record<string, string> = { en: "en-US", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT", pt: "pt-PT", nl: "nl-NL", pl: "pl-PL", sv: "sv-SE", da: "da-DK", cs: "cs-CZ", uk: "uk-UA", ru: "ru-RU", ja: "ja-JP" };
const driven = new Recent<Omit<Route, "to">>(200, 30 * 60 * 1000);

const routeLine = new Line();

interface Trip {
  error_code?: number;
  trip?: { summary?: { length?: number; time?: number }; legs?: { shape?: string; maneuvers?: { instruction?: string; length?: number }[] }[] };
}

/** A route out of the service's answer, or a reason a person understands. */
export function toRoute(data: Trip, by: TravelBy): Omit<Route, "to"> {
  const leg = data.trip?.legs?.[0];
  const { length, time } = data.trip?.summary ?? {};
  if (!leg?.shape || typeof length !== "number" || typeof time !== "number") {
    // 154: farther than the service plans for this way of travelling.
    if (data.error_code === 154) throw new HttpError(422, by === "walk" ? "That is too far to walk" : by === "bike" ? "That is too far to cycle" : "That is too far for a route");
    throw new HttpError(422, by === "car" ? "No way by road was found" : "No way there was found");
  }
  const steps = (leg.maneuvers ?? []).slice(0, 200).map((m) => ({ text: text(m.instruction, 300), km: typeof m.length === "number" ? m.length : 0 })).filter((s) => s.text);
  return { by, km: length, minutes: time / 60, shape: leg.shape, steps };
}

export async function findRoute(from: Point, to: Point, by: TravelBy, lang = "en"): Promise<Omit<Route, "to">> {
  const at = (p: Point) => ({ lat: Number(p.lat.toFixed(5)), lon: Number(p.lon.toFixed(5)) });
  const body = JSON.stringify({ locations: [at(from), at(to)], costing: COSTING[by], units: "kilometers", language: ROUTE_LANGS[lang] ?? "en-US" });
  const kept = driven.get(body);
  if (kept) return kept;
  const res = await routeLine.next(() => get(`${config.maps.routes}/route`, { method: "POST", headers: { "content-type": "application/json" }, body })).catch((err) => {
    throw err instanceof HttpError ? err : new HttpError(502, "The route service did not answer");
  });
  let data: Trip;
  try {
    data = JSON.parse(res.body.toString("utf8")) as Trip;
  } catch {
    throw new HttpError(502, "The route service is busy. Try again in a moment.");
  }
  return driven.set(body, toRoute(data, by));
}

/* ----------------------------- The map's own pictures ----------------------------- */

export const MAP_STYLES = { light: "liberty", dark: "dark" } as const;
/** Stands for this server's address in a style; the page puts its own in, since a map needs whole addresses. */
export const MAP_BASE = "{gleamsuite}/api/ai/map/";

const styles = new Recent<string>(4, 60 * 60 * 1000);

/** A map style with every address in it pointed at this server. */
export async function mapStyle(theme: keyof typeof MAP_STYLES): Promise<string> {
  const kept = styles.get(theme);
  if (kept) return kept;
  const load = async (path: string) => {
    const res = await get(`${config.maps.tiles}/${path}`).catch(() => null);
    if (res?.status !== 200) throw new HttpError(502, "The map could not be loaded");
    return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
  };
  const style = await load(`styles/${MAP_STYLES[theme]}`);
  // What each source holds is described in a file of its own; put in here, the page has everything at once.
  const sources = (style.sources ?? {}) as Record<string, { url?: string }>;
  for (const [name, source] of Object.entries(sources)) {
    if (!source.url?.startsWith(`${config.maps.tiles}/`)) continue;
    const { url, ...rest } = source;
    const { tiles, minzoom, maxzoom, bounds, attribution } = await load(url.slice(config.maps.tiles.length + 1));
    sources[name] = JSON.parse(JSON.stringify({ ...rest, tiles, minzoom, maxzoom, bounds, attribution })) as { url?: string };
  }
  return styles.set(theme, JSON.stringify(style).replaceAll(`${config.maps.tiles}/`, MAP_BASE));
}

/** The only things fetched from the map service: pieces of map, letters and small signs. */
const PIECE = /^(?:planet\/[\w-]+\/\d{1,2}\/\d{1,7}\/\d{1,7}\.pbf|natural_earth\/\w+\/\d{1,2}\/\d{1,7}\/\d{1,7}\.png|fonts\/[\w ,-]{1,120}\/\d{1,5}-\d{1,5}\.pbf|sprites\/[\w-]+\/[\w-]+(?:@2x)?\.(?:json|png))$/;
export const isMapPiece = (path: string) => PIECE.test(path);

export async function mapPiece(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (!isMapPiece(path)) throw new HttpError(404, "Not found");
  const res = await get(`${config.maps.tiles}/${path.split("/").map(encodeURIComponent).join("/")}`).catch(() => {
    throw new HttpError(502, "The map could not be loaded");
  });
  // Open sea and other empty places have no piece at all.
  if (res.status === 204 || res.status === 404) return null;
  if (res.status !== 200) throw new HttpError(502, "The map could not be loaded");
  const type = path.endsWith(".png") ? "image/png" : path.endsWith(".json") ? "application/json" : "application/x-protobuf";
  return { type, body: res.body };
}
