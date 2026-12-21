// A stand-in for a real model, for recording the website's clips. It speaks the OpenAI-compatible streaming API,
// "thinks" for a moment, then makes the same tool calls a good model would for each scripted request.
// Nothing here is used by GleamSuite itself.
import http from "node:http";
import { appendFileSync } from "node:fs";

const PORT = Number(process.env.DEMO_MODEL_PORT || 9921);
const LOG = process.env.DEMO_LOG;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WIKI = (page) => `https://en.wikipedia.org/wiki/${page}`;

/** Each scripted request: words that pick it, the thinking shown while it works, its tool calls, and its last reply. */
const SCRIPTS = [
  {
    id: "research",
    match: /grow in a raised bed/i,
    think: ["**Planning the search**\n", "A beginner wants easy crops for a raised bed. ", "I'll look for fast, forgiving vegetables ", "and what makes raised beds easier.\n"],
    steps: [[{ name: "search_web", arguments: { query: "easy vegetables raised bed beginners" } }]],
    reply: [
      "Start with fast, forgiving crops, and let the bed do some of the work.\n\n",
      `- **Radishes** are ready in about four weeks, so you see results quickly ([Radish](${WIKI("Radish")})).\n`,
      `- **Lettuce and salad greens** like cool weather and can be picked leaf by leaf ([Lettuce](${WIKI("Lettuce")})).\n`,
      "- **Bush beans, zucchini and cherry tomatoes** give a lot from a small space.\n",
      `- **Basil beside tomatoes** is a classic pairing ([Companion planting](${WIKI("Companion_planting")})).\n\n`,
      `Raised beds warm up earlier in spring and drain well, which makes them easier than open ground ([Raised-bed gardening](${WIKI("Raised-bed_gardening")})). `,
      `Splitting each bed into one-foot squares keeps planting simple ([Square foot gardening](${WIKI("Square_foot_gardening")})).`,
    ],
  },
  {
    id: "save",
    match: /save (this|it)/i,
    think: ["**Saving the answer**\n", "A document with the answer and its sources.\n"],
    steps: [[{ name: "save_answer", arguments: { name: "Raised bed starter guide", kind: "document" } }]],
    reply: ["I'll save the answer as **Raised bed starter guide**, with its sources."],
  },
  {
    id: "doc",
    match: /plan for our community garden/i,
    think: ["**Outlining the plan**\n", "Goals first, then a planting calendar ", "and a checklist of tools.\n", "**Writing**\n", "Short sections, easy to scan.\n"],
    steps: [
      [
        {
          name: "insert_content",
          arguments: {
            position: "start",
            block: 0,
            markdown: [
              "# Community garden plan",
              "",
              "Four raised beds behind the library, looked after by volunteers from April to October.",
              "",
              "## Goals",
              "",
              "- Grow fresh vegetables for the food bank",
              "- Give neighbours a place to learn and meet",
              "- Keep it easy: one hour a week each",
              "",
              "## Planting calendar",
              "",
              "| Month | Sow or plant | Harvest |",
              "| --- | --- | --- |",
              "| April | Radishes, lettuce, peas | — |",
              "| May | Beans, zucchini, tomatoes | Radishes, lettuce |",
              "| June | Basil, second lettuce | Peas, lettuce |",
              "| July | Autumn greens | Beans, zucchini, tomatoes |",
              "",
              "## Tools checklist",
              "",
              "- [ ] Watering cans and a hose",
              "- [ ] Gloves in three sizes",
              "- [ ] Trowels and a hand fork",
              "- [ ] Labels and a marker",
            ].join("\n"),
          },
        },
      ],
    ],
    reply: ["I wrote the plan: goals, a planting calendar for April to July, and a tools checklist."],
  },
  {
    id: "sheet",
    match: /budget for four raised beds/i,
    think: ["**Listing what we need**\n", "Boards, brackets, soil, plants, seeds, tools. ", "Each row multiplies quantity by price.\n", "**Totals and a chart**\n", "A summary by category shows where the money goes.\n"],
    steps: [
      [
        {
          name: "set_range",
          arguments: {
            start: "A1",
            rows: [
              ["Item", "Qty", "Unit cost", "Total"],
              ["Cedar boards", "16", "18", "=B2*C2"],
              ["Corner brackets", "16", "4.5", "=B3*C3"],
              ["Soil mix (bags)", "24", "9", "=B4*C4"],
              ["Seedlings", "40", "3.5", "=B5*C5"],
              ["Seed packets", "12", "3", "=B6*C6"],
              ["Hand tools", "2", "25", "=B7*C7"],
              ["Total", "", "", "=SUM(D2:D7)"],
            ],
          },
        },
        {
          name: "set_range",
          arguments: {
            start: "F1",
            rows: [
              ["Category", "Cost"],
              ["Beds", "=D2+D3"],
              ["Soil", "=D4"],
              ["Plants", "=D5+D6"],
              ["Tools", "=D7"],
            ],
          },
        },
        { name: "format_cells", arguments: { range: "A1:D1", bold: true, fill_color: "#2f855a", text_color: "#ffffff" } },
        { name: "format_cells", arguments: { range: "F1:G1", bold: true, fill_color: "#2f855a", text_color: "#ffffff" } },
        { name: "format_cells", arguments: { range: "A8:D8", bold: true } },
        { name: "format_cells", arguments: { range: "C2:D8", number_format: "currency" } },
        { name: "format_cells", arguments: { range: "G2:G5", number_format: "currency" } },
        { name: "add_chart", arguments: { type: "pie", range: "F1:G5", title: "Where the money goes" } },
      ],
    ],
    reply: ["The budget comes to $802 for four beds. Each total is a formula, so changing a quantity updates everything, and the chart shows the split by category."],
  },
  {
    id: "slides",
    match: /kickoff deck/i,
    think: ["**Planning the deck**\n", "Five slides for volunteers: ", "a title, why we're doing it, what we'll grow, ", "the season, and how to help.\n", "**Choosing a look**\n", "Meadow fits a garden.\n"],
    steps: [
      [
        { name: "set_theme", arguments: { theme: "meadow" } },
        { name: "update_element", arguments: { slide: 1, element: "e1", text: "Community Garden" } },
        { name: "update_element", arguments: { slide: 1, element: "e2", text: "Volunteer kickoff · Saturday, April 4" } },
        { name: "add_slide", arguments: { layout: "title-content", title: "Why we're doing this", body: "Fresh vegetables for the food bank\nA place for neighbours to meet\nLearning by doing, together" } },
        { name: "add_slide", arguments: { layout: "two-column", title: "What we'll grow", body: "Radishes\nLettuce and greens\nPeas and beans", body_right: "Zucchini\nCherry tomatoes\nBasil and herbs" } },
        { name: "add_slide", arguments: { layout: "title-content", title: "The season", body: "April: build the beds, first sowing\nMay to July: weekly care and harvests\nOctober: last harvest and clean-up" } },
        { name: "add_slide", arguments: { layout: "title-content", title: "How you can help", body: "One hour a week on the watering rota\nBring a friend to the build day\nSign up on the sheet by the door" } },
      ],
    ],
    reply: ["Your kickoff deck is ready: a title slide and four slides for the volunteers, in the Meadow theme."],
  },
  {
    id: "organize",
    match: /sort my files/i,
    think: ["**Looking at the files**\n", "Garden files and personal ones are mixed together, ", "and several names are messy.\n", "**Planning**\n", "Two folders, and clear names.\n"],
    steps: [
      (listing) => {
        const n = (re) => listing.find((l) => re.test(l.name))?.item;
        const renames = [
          [/garden notes/i, "Garden notes"],
          [/budget/i, "Garden budget"],
          [/kickoff/i, "Kickoff deck"],
          [/seed list/i, "Seed list"],
          [/tax/i, "Taxes 2026"],
          [/pasta/i, "Pasta recipe"],
        ]
          .map(([re, name]) => ({ item: n(re), name }))
          .filter((r) => r.item);
        const garden = [/garden notes/i, /budget/i, /kickoff/i, /seed list/i].map(n).filter(Boolean);
        const personal = [/tax/i, /pasta/i].map(n).filter(Boolean);
        return [
          { name: "rename_items", arguments: { renames } },
          { name: "move_items", arguments: { items: garden, to: "Community garden" } },
          { name: "move_items", arguments: { items: personal, to: "Personal" } },
        ];
      },
    ],
    reply: ["I gave six files clear names and sorted them into two folders: Community garden and Personal."],
  },
];

/** The items of a Drive listing, from the request, so moves and renames can use their numbers. */
function listingOf(messages) {
  const text = messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""))).join("\n");
  const out = [];
  // Lines such as: #1 spreadsheet: budget v3 copy
  for (const m of text.matchAll(/(?:^|\n)\s*#(\d+) [a-z ]+: ([^\n]+)/gi)) out.push({ item: Number(m[1]), name: m[2].trim() });
  return out;
}

/** The words of a message, without pictures the app sent along. */
const textOf = (m) =>
  typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n");
/** The app's own notes come as user messages too, but they are not what the person asked. */
const isNote = (m) => m.role === "user" && textOf(m).startsWith("[A note from the app");

http
  .createServer(async (req, res) => {
    if (req.url.includes("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "local-model", loaded_context_length: 32768 }] }));
    }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const tools = (body.tools ?? []).map((t) => t.function?.name);
    if (LOG) appendFileSync(LOG, JSON.stringify({ tools, messages: msgs }) + "\n");
    if (!body.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }], usage: { prompt_tokens: 10, completion_tokens: 1 } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta) => res.write(`data: ${JSON.stringify({ id: "demo", model: "local-model", choices: [{ index: 0, delta }] })}\n\n`);
    const finish = (out) => {
      res.write(`data: ${JSON.stringify({ id: "demo", model: "local-model", choices: [], usage: { prompt_tokens: Math.round(raw.length / 4), completion_tokens: out } })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    };

    // The script follows the newest request the person typed; the tool results after it say how far it has got.
    // A note from the app at the end (next-step ideas, a check of the result) gets no reply, so the clip stays on the result.
    if (isNote(msgs.at(-1) ?? {})) {
      send({ content: "" });
      return finish(1);
    }
    // The newest message a script answers; later user messages (a picture of the result) belong to that request.
    const asks = msgs.map((m, i) => [m, i]).filter(([m]) => m.role === "user" && !isNote(m));
    const lastUser = asks.reverse().find(([m]) => SCRIPTS.some((s) => s.match.test(textOf(m)))) ?? asks[0];
    const asked = textOf(lastUser?.[0]);
    const after = lastUser ? msgs.slice(lastUser[1] + 1) : [];
    const done = after.filter((m) => m.role === "assistant" && m.tool_calls?.length).length;
    const script = SCRIPTS.find((s) => s.match.test(asked));
    const wantsTool = (calls) => calls.every((c) => tools.includes(c.name));

    if (script && done < script.steps.length) {
      const step = script.steps[done];
      const calls = typeof step === "function" ? step(listingOf(msgs)) : step;
      if (wantsTool(calls)) {
        if (done === 0) for (const t of script.think) for (const w of t.split(/(?<= )/)) { send({ reasoning_content: w }); await sleep(55); }
        calls.forEach((c, i) => send({ tool_calls: [{ index: i, id: `call_${script.id}_${done}_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } }] }));
        return finish(120 + calls.length * 40);
      }
    }
    const words = script ? script.reply : ["Done."];
    for (const w of words.join("").split(/(?<= )/)) { send({ content: w }); await sleep(28); }
    return finish(80);
  })
  .listen(PORT, "127.0.0.1", () => console.log(`demo model on ${PORT}`));
