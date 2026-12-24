// A stand-in for SearXNG, for recording the website's clips: a few fixed results for each kind of search.
import http from "node:http";

const PORT = Number(process.env.DEMO_SEARCH_PORT || 9922);
const WIKI = (page) => `https://en.wikipedia.org/wiki/${page}`;
const RESULTS = [
  { title: "Raised-bed gardening", url: WIKI("Raised-bed_gardening"), content: "Raised-bed gardening is a form of gardening in which the soil is formed in beds above the surrounding ground. The soil warms earlier in spring and drains well." },
  { title: "Radish", url: WIKI("Radish"), content: "Radishes grow quickly; many varieties are ready to harvest in about a month after sowing." },
  { title: "Lettuce", url: WIKI("Lettuce"), content: "Lettuce is a cool-season crop. Loose-leaf types can be harvested a few leaves at a time." },
  { title: "Companion planting", url: WIKI("Companion_planting"), content: "Companion planting is the planting of different crops close together, for pest control, pollination and to make the most of space." },
  { title: "Square foot gardening", url: WIKI("Square_foot_gardening"), content: "Square foot gardening divides a small growing area into square sections, typically one foot on a side." },
];
/** For the search about prices: what the materials are, and what lasts. */
const MATERIALS = [
  { title: "Lumber", url: WIKI("Lumber"), content: "Lumber is wood processed into beams and planks. Cedar and redwood resist decay outdoors; untreated pine costs less but rots sooner." },
  { title: "Potting soil", url: WIKI("Potting_soil"), content: "Potting soil is a medium for growing plants in containers and beds, usually a mix of peat or coir, compost and perlite." },
  { title: "Compost", url: WIKI("Compost"), content: "Compost is decomposed organic matter used to improve soil. It can be made at home from garden and kitchen waste." },
  { title: "Sowing", url: WIKI("Sowing"), content: "Sowing is the planting of seeds. Many vegetables, such as radishes and lettuce, are sown directly where they will grow." },
  RESULTS[0],
];
/** For the search that goes further: how to lay out the bed, and what grows well together. */
const LAYOUT = [RESULTS[4], RESULTS[3], RESULTS[1], RESULTS[2], RESULTS[0]];

const forQuery = (q) => (/price|lumber/i.test(q) ? MATERIALS : /spring/i.test(q) ? [RESULTS[4], RESULTS[1], RESULTS[2], RESULTS[0]] : /square foot/i.test(q) ? LAYOUT : RESULTS);

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    res.writeHead(200, { "content-type": "application/json" });
    if (url.pathname === "/config") return res.end(JSON.stringify({ engines: [] }));
    const images = url.searchParams.get("categories") === "images" || url.searchParams.get("categories") === "videos";
    res.end(JSON.stringify({ query: url.searchParams.get("q"), results: images ? [] : forQuery(url.searchParams.get("q") ?? "").map((r) => ({ ...r, engine: "wikipedia" })) }));
  })
  .listen(PORT, "127.0.0.1", () => console.log(`demo search on ${PORT}`));
