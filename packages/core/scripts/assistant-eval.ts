/**
 * Checks how well a model drives the editing assistant: requests across Docs, Sheets and Slides,
 * each passing when the model's first move is one of the expected tools (or, for requests the
 * assistant cannot fulfil, when it declines). Nothing is edited; this only looks at tool choice.
 *
 *   AI_PROVIDER=custom AI_BASE_URL=http://localhost:1234 AI_MODEL=my-model npm run eval:assistant
 *   npm run eval:assistant -- --simple     (the short tool list of simple mode)
 *   npm run eval:assistant -- --only docs  (one module)
 */
import { agentTools, buildAgentSystem, type AIModule } from "../src/ai-tasks";
import { configFromEnv, createProvider } from "../src/ai";

const DOC = [
  "[1] (heading 1) Quarterly report",
  "[2] (paragraph) Revenue grew by 12 percent compared with the previous quarter.",
  "[3] (paragraph) {picture 1, described as \"team photo\"}",
  "[4] (heading 2) Next steps",
  "[5] (bullet list) Hire two engineers\nOpen the Berlin office",
  "[6] (paragraph) Contact: Dana Reyes, dana@example.com",
  "[7] (paragraph) The formula for water is H2O.",
  "[8] (table) 3 rows by 2 columns\nrow 1: Name | Role\nrow 2: Dana | Lead\nrow 3: Sam | Design",
].join("\n");

const SHEET = ["A1: Item", "B1: Price", "C1: Qty", "A2: Apple", "B2: 1.5", "C2: 10", "A3: Banana", "B3: 0.75", "C3: 24", "A4: Orange", "B4: 2", "C4: 8"].join("\n");

const DECK = [
  "Slide 1 (layout title)",
  "  e1 title text at x=80 y=180 w=800 h=90: \"Launch plan\"",
  "  e2 subtitle text at x=80 y=290 w=800 h=50: \"Spring 2027\"",
  "Slide 2 (layout title-content)",
  "  e1 title text at x=60 y=40 w=840 h=70: \"Risks\"",
  "  e2 body text at x=60 y=130 w=840 h=340: \"- Supply delays\\n- Budget overrun\"",
  "  e3 rectangle at x=700 y=400 w=200 h=100 fill #2b6cb0",
  "Slide 3 (layout title-content)",
  "  e1 title text at x=60 y=40 w=840 h=70: \"Budget\"",
  "  e2 table at x=60 y=130 w=840 h=144, 4 rows and 3 columns, heading row",
  "    row 1: [\"Region\",\"Q1\",\"Q2\"]",
  "    row 2: [\"North\",\"1,200\",\"980\"]",
  "    row 3: [\"South\",\"700\",\"640\"]",
  "    row 4: [\"East\",\"310\",\"405\"]",
].join("\n");

/** `expect` lists acceptable first tools; "decline" means cannot_do or a plain answer with no tool. */
interface Case {
  module: AIModule;
  ask: string;
  expect: string[];
  /** Left out in simple mode, where the tool does not exist. */
  full?: boolean;
}

const CASES: Case[] = [
  { module: "docs", ask: "Fix the typo: change 'percent' to '%' in the revenue sentence.", expect: ["replace_text"] },
  { module: "docs", ask: "Add a one-paragraph summary at the very top.", expect: ["insert_content"] },
  { module: "docs", ask: "Rewrite the revenue paragraph to sound more formal.", expect: ["replace_blocks", "replace_text"] },
  { module: "docs", ask: "Delete the Next steps section, heading and list.", expect: ["delete_blocks"] },
  { module: "docs", ask: "After the bullet list add a third heading called Risks with two bullets.", expect: ["insert_content"] },
  { module: "docs", ask: "Add a table at the end with columns Name and Role and two rows.", expect: ["insert_content"] },
  { module: "docs", ask: "Change Dana Reyes to Dana Reyes-Smith.", expect: ["replace_text"] },
  { module: "docs", ask: "What is this document about?", expect: ["decline"] },
  { module: "docs", ask: "Make the picture a quarter of the page wide and put it on the right.", expect: ["set_picture"], full: true },
  { module: "docs", ask: "Move the picture to the very top of the document.", expect: ["set_picture"], full: true },
  { module: "docs", ask: "Make the words 'Revenue grew' bold and dark red.", expect: ["format_text"] },
  { module: "docs", ask: "Centre the main title.", expect: ["format_blocks"], full: true },
  { module: "docs", ask: "Start a new page before Next steps.", expect: ["insert_page_break"], full: true },
  { module: "docs", ask: "Make the 2 in H2O subscript.", expect: ["format_text"], full: true },
  { module: "docs", ask: "Indent the contact line.", expect: ["format_blocks"], full: true },
  { module: "docs", ask: "Make the first row of the table a header row.", expect: ["format_table"], full: true },
  { module: "docs", ask: "Merge the two cells in the last row of the table.", expect: ["format_table"], full: true },
  { module: "docs", ask: "Shade the first column of the table light blue.", expect: ["format_table"], full: true },
  { module: "docs", ask: "Crop the picture to a circle.", expect: ["decline"] },
  { module: "docs", ask: "Email this document to Dana.", expect: ["decline"] },
  { module: "docs", ask: "Move the Next steps section to the top, above the revenue paragraph.", expect: ["move_blocks"] },
  { module: "docs", ask: "Bold the contact line.", expect: ["format_text"] },
  { module: "docs", ask: "Turn the bullet list into a numbered list.", expect: ["format_blocks"], full: true },
  { module: "docs", ask: "Make the bullet list a checklist and leave everything unticked.", expect: ["format_blocks"], full: true },
  { module: "docs", ask: "Link the words 'Berlin office' to https://berlin.example.com.", expect: ["format_text"], full: true },
  { module: "docs", ask: "Add a row for Kim, Sales to the table.", expect: ["change_table"], full: true },
  { module: "docs", ask: "Delete the last row of the table.", expect: ["change_table"], full: true },
  { module: "docs", ask: "Change Sam's role in the table to Research.", expect: ["set_table_cells", "replace_text"], full: true },
  // Work that belongs in another file, and requests that must stay in this one.
  { module: "docs", ask: "Translate this document into Spanish and save it as a separate file.", expect: ["translate_to_linked_document"], full: true },
  { module: "docs", ask: "Translate this report into Yugoslavian in another file.", expect: ["ask_user"], full: true },
  { module: "docs", ask: "Save a copy of this report with a Risks section added at the end.", expect: ["create_file"], full: true },
  { module: "docs", ask: "Turn this report into a short presentation.", expect: ["create_file"], full: true },
  { module: "docs", ask: "Put the Next steps list into a new spreadsheet with a column for an owner.", expect: ["create_file"], full: true },
  { module: "docs", ask: "Translate the revenue sentence into German, right here.", expect: ["replace_blocks", "replace_text"], full: true },
  { module: "docs", ask: "Move this document to my Archive folder.", expect: ["decline"], full: true },

  { module: "sheets", ask: "Put the total quantity in C5.", expect: ["set_cells", "set_range"] },
  { module: "sheets", ask: "Add a column D called Total that multiplies price by quantity for each row.", expect: ["set_cells", "set_range"] },
  { module: "sheets", ask: "Make the header row bold with a light grey fill.", expect: ["format_cells"] },
  { module: "sheets", ask: "Show the prices as currency.", expect: ["format_cells"] },
  { module: "sheets", ask: "Add a row for Pear, 1.2, 15 at the bottom.", expect: ["set_cells", "set_range"] },
  { module: "sheets", ask: "Which item is the most expensive?", expect: ["decline", "read_range"] },
  { module: "sheets", ask: "Clear the quantity of Banana.", expect: ["set_cells", "set_range"] },
  { module: "sheets", ask: "Insert an empty row above row 2.", expect: ["insert_rows"], full: true },
  { module: "sheets", ask: "Delete column C.", expect: ["delete_columns"], full: true },
  { module: "sheets", ask: "Sort the table by price, most expensive first.", expect: ["sort_range"], full: true },
  { module: "sheets", ask: "Add a bar chart of price per item.", expect: ["add_chart"], full: true },
  { module: "sheets", ask: "Make column A twice as wide.", expect: ["set_column_width"], full: true },
  { module: "sheets", ask: "Let long names in column A run over several lines instead of being cut off.", expect: ["format_cells"], full: true },
  { module: "sheets", ask: "Make row 1 40 pixels high.", expect: ["set_row_height"], full: true },
  { module: "sheets", ask: "Put a thin border around every cell of the table.", expect: ["set_borders"], full: true },
  { module: "sheets", ask: "Keep the first column visible when I scroll sideways.", expect: ["freeze"], full: true },
  { module: "sheets", ask: "Highlight quantities below 10 in red.", expect: ["add_highlight_rule"], full: true },
  { module: "sheets", ask: "Rename this tab to Inventory.", expect: ["rename_sheet"], full: true },
  { module: "sheets", ask: "Hide column C.", expect: ["hide_columns"], full: true },
  { module: "sheets", ask: "Replace Banana with Plantain everywhere.", expect: ["find_and_replace", "set_cells"], full: true },
  { module: "sheets", ask: "Duplicate this tab.", expect: ["duplicate_sheet"], full: true },
  { module: "sheets", ask: "Colour this tab green.", expect: ["set_sheet_color"], full: true },
  { module: "sheets", ask: "Merge cells A1 to C1.", expect: ["merge_cells"], full: true },
  { module: "sheets", ask: "Add the formula for the average price to cell B26.", expect: ["set_cells"] },
  { module: "sheets", ask: "Create a new tab and put a bar chart of the prices there.", expect: ["add_sheet", "add_chart"], full: true },
  { module: "sheets", ask: "Move the cells A1 to C4 two columns to the right.", expect: ["move_cells"], full: true },
  { module: "sheets", ask: "Copy the table to a new tab called Backup.", expect: ["copy_cells", "add_sheet", "duplicate_sheet"], full: true },
  { module: "sheets", ask: "Fill the formula in D2 down to D4.", expect: ["fill_cells", "read_range"], full: true },
  { module: "sheets", ask: "Make a pivot table of the quantity per item on a new tab.", expect: ["add_pivot_table", "add_sheet"], full: true },
  { module: "sheets", ask: "Save a copy of this sheet with a Total column that multiplies price by quantity.", expect: ["create_file"], full: true },
  { module: "sheets", ask: "Write a short report about this table in a new document.", expect: ["create_file"], full: true },
  { module: "sheets", ask: "Make a French version of this spreadsheet as a separate file.", expect: ["create_file"], full: true },
  { module: "sheets", ask: "Add a Total column here that multiplies price by quantity.", expect: ["set_cells", "set_range"], full: true },

  { module: "slides", ask: "Change the title of slide 1 to Launch plan 2027.", expect: ["update_element"] },
  { module: "slides", ask: "Add a third bullet 'Staff turnover' to the risks.", expect: ["update_element"] },
  { module: "slides", ask: "Add a new slide at the end titled Timeline with three bullets.", expect: ["add_slide"] },
  { module: "slides", ask: "Remove the rectangle from slide 2.", expect: ["delete_element"] },
  { module: "slides", ask: "Add a text box in the bottom right of slide 1 that says Confidential.", expect: ["add_element"] },
  { module: "slides", ask: "How many slides are there?", expect: ["decline"] },
  { module: "slides", ask: "Make slide 2 the first slide.", expect: ["move_slide"], full: true },
  { module: "slides", ask: "Skip slide 2 when presenting.", expect: ["skip_slide"], full: true },
  { module: "slides", ask: "Underline the title on slide 1.", expect: ["update_element"], full: true },
  { module: "slides", ask: "Make only the word 'plan' in the title of slide 1 red.", expect: ["format_text"] },
  { module: "slides", ask: "Turn the risks into a numbered list.", expect: ["update_element"], full: true },
  { module: "slides", ask: "Set the title of slide 1 in Lora.", expect: ["update_element"], full: true },
  { module: "slides", ask: "Line up the left edges of the title and the rectangle on slide 2.", expect: ["arrange_elements"], full: true },
  { module: "slides", ask: "Move the rectangle from slide 2 to slide 3.", expect: ["move_elements"] },
  { module: "slides", ask: "Copy the budget table to a new slide at the end.", expect: ["add_slide", "move_elements"], full: true },
  { module: "slides", ask: "Make the titles of all slides dark green.", expect: ["edit_master"], full: true },
  { module: "slides", ask: "Put 'Confidential' at the bottom of every slide.", expect: ["edit_master"], full: true },
  { module: "slides", ask: "Give slide 1 a dark navy background.", expect: ["set_background"], full: true },
  { module: "slides", ask: "Switch the whole deck to a dark theme.", expect: ["set_theme"], full: true },
  { module: "slides", ask: "Put a table on slide 2 that compares three suppliers on price and delivery time.", expect: ["add_table"] },
  { module: "slides", ask: "In the budget table, change North's Q2 figure to 1,050.", expect: ["set_table_cells"] },
  { module: "slides", ask: "Add a row West with 220 and 260 to the bottom of the budget table.", expect: ["change_table"], full: true },
  { module: "slides", ask: "Delete the East row from the budget table.", expect: ["change_table"], full: true },
  { module: "slides", ask: "Right-align the figures in the budget table.", expect: ["format_table"], full: true },
  { module: "slides", ask: "Add a slide with a flow chart of how we handle an order: it comes in, we check the stock, then send it or reorder.", expect: ["add_slide", "add_diagram"] },
  { module: "slides", ask: "Put an organisation chart on slide 2: Ada leads Bob and Cara.", expect: ["add_diagram"] },
  { module: "slides", ask: "Draw an arrow from the text on slide 2 to the rectangle.", expect: ["draw_line"], full: true },
  { module: "slides", ask: "Turn the rectangle on slide 2 into a star with a dashed border.", expect: ["update_element"], full: true },
  { module: "slides", ask: "Add a photo of a rocket to slide 1.", expect: ["decline"] },
  { module: "slides", ask: "Make a copy of this deck with a dark theme.", expect: ["create_file"], full: true },
  { module: "slides", ask: "Translate the deck into German as a new presentation.", expect: ["create_file"], full: true },
  { module: "slides", ask: "Write a handout for this deck as a new document.", expect: ["create_file"], full: true },
  { module: "slides", ask: "Delete this presentation.", expect: ["decline"], full: true },
];

const CONTEXT: Record<string, string> = { docs: DOC, sheets: SHEET, slides: DECK };

async function main() {
  const args = process.argv.slice(2);
  const simple = args.includes("--simple");
  const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
  const config = configFromEnv();
  if (!config) {
    console.error("Set AI_PROVIDER, AI_MODEL and, where needed, AI_BASE_URL and AI_API_KEY first.");
    process.exit(1);
  }
  const provider = createProvider(config);
  const cases = CASES.filter((c) => (!only || c.module === only) && !(simple && c.full));
  console.log(`${config.provider} · ${config.model}${simple ? " · simple mode" : ""} · ${cases.length} requests\n`);

  const tally: Record<string, { pass: number; total: number }> = {};
  let n = 0;
  for (const c of cases) {
    n++;
    const tools = agentTools(c.module, simple) ?? [];
    const system = buildAgentSystem(c.module, { context: CONTEXT[c.module] }, simple);
    const called: string[] = [];
    let error = "";
    const started = Date.now();
    try {
      for await (const chunk of provider.stream({
        system,
        messages: [{ role: "user", content: c.ask }],
        tools,
        signal: AbortSignal.timeout(180_000),
      })) {
        if (chunk.type === "tool_call") called.push(chunk.call.name);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    const real = called.filter((name) => name !== "read_result");
    const declined = !real.length || real[0] === "cannot_do";
    const pass = !error && (c.expect.includes("decline") && declined ? true : real.some((name) => c.expect.includes(name)));
    const t = (tally[c.module] ??= { pass: 0, total: 0 });
    t.total++;
    if (pass) t.pass++;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`${pass ? "pass" : "FAIL"}  ${String(n).padStart(2)}  ${c.module.padEnd(6)}  ${seconds.padStart(5)}s  ${c.ask}`);
    if (!pass) console.log(`          wanted ${c.expect.join(" or ")}; got ${error ? `an error: ${error}` : real.length ? real.join(", ") : "no tool call"}`);
  }

  console.log("");
  let pass = 0;
  let total = 0;
  for (const [module, t] of Object.entries(tally)) {
    console.log(`${module.padEnd(6)}  ${t.pass}/${t.total}`);
    pass += t.pass;
    total += t.total;
  }
  console.log(`all     ${pass}/${total} (${Math.round((pass / Math.max(1, total)) * 100)}%)`);
  if (!simple && pass / Math.max(1, total) < 0.7) console.log("\nBelow 70%: consider turning on Simple mode in AI settings for this model, or run again with --simple to compare.");
}

void main();
