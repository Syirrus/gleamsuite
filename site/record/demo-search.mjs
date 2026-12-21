// A stand-in for SearXNG, for recording the website's clips: it answers every search with the same few results.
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

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    res.writeHead(200, { "content-type": "application/json" });
    if (url.pathname === "/config") return res.end(JSON.stringify({ engines: [] }));
    const images = url.searchParams.get("categories") === "images" || url.searchParams.get("categories") === "videos";
    res.end(JSON.stringify({ query: url.searchParams.get("q"), results: images ? [] : RESULTS.map((r) => ({ ...r, engine: "wikipedia" })) }));
  })
  .listen(PORT, "127.0.0.1", () => console.log(`demo search on ${PORT}`));
