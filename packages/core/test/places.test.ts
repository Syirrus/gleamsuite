import { expect, it } from "vitest";
import { agentTools, asksWhere, buildAgentSystem, distance, duration, holdsName, kindOf, kmBetween, mapAsk, mapNote, mapToKeep, mediaSubject, milesIn, nearMeAsk, onlyKind, PLACE_KINDS, routeLine, sameName, serves, SPORTS, sportWords, type MapView } from "../src/index";

const ask = (args: Record<string, unknown>) => mapAsk(args, mediaSubject);
const map: MapView = {
  title: "McDonald's",
  from: { lat: 52.37, lon: 4.89, label: "", me: true },
  places: [{ id: "N1", name: "McDonald's", address: "Muntplein 9, Amsterdam", lat: 52.3667, lon: 4.8935, km: 0.44 }],
  route: { by: "walk", to: "N1", km: 0.6, minutes: 7.4, shape: "x", steps: [] },
};

it("distances and times read the way people say them", () => {
  expect([0.004, 0.447, 0.996, 3.21, 48.2].map((k) => distance(k))).toEqual(["0 m", "450 m", "1.0 km", "3.2 km", "48 km"]);
  expect([0.1, 3.21, 48.2].map((k) => distance(k, true))).toEqual(["350 ft", "2.0 mi", "30 mi"]);
  expect([0.2, 7.4, 60, 65].map(duration)).toEqual(["1 min", "7 min", "1 h", "1 h 5 min"]);
  expect(kmBetween({ lat: 52.3791, lon: 4.9003 }, { lat: 52.358, lon: 4.881 })).toBeCloseTo(2.69, 1);
});

it("miles only where roads are measured in them", () => {
  expect(["America/New_York", "America/Indiana/Knox", "Pacific/Honolulu", "Europe/London"].map(milesIn)).toEqual([true, true, true, true]);
  expect(["Europe/Amsterdam", "Europe/Luxembourg", "America/Toronto", "America/Sao_Paulo", "Asia/Tokyo", ""].map(milesIn)).toEqual([false, false, false, false, false, false]);
});

it("a route's line comes out of its compact form", () => {
  // The worked example of the format, at six decimals instead of five.
  expect(routeLine("_p~iF~ps|U_ulLnnqC").map((p) => p.map((n) => +(n * 10).toFixed(3)))).toEqual([[-120.2, 38.5], [-120.95, 40.7]]);
  expect(routeLine("")).toEqual([]);
});

it("knows a kind of place from one brand or sort of it", () => {
  for (const [of, kind] of [["pharmacy", "pharmacy"], ["nearest pharmacies", "pharmacy"], ["gas station", "fuel"], ["train stations", "train_station"], ["coffee shops nearby", "cafe"]] as const) expect(onlyKind(of, kind)).toBe(true);
  for (const [of, kind] of [["McDonald's", "fast_food"], ["Italian restaurant", "restaurant"], ["Albert Heijn", "supermarket"], ["apotheek", "pharmacy"]] as const) expect(onlyKind(of, kind)).toBe(false);
});

it("recognises a kind of place without being told", () => {
  for (const [of, kind] of [["rock climbing", "climbing"], ["rock climbing place", "climbing"], ["indoor bouldering gym", "climbing"], ["gym", "gym"], ["swimming pool", "swimming_pool"], ["public toilets", "toilets"], ["go-karting", "karting"], ["cash machine", "atm"], ["petrol station", "fuel"], ["skate park", "skatepark"], ["barber", "hairdresser"]] as const) expect([of, kindOf(of)]).toEqual([of, kind]);
  for (const of of ["McDonald's", "Eiffel Tower", "Italian restaurant", "Luxembourg", "place", "good places nearby", ""]) expect([of, kindOf(of)]).toEqual([of, undefined]);
  // A kind of place without an area is meant near the person; one place by name is not.
  expect(ask({ map_of: "rock climbing" })).toEqual({ of: "rock climbing", near: "me", kind: "climbing" });
  expect(ask({ map_of: "Eiffel Tower" })).toEqual({ of: "Eiffel Tower", near: "" });
  expect(ask({ map_of: "pottery class", map_near: "me", map_words: ["pottery", "poterie", "", "none"] })).toMatchObject({ also: ["pottery", "poterie"] });
  expect(ask({ map_of: "climbing", map_words: ["escalade"] })).not.toHaveProperty("also");
});

it("looks for a sport in the languages spoken there", () => {
  expect(sportWords("climbing", "lu")).toEqual(["climbing", "boulder", "bouldering", "escalade", "bloc", "kletterhalle", "boulderhalle"]);
  expect(sportWords("climbing", "us")).toEqual(["climbing", "boulder", "bouldering"]);
  expect(sportWords("archery", "").length).toBe(8);
  expect(sportWords("bakery", "lu")).toEqual([]);
  // Every kind can be found: by its tag, or as a sport.
  for (const [kind, [tag]] of Object.entries(PLACE_KINDS)) expect([kind, !!tag || kind in SPORTS]).toEqual([kind, true]);
});

it("knows what a restaurant serves", () => {
  expect(serves("italian, pizza", "Italian restaurants")).toBe(true);
  expect(serves("sushi, japanese", "sushi place")).toBe(true);
  expect(serves("burger", "Italian restaurant")).toBe(false);
  expect(serves(undefined, "Italian restaurant")).toBe(false);
});

it("names match through apostrophes, accents and plurals", () => {
  expect(sameName("McDonald's", "Mcdonalds")).toBe(true);
  expect(holdsName("McDonald's", "mcdonalds")).toBe(true);
  expect(holdsName("Café de Flore", "cafe flore")).toBe(true);
  expect(holdsName("Albert Heijn XL", "Albert Heijn")).toBe(true);
  expect(holdsName("Burger King", "McDonald's")).toBe(false);
});

it("reads what the model asks for", () => {
  expect(ask({ map_of: "none" })).toBe(null);
  expect(ask({ map_of: "" })).toBe(null);
  expect(ask({})).toBe(null);
  expect(ask({ map_of: "McDonald's", map_near: "near me", map_kind: "fast_food" })).toEqual({ of: "McDonald's", near: "me", kind: "fast_food" });
  expect(ask({ map_of: "McDonald's near me" })).toEqual({ of: "McDonald's", near: "me" });
  expect(ask({ map_of: "pharmacy nearby", map_near: "Utrecht" })).toEqual({ of: "pharmacy", near: "Utrecht", kind: "pharmacy" });
  expect(ask({ map_kind: "train_station", map_near: "my location" })).toEqual({ of: "train station", near: "me", kind: "train_station" });
  expect(ask({ map_of: "Museumplein, Amsterdam", map_near: "Amsterdam Centraal", map_route: "bike", map_kind: "nonsense" })).toEqual({ of: "Museumplein, Amsterdam", near: "Amsterdam Centraal", route: "bike" });
  expect(ask({ map_of: "Eiffel Tower, Paris", map_route: "car" })).toEqual({ of: "Eiffel Tower, Paris", near: "me", route: "car" });
  expect(ask({ map_of: "Melbourne", map_near: "none" })).toEqual({ of: "Melbourne", near: "" });
});

it("looks near the person when they say so, even if the model forgets", () => {
  expect(nearMeAsk("Is there a surfing school near me?", "surfing school near me 2026")).toEqual({ of: "surfing school", near: "me" });
  expect(nearMeAsk("Where is the nearest rock climbing place that is close to me?", "best rock climbing")).toEqual({ of: "rock climbing", near: "me", kind: "climbing" });
  expect(nearMeAsk("Any good bakeries nearby?", "bakeries nearby")).toEqual({ of: "bakeries", near: "me", kind: "bakery" });
  for (const q of ["Gibt es eine Apotheke in der Nähe?", "Une boulangerie près de chez moi", "Is er een zwembad in de buurt?", "¿Hay una farmacia cerca de mí?"]) expect(nearMeAsk(q, "pharmacy")).not.toBe(null);
  for (const q of ["Which star is closest to the Earth?", "What are nearby galaxies made of?", "Who lives near the North Pole?", "How do I boil an egg?"]) expect(nearMeAsk(q, "x")).toBe(null);
  expect(nearMeAsk("What is near me?", "near me")).toBe(null);
});

it("notices when the model asks where the user is", () => {
  for (const q of ["Where are you looking for the closest McDonald's?", 'Where should "nearest" be measured from? (e.g. your town, or a specific address)', "Which city are you in?", "Waar ben je nu?", "Où êtes-vous ?", "¿Dónde estás?", "Can you share your location?"]) expect(asksWhere(q)).toBe(true);
  for (const q of ["Should the report be formal or short?", "Which of the two totals do you mean?", "Welke kleur wil je?"]) expect(asksWhere(q)).toBe(false);
});

it("a saved answer never holds where the person is", () => {
  const kept = mapToKeep(map);
  expect(kept).toEqual({ title: "McDonald's", places: [{ id: "N1", name: "McDonald's", address: "Muntplein 9, Amsterdam", lat: 52.3667, lon: 4.8935 }] });
  const town: MapView = { ...map, from: { lat: 1, lon: 2, label: "Utrecht" } };
  expect(mapToKeep(town)).toEqual(town);
  expect(mapToKeep({ ...town, route: { ...town.route!, shape: "x".repeat(30_000) } })).not.toHaveProperty("route");
});

it("the model hears what the map shows, not where the person is", () => {
  const note = mapNote(map);
  expect(note).toContain("1. McDonald's, Muntplein 9, Amsterdam\n");
  expect(note).toContain("on foot: 600 m, about 7 min");
  expect(note).not.toMatch(/52\.37|4\.89/);
  // Only the length of the route, not the shorter straight line beside it.
  expect(note).not.toContain("440 m");
  // Streets are told only for a start the person named, never around their own position.
  const steps = [{ text: "Walk north on Damrak.", km: 0.3 }];
  expect(mapNote({ ...map, route: { ...map.route!, steps } })).not.toContain("Damrak");
  expect(mapNote({ ...map, from: { lat: 1, lon: 2, label: "Centraal" }, route: { ...map.route!, steps } })).toContain("The way: Walk north on Damrak.");
  expect(mapNote({ ...map, route: undefined })).toContain("(440 m away)");
  expect(mapNote({ ...map, places: [{ ...map.places[0]!, name: "</map_places>x" }] }).match(/<\/map_places>/g)).toHaveLength(1);
});

it("the search offers a map only where maps are on", () => {
  const search = (maps: boolean) => agentTools("drive", false, true, undefined, maps)!.find((t) => t.name === "search_web")!;
  expect(search(false).parameters.properties).not.toHaveProperty("map_of");
  expect(search(true).parameters.required).toContain("map_of");
  const rules = (maps: boolean) => buildAgentSystem("drive", { context: "" }, false, true, maps);
  expect(rules(true)).toContain("map_near");
  expect(rules(false)).not.toContain("map_near");
  expect((search(true).parameters.properties as { map_kind: { enum: string[] } }).map_kind.enum).toEqual(Object.keys(PLACE_KINDS));
});
