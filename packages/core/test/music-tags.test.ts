import { describe, expect, it } from "vitest";
import { alike, asksFor, changesOf, fitOf, onlyParts, partsOf, plainName, together, type Release, type TagAlbum, type TagSong } from "../src/music-tags";

const NAMES = ["", "Harbour", "Undertow", "Letting Go", "Corona", "Echoes", "Headlong", "Lamplight", "Demon"];
const song = (n: number, o: Partial<TagSong> = {}): TagSong => ({ id: `s${n}`, name: `0${n}`, as: `s${n}`, seconds: 200 + n * 10, title: NAMES[n]!, artist: "Nine Inch Nails", album: "The Slip", album_artist: "", disc: null, track: n, year: 2008, genre: "Rock", ...o });
const album = (songs: TagSong[], o: Partial<TagAlbum> = {}): TagAlbum => ({ id: "a", mark: "m", title: "The Slip", artist: "Nine Inch Nails", cover: null, folder: "Nine Inch Nails/The Slip", songs, ...o });
const release = (n = 4, o: Partial<Release> = {}): Release => ({
  id: "r", group: "g", title: "The Slip", artist: "Nine Inch Nails", year: 2008, genre: "Industrial rock", front: true, discs: 1,
  tracks: Array.from({ length: n }, (_, i) => ({ disc: 1, track: i + 1, title: NAMES[i + 1]!, artist: "Nine Inch Nails", seconds: 210 + i * 10 })), ...o,
});
const some = [1, 2, 3, 4];

describe("names", () => {
  it("are the same without what an edition adds", () => {
    expect(plainName("The Slip (Deluxe Edition) [2008]")).toBe("The Slip");
    expect(plainName("(What's the Story) Morning Glory?")).toBe("(What's the Story) Morning Glory?");
    expect(alike("Like a virgin", "Like a Virgin (Remastered 2001)")).toBe(1);
    expect(alike("Télépopmusik", "Telepopmusik")).toBe(1);
    expect(alike("Simon & Garfunkel", "Simon and Garfunkel")).toBe(1);
    expect(alike("Now 41", "Now 42")).toBeLessThanOrEqual(0.5);
    expect(alike("Anyway (Live)", "Anyway")).toBeLessThan(0.85);
    expect(alike("愛", "愛")).toBe(1);
  });
  it("to ask for come from the tags, or from the folders", () => {
    expect(asksFor(album(some.map((n) => song(n)), { title: "The Slip (Deluxe Edition)" }))).toEqual([{ title: "The Slip", artist: "Nine Inch Nails" }]);
    const none = some.map((n) => song(n, { artist: "", album: "" }));
    expect(asksFor(album(none, { artist: null, folder: "Music/Nine Inch Nails - 2008 - The Slip [FLAC]" }))).toEqual([{ title: "The Slip", artist: "Nine Inch Nails" }]);
    expect(asksFor(album(none, { artist: null, folder: "Nine Inch Nails/(2008) The Slip" }))).toEqual([{ title: "The Slip", artist: "Nine Inch Nails" }]);
    expect(asksFor(album(none, { artist: null, folder: "Music/Mixed" }))).toEqual([]);
    // Folders may be named after people. What the tags say is enough.
    expect(asksFor(album(some.map((n) => song(n)), { folder: "Rips from Anna Meyer/Demos 1998" }))).toEqual([{ title: "The Slip", artist: "Nine Inch Nails" }]);
  });
});

describe("whether it is this album", () => {
  it("is beyond doubt when names, songs and lengths fit, also of a part of it", () => {
    expect(fitOf(album(some.map((n) => song(n))), release())).toMatchObject({ part: 1, sure: true });
    expect(fitOf(album([song(2), song(3)]), release(8))).toMatchObject({ part: 1, sure: true });
  });
  it("is not when the lengths say something else, such as those of a concert", () => {
    expect(fitOf(album(some.map((n) => song(n, { seconds: 300 + n * 20 }))), release())).toMatchObject({ part: 0, sure: false });
    // Two songs, and nobody knows how long they are.
    expect(fitOf(album([song(2, { seconds: 0 }), song(3, { seconds: 0 })]), release()).sure).toBe(false);
  });
  it("is not when half of the songs are not on it, or another band has an album of that name", () => {
    expect(fitOf(album([...some.map((n) => song(n)), song(5, { title: "Else", track: 9 }), song(6, { title: "Other", track: 10 })]), release()).sure).toBe(false);
    expect(fitOf(album(some.map((n) => song(n))), release(4, { artist: "The Slip Trio" })).sure).toBe(false);
  });
  it("knows files without tags by their place and length", () => {
    const songs = some.map((n) => song(n, { title: `Track 0${n}`, artist: "", album: "" }));
    expect(fitOf(album(songs, { artist: null }), release())).toMatchObject({ part: 1, sure: true });
    expect(fitOf(album(songs.map((s) => ({ ...s, seconds: s.seconds + 5 })), { artist: null }), release()).part).toBe(0);
  });
  it("gives each track to one song only", () => {
    const { pairs } = fitOf(album([song(1), song(2, { title: "Harbour" })]), release());
    expect([...pairs]).toEqual([["s1", release().tracks[0]]]);
  });
});

describe("a very large album", () => {
  it("does not keep the server busy", () => {
    const long = (n: number, end = "") => `The very long name of a movement in an opera that never ends, with all that is sung in it, and a number to it ${n % 7}${end}`;
    const songs = Array.from({ length: 400 }, (_, i) => song(1, { id: `s${i}`, as: `s${i}`, seconds: 0, track: i + 1, title: long(i, "x") }));
    const tracks = Array.from({ length: 1_000 }, (_, i) => ({ disc: 1, track: i + 1, title: long(i), artist: "A", seconds: null }));
    const begun = performance.now();
    expect(fitOf(album(songs), release(0, { tracks })).part).toBeGreaterThan(0.9);
    expect(performance.now() - begun).toBeLessThan(4_000);
  });
});
describe("what changes", () => {
  it("fills in what is missing and leaves the rest alone", () => {
    const a = album(some.map((n) => song(n, { year: null, genre: n === 1 ? "Rock" : "", track: n === 2 ? null : n })));
    const { fill, ask } = changesOf(a, release(), fitOf(a, release()).pairs);
    expect(ask).toEqual([]);
    expect(fill[0]).toEqual({ id: "s1", fix: { year: [null, 2008] } });
    expect(fill[1]).toEqual({ id: "s2", fix: { year: [null, 2008], genre: ["", "Industrial rock"], track: [null, 2] } });
    // Whose album it is was known: saying it would take the album out of its place.
    expect(fill.every((f) => !f.fix.album_artist)).toBe(true);
  });
  it("asks before it takes the place of a tag, and says little about capital letters", () => {
    const a = album([song(1, { title: "harbour" }), song(2, { title: "Xqz", raw: { ...song(2), title: "from the file" } }), song(3)], { title: "Slip" });
    const { fill, ask, fine } = changesOf(a, release(), new Map(some.map((n) => [`s${n}`, release().tracks[n - 1]!])));
    expect(fill).toEqual([]);
    expect(ask).toEqual([{ id: "s2", fix: { title: ["from the file", "Undertow"] } }]);
    expect(fine[0]).toMatchObject({ id: "s1", fix: { title: ["harbour", "Harbour"], genre: ["Rock", "Industrial rock"] } });
  });
  it("gives files without tags all of theirs, and a second copy the same", () => {
    const songs = [song(1, { title: "Track 01", artist: "", album: "", year: null, genre: "" }), song(5, { as: "s1", title: "Track 01", artist: "", album: "", year: null, genre: "", track: 1 })];
    const a = album(songs, { artist: null, title: "Folder" });
    const { fill } = changesOf(a, release(), new Map([["s1", release().tracks[0]!]]));
    expect(fill.map((f) => f.id)).toEqual(["s1", "s5"]);
    expect(fill[1]!.fix).toMatchObject({ title: ["Track 01", "Harbour"], artist: ["", "Nine Inch Nails"], album: ["", "The Slip"], album_artist: ["", "Nine Inch Nails"] });
    expect(partsOf(a, fill)).toEqual([
      { part: "album", songs: 1, rows: [["", "The Slip"]] },
      { part: "artist", songs: 1, rows: [["", "Nine Inch Nails"]] },
      { part: "year", songs: 1, rows: [["", "2008"]] },
      { part: "genre", songs: 1, rows: [["", "Industrial rock"]] },
      { part: "titles", songs: 1, rows: [["Track 01", "Harbour"]] },
    ]);
  });
  it("asks when the album is under another artist, and leaves guests alone", () => {
    const a = album([song(1, { artist: "NIN Tribute" }), song(2, { artist: "Somebody Else" })], { artist: "NIN Tribute" });
    const { ask } = changesOf(a, release(), new Map([["s1", release().tracks[0]!], ["s2", release().tracks[1]!]]));
    expect(ask).toEqual([
      { id: "s1", fix: { album_artist: ["", "Nine Inch Nails"], artist: ["NIN Tribute", "Nine Inch Nails"] } },
      { id: "s2", fix: { album_artist: ["", "Nine Inch Nails"] } },
    ]);
  });
  it("can be taken in parts, and one after another", () => {
    const all = [{ id: "s1", fix: { year: [null, 2008] as [null, number], title: ["a", "b"] as [string, string] } }];
    expect(onlyParts(all, ["year"])).toEqual([{ id: "s1", fix: { year: [null, 2008] } }]);
    expect(onlyParts(all, ["cover"])).toEqual([]);
    expect(together([all, [{ id: "s1", fix: { title: ["a", "c"] } }]])).toEqual([{ id: "s1", fix: { year: [null, 2008], title: ["a", "c"] } }]);
  });
});
