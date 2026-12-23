import { describe, expect, it } from "vitest";
import { bestMatch, centred, forSport, isChain, isMapPiece, nearest, toPlace, toRoute, type Found } from "../src/maps";

const at = { lat: 52.37, lon: 4.89 };
const around = (lat: number, lon: number, by = 0.00005) => [lat - by, lat + by, lon - by, lon + by].map(String);
const shop = (id: number, lat: number, lon: number, more: Partial<Found> = {}): Found => ({
  osm_type: "node",
  osm_id: id,
  name: "McDonald's",
  lat: String(lat),
  lon: String(lon),
  boundingbox: around(lat, lon),
  address: { amenity: "McDonald's", house_number: "92", road: "Damrak", city: "Amsterdam", municipality: "Amsterdam", postcode: "1012 LP", country: "Netherlands" },
  ...more,
});
const places = (...f: Found[]) => f.map((x) => toPlace(x)!);

describe("places", () => {
  it("reads a result", () => {
    expect(toPlace(shop(1, 52.3738, 4.8936))).toEqual({ id: "N1", name: "McDonald's", address: "Damrak 92, 1012 LP Amsterdam, Netherlands", lat: 52.3738, lon: 4.8936 });
    expect(toPlace({ osm_type: "relation", osm_id: 2, name: "Utrecht", lat: "52.09", lon: "5.1", boundingbox: ["52.02", "52.14", "4.97", "5.19"], address: { city: "Utrecht", country: "Netherlands" } })).toEqual({ id: "R2", name: "Utrecht", address: "Netherlands", lat: 52.09, lon: 5.1, box: [4.97, 52.02, 5.19, 52.14] });
    expect(toPlace(shop(3, 52, 4, { name: "" }))).toMatchObject({ name: "Damrak 92", address: "1012 LP Amsterdam, Netherlands" });
  });
  it("goes by the name that was asked for", () => {
    const square = shop(1, 52.358, 4.881, { name: "Museum Square", namedetails: { name: "Museumplein", "name:en": "Museum Square" } });
    expect(toPlace(square, "Museumplein")!.name).toBe("Museumplein");
    expect(toPlace(square, "Museum Square")!.name).toBe("Museum Square");
    expect(toPlace(square, "something else")!.name).toBe("Museum Square");
    expect(toPlace(shop(2, 52, 4, { name: "Leidseplein", namedetails: { name: "Leidseplein", brand: "McDonald's" } }), "mcdonalds")!.name).toBe("McDonald's");
  });
  it("skips what has no name or no position", () => {
    for (const bad of [{}, { name: "x" }, { name: "x", lat: "", lon: "" }, { name: "x", lat: "152", lon: "4" }, { lat: "52", lon: "4", address: {} }, { name: "x", lat: null, lon: "4" }]) expect(toPlace(bad)).toBe(null);
  });
  it("puts the nearest first, once each, and leaves out the far ones", () => {
    const found = nearest(places(shop(1, 52.4, 4.9), shop(2, 52.3738, 4.8936), shop(3, 52.37381, 4.89361), shop(4, 42.94, -74.18)), at);
    expect(found.map((p) => p.id)).toEqual(["N2", "N1"]);
    expect(found[0]!.km).toBeCloseTo(0.488, 2);
  });
  it("without a place to look around, keeps the best match and its namesakes close by", () => {
    expect(bestMatch(places(shop(1, 52.3738, 4.8936), shop(2, 52.3666, 4.8934), shop(3, 42.94, -74.18), shop(4, 52.38, 4.9, { name: "Hotel McDonald" }))).map((p) => p.id)).toEqual(["N1", "N2"]);
    expect(bestMatch([])).toEqual([]);
  });
  it("starts from the middle of a town", () => {
    const area = (id: number, lat: number, lon: number, linked: string, name = "Utrecht"): Found => shop(id, lat, lon, { name, boundingbox: around(lat, lon, 0.1), extratags: linked ? { linked_place: linked } : null });
    const ids = (f: Found[]) => f.map((x) => x.osm_id);
    const utrecht = [area(1, 52.0842, 5.0988, ""), area(2, 52.0907, 5.1216, "city"), area(3, 52.0486, 5.1784, "state")];
    expect(ids(centred(utrecht, false))).toEqual([2, 1, 3]);
    expect(ids(centred(utrecht, true))).toEqual([2, 1, 3]);
    const luxembourg = [area(1, 49.8159, 6.1297, "country", "Luxembourg"), area(2, 49.6113, 6.1298, "city", "Luxembourg")];
    expect(ids(centred(luxembourg, false))).toEqual([1, 2]);
    expect(ids(centred(luxembourg, true))).toEqual([2, 1]);
    // A town of that name elsewhere, or a shop, changes nothing.
    expect(ids(centred([area(1, 48.8589, 2.32, "", "Paris"), area(2, 33.66, -95.55, "town", "Paris")], true))).toEqual([1, 2]);
    expect(ids(centred([shop(1, 52, 4), shop(2, 52.01, 4, { extratags: { linked_place: "town" } })], true))).toEqual([1, 2]);
    expect(centred([], true)).toEqual([]);
  });
  it("keeps only what is marked with the sport", () => {
    const spots = [["Bloc House", "climbing"], ["Climbing Ladder", "fitness"], ["Bloc G", ""], ["Hall", "tennis;climbing"]].map(([name, sport], i) => ({ id: `N${i}`, name: name!, address: "", lat: 49, lon: 6, sport }));
    expect(forSport(spots, "climbing bouldering").map((p) => p.name)).toEqual(["Bloc House", "Hall"]);
  });
  it("names a place without a name by its kind", () => {
    expect(toPlace(shop(1, 52, 4, { name: "" }), "", "Playground")).toMatchObject({ name: "Playground", address: "Damrak 92, 1012 LP Amsterdam, Netherlands" });
  });
  it("tells a chain from one place", () => {
    expect(isChain(places(shop(1, 52.3738, 4.8936), shop(2, 40, -74), shop(3, 42.94, -74.18)))).toBe(true);
    expect(isChain(places(shop(1, 48.858, 2.294, { name: "Eiffel Tower" }), shop(2, 48.859, 2.3, { name: "Eiffel Tower Hotel" }), shop(3, 36.1, -115.1, { name: "Eiffel Tower" })))).toBe(false);
    expect(isChain([])).toBe(false);
    // A square with its stop and its car park.
    expect(isChain(places(shop(1, 52.3581, 4.881), shop(2, 52.3591, 4.883), shop(3, 52.357, 4.882)))).toBe(false);
  });
});

describe("routes", () => {
  it("reads a route", () => {
    expect(toRoute({ trip: { summary: { length: 6.8, time: 960 }, legs: [{ shape: "abc", maneuvers: [{ instruction: "Turn left.", length: 0.2 }, { length: 1 }] }] } }, "car")).toEqual({ by: "car", km: 6.8, minutes: 16, shape: "abc", steps: [{ text: "Turn left.", km: 0.2 }] });
  });
  it("says why there is none", () => {
    expect(() => toRoute({ error_code: 154 }, "walk")).toThrow("too far to walk");
    expect(() => toRoute({ error_code: 442 }, "car")).toThrow("No way by road");
  });
});

it("fetches only pieces of map", () => {
  for (const ok of ["planet/20261216_001001_pt/14/8414/5384.pbf", "fonts/Noto Sans Regular/0-255.pbf", "sprites/ofm_f384/ofm@2x.png", "sprites/ofm_f384/ofm.json", "natural_earth/ne2sr/3/4/2.png"]) expect(isMapPiece(ok)).toBe(true);
  for (const no of ["", "planet", "styles/dark", "../secret", "planet/../../x/1/1/1.pbf", "fonts/a/../0-255.pbf", "https://example.com/1/1/1.pbf", "sprites/a/b.svg"]) expect(isMapPiece(no)).toBe(false);
});
