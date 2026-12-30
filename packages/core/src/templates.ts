import type { ChartKind, ChartLook } from "./chart";
import type { PlacedChart } from "./doc-chart";
import type { CellRange, SlideChart, SlideLayout } from "./schema";

/*
 * Starting points for new files, named after what you get. Drive lists them, and the assistant knows them too. The
 * files themselves are made on the server (template-state.ts).
 */

/** A chart as a template gives it: what it shows and how, without where its numbers are. */
export interface TemplateChart extends ChartLook {
  kind: ChartKind;
  /** Can hold places the chart counts itself, such as "{top} sold most" (see chart.ts). */
  title: string;
  play?: SlideChart["play"];
}

export interface TemplateSheet {
  /** Rows of cell text; the first is the header. */
  rows: string[][];
  widths?: number[];
  /** A column whose cells under the header pick from a list. */
  dropdown?: { col: number; values: string[] };
  /** Columns shown as money. */
  currency?: number[];
  /** Cells shown as a percentage, as [row, column]. */
  percent?: [number, number][];
  /** Rows that are headers as well, of a second table further down. */
  headers?: number[];
  /** They stand to the right of the cells, one below the other. */
  charts?: (TemplateChart & { range: CellRange })[];
}

export interface TemplateSlide {
  title: string;
  layout?: Exclude<SlideLayout, "title" | "blank">;
  bullets?: string[];
  notes?: string;
  /** With bullets it takes the right half; two take half each; one alone the whole width. */
  charts?: (TemplateChart & { rows: string[][] })[];
}

export interface Template {
  id: string;
  kind: "doc" | "sheet" | "slides";
  name: string;
  description: string;
  /** Something in it moves, so Drive points it out. */
  moves?: true;
  /** Docs: the text, as Markdown. A line that says {chart 1} is the first of `charts`. */
  doc?: string;
  charts?: (TemplateChart & Omit<PlacedChart, "chart"> & { rows: string[][] })[];
  sheet?: TemplateSheet;
  /** Slides: the title slide, then one slide per entry. */
  slides?: { title: string; subtitle: string; theme?: string; fade?: true; outline: TemplateSlide[] };
}

const MONTHS = [["Month", "Sales"], ["Jan", "$12,800"], ["Feb", "$13,600"], ["Mar", "$14,700"], ["Apr", "$16,300"], ["May", "$15,100"], ["Jun", "$15,600"], ["Jul", "$20,400"], ["Aug", "$19,300"]];
const OWN_NUMBERS = "These numbers are examples. Click the chart to type your own, or make one from a spreadsheet: then an Update button shows up here whenever that spreadsheet changes.";

export const TEMPLATES: readonly Template[] = [
  {
    id: "meeting-notes",
    kind: "doc",
    name: "Meeting notes",
    description: "Attendees, agenda, decisions and action items",
    doc: [
      "# Meeting notes",
      "**Date:** \n\n**Attendees:** ",
      "## Agenda",
      "1. First topic\n2. Second topic",
      "## Notes",
      "Write what was discussed here.",
      "## Decisions",
      "- Decision one",
      "## Action items",
      "| Action | Owner | Due |\n| --- | --- | --- |\n| First action | Name | Date |\n| Second action | Name | Date |",
    ].join("\n\n"),
  },
  {
    id: "project-brief",
    kind: "doc",
    name: "Project brief",
    description: "Goal, scope, people, timeline and risks on one page",
    doc: [
      "# Project brief",
      "## Summary",
      "One or two sentences on what this project is and why it matters.",
      "## Goals",
      "- The outcome we want\n- How we will know it worked",
      "## Scope",
      "**In scope:** what this project covers.\n\n**Out of scope:** what it leaves for later.",
      "## People",
      "| Role | Name |\n| --- | --- |\n| Lead | Name |\n| Reviewer | Name |",
      "## Timeline",
      "| Milestone | Date |\n| --- | --- |\n| Kick-off | Date |\n| First version | Date |\n| Done | Date |",
      "## Risks and open questions",
      "- A risk, and what we will do about it",
    ].join("\n\n"),
  },
  {
    id: "monthly-report",
    kind: "doc",
    name: "Monthly report",
    description: "What happened in numbers, with charts that build up as you read",
    moves: true,
    doc: [
      "# Monthly report",
      "**August** · Prepared by Name",
      "{chart 1}",
      "## In short",
      "- Sales are up on last year, with July as the best month so far.\n- Coffee still brings in most of it.\n- Beans to take home grow the fastest, from a small start.",
      "## Where it comes from",
      "{chart 2}",
      "Coffee is what people come for. Write here what is behind the picture: a new shop, a busy season, a price that changed. The text runs beside the chart, so that a reader sees both at once.",
      "Pastries follow the coffee, and do best on weekends. Beans to take home are new on the counter since spring.",
      "## This year and last year",
      "{chart 3}",
      "## What comes next",
      "| What | Who | When |\n| --- | --- | --- |\n| First step | Name | Date |\n| Second step | Name | Date |",
      "*The numbers are examples. Double-click a chart to change it, take its numbers from a spreadsheet, or tell the assistant what it should show.*",
    ].join("\n\n"),
    charts: [
      { kind: "bar", title: "{top} was the best month: {top value}", highlight: "max", average: true, rows: MONTHS },
      { kind: "ring", title: "{top} makes {share}", highlight: "max", width: 45, align: "right", rows: [["Product", "Sales"], ["Coffee", "$61,500"], ["Pastries", "$34,200"], ["Beans", "$21,300"], ["Gifts", "$10,800"]] },
      { kind: "line", title: "", height: "low", rows: [["Month", "This year", "Last year"], ...MONTHS.slice(1).map(([m, now], i) => [m!, now!, ["$9,100", "$10,200", "$9,800", "$12,100", "$13,000", "$12,400", "$14,100", "$16,800"][i]!])] },
    ],
  },
  {
    id: "proposal",
    kind: "doc",
    name: "Proposal",
    description: "The idea, what it costs and what it brings, with both as charts",
    moves: true,
    doc: [
      "# Proposal: name of the idea",
      "**For** Name · **From** Name · **Date**",
      "## The idea",
      "Say in two sentences what you want to do and what gets better by it.",
      "## What it brings",
      "{chart 1}",
      "It has paid for itself in the fourth quarter. Write here what the numbers rest on, so that a reader can judge them.",
      "## What it costs",
      "{chart 2}",
      "The largest part is paid once, at the start. What remains comes back each year.",
      "- Paid once: equipment and setting up\n- Every year: licences and care",
      "## How we go about it",
      "1. Try it in one place\n2. Look at the results together\n3. Roll it out to everyone",
      "## What we need from you",
      "A yes to the first step, by a date.",
    ].join("\n\n"),
    charts: [
      { kind: "combo", title: "Even in Q4, and {last value} ahead after that", rows: [["Quarter", "Spent", "Saved so far"], ["Q1", "$18,000", "$2,000"], ["Q2", "$21,000", "$8,000"], ["Q3", "$23,000", "$17,000"], ["Q4", "$25,000", "$28,000"], ["Q1 next year", "$27,000", "$41,000"]] },
      { kind: "sideways", title: "{top} is {share} of the cost", highlight: "max", sorted: true, width: 50, align: "right", rows: [["Part", "Cost"], ["Equipment", "$14,500"], ["Setting up", "$6,000"], ["Licences", "$4,200"], ["Care", "$2,300"]] },
    ],
  },
  {
    id: "letter",
    kind: "doc",
    name: "Letter",
    description: "A plain business letter",
    doc: [
      "Your name\n\nStreet address\n\nCity, postcode",
      "Date",
      "Recipient name\n\nOrganisation\n\nStreet address\n\nCity, postcode",
      "Dear Recipient,",
      "Say why you are writing in the first paragraph.",
      "Give the details in the second.",
      "Close with what you would like to happen next.",
      "Kind regards,",
      "Your name",
    ].join("\n\n"),
  },
  {
    id: "sales-dashboard",
    kind: "sheet",
    name: "Sales dashboard",
    description: "Change a number and the charts beside it follow",
    moves: true,
    sheet: {
      rows: [
        ["Month", "This year", "Last year"],
        ...[["Jan", 12800, 9100], ["Feb", 13600, 10200], ["Mar", 14700, 9800], ["Apr", 16300, 12100], ["May", 15100, 13000], ["Jun", 15600, 12400], ["Jul", 20400, 14100], ["Aug", 19300, 16800]].map((r) => r.map(String)),
        ["Total", "=SUM(B2:B9)", "=SUM(C2:C9)"],
        ["", "", ""],
        ["Product", "Sales", ""],
        ["Coffee", "61500", ""],
        ["Pastries", "34200", ""],
        ["Beans to take home", "21300", ""],
        ["Mugs and gifts", "10800", ""],
      ],
      widths: [170, 110, 110],
      currency: [1, 2],
      headers: [11],
      charts: [
        { kind: "bar", title: "{top} was the best month: {top value}", highlight: "max", average: true, range: { r1: 0, c1: 0, r2: 8, c2: 1 } },
        { kind: "line", title: "This year and last year", range: { r1: 0, c1: 0, r2: 8, c2: 2 } },
        { kind: "ring", title: "{top} makes {share} of sales", highlight: "max", range: { r1: 11, c1: 0, r2: 15, c2: 1 } },
      ],
    },
  },
  {
    id: "savings-goal",
    kind: "sheet",
    name: "Savings goal",
    description: "What you put aside each month, on its way to a goal line",
    moves: true,
    sheet: {
      rows: [
        ["Month", "Total so far", "Put aside"],
        ...["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((m, i) => [m, `=SUM(C$2:C${i + 2})`, String([250, 300, 280, 350, 300, 420, 380, 300, 350, 400, 360, 450][i])]),
      ],
      widths: [110, 120, 110],
      currency: [1, 2],
      charts: [
        { kind: "area", title: "{last value} saved by {last}", highlight: "last", target: 4000, range: { r1: 0, c1: 0, r2: 12, c2: 1 } },
        { kind: "number", title: "Put aside on average", show: "average", range: { r1: 0, c1: 1, r2: 12, c2: 2 } },
      ],
    },
  },
  {
    id: "budget",
    kind: "sheet",
    name: "Monthly budget",
    description: "Planned and actual amounts, what is left, and where it goes",
    sheet: {
      rows: [
        ["Category", "Planned", "Actual", "Difference"],
        ["Rent", "1200", "1200", "=B2-C2"],
        ["Groceries", "400", "", "=B3-C3"],
        ["Transport", "120", "", "=B4-C4"],
        ["Utilities", "180", "", "=B5-C5"],
        ["Savings", "300", "", "=B6-C6"],
        ["Other", "150", "", "=B7-C7"],
        ["Total", "=SUM(B2:B7)", "=SUM(C2:C7)", "=B8-C8"],
      ],
      widths: [180, 110, 110, 110],
      currency: [1, 2, 3],
      charts: [{ kind: "sideways", title: "{top} takes {share} of the plan", highlight: "max", sorted: true, range: { r1: 0, c1: 0, r2: 6, c2: 1 } }],
    },
  },
  {
    id: "task-tracker",
    kind: "sheet",
    name: "Task tracker",
    description: "Tasks with an owner, a due date and a status dropdown",
    sheet: {
      rows: [
        ["Task", "Owner", "Due", "Status", "Notes"],
        ["First task", "", "", "To do", ""],
        ["Second task", "", "", "In progress", ""],
        ["Third task", "", "", "Done", ""],
      ],
      widths: [260, 130, 110, 120, 260],
      dropdown: { col: 3, values: ["To do", "In progress", "Blocked", "Done"] },
    },
  },
  {
    id: "invoice",
    kind: "sheet",
    name: "Invoice",
    description: "Line items with quantity, price, subtotal, tax and total",
    sheet: {
      rows: [
        ["Item", "Quantity", "Unit price", "Amount"],
        ["Design work", "10", "80", "=B2*C2"],
        ["Hosting", "1", "25", "=B3*C3"],
        ["", "", "", "=B4*C4"],
        ["", "", "", "=B5*C5"],
        ["", "", "Subtotal", "=SUM(D2:D5)"],
        ["", "", "Tax rate", "0.2"],
        ["", "", "Tax", "=D6*D7"],
        ["", "", "Total", "=D6+D8"],
      ],
      widths: [280, 100, 110, 120],
      currency: [2, 3],
      percent: [[6, 3]],
    },
  },
  {
    id: "sales-results",
    kind: "slides",
    name: "Sales results",
    description: "Bars that grow and rearrange themselves while you present",
    moves: true,
    slides: {
      title: "Sales results",
      subtitle: "Your team and the period",
      theme: "midnight",
      fade: true,
      outline: [
        { title: "How the months went", notes: `${OWN_NUMBERS} The title counts for itself: it always names the best month.`, charts: [{ kind: "bar", title: "{top} was the best month: {top value}", highlight: "max", average: true, rows: MONTHS }] },
        { title: "The best months first", notes: "The same numbers as on the slide before, so the bars move from there to here.", charts: [{ kind: "sideways", title: "The best three made {top 3 share} of it all", highlight: "max", sorted: true, rows: MONTHS }] },
        { title: "Against last year", notes: "This year comes in with a click.", charts: [{ kind: "bar", title: "", play: "steps", rows: [["Month", "Last year", "This year"], ["Jan", "$9,100", "$12,800"], ["Feb", "$10,200", "$13,600"], ["Mar", "$9,800", "$14,700"], ["Apr", "$12,100", "$16,300"], ["May", "$13,000", "$15,100"], ["Jun", "$12,400", "$15,600"], ["Jul", "$14,100", "$20,400"], ["Aug", "$16,800", "$19,300"]] }] },
        { title: "What sold", bullets: ["What did better than expected", "What did not, and why", "What we learned from it"], notes: OWN_NUMBERS, charts: [{ kind: "ring", title: "{top} makes {share}", highlight: "max", rows: [["Product", "Sales"], ["Coffee", "61,500"], ["Pastries", "34,200"], ["Beans", "21,300"], ["Gifts", "10,800"]] }] },
        { title: "What comes next", bullets: ["The one thing to do more of", "The one thing to change", "Who does what, and by when"] },
      ],
    },
  },
  {
    id: "survey-results",
    kind: "slides",
    name: "Survey results",
    description: "One large number, then the answers one click at a time",
    moves: true,
    slides: {
      title: "What people told us",
      subtitle: "Who was asked, how many, and when",
      theme: "meadow",
      fade: true,
      outline: [
        { title: "The short answer", bullets: ["What was asked, word for word", "How many people answered", "What it means for us"], notes: OWN_NUMBERS, charts: [{ kind: "number", title: "Would recommend us", rows: [["Time", "Would recommend us"], ["Last time", "71%"], ["This time", "82%"]] }] },
        { title: "What they like best", notes: "The best answer comes in last, with a click.", charts: [{ kind: "sideways", title: "{top} comes first", highlight: "max", sorted: true, play: "steps", rows: [["Answer", "People"], ["Friendly service", "64"], ["Quality", "51"], ["Price", "38"], ["Opening hours", "22"], ["Location", "17"]] }] },
        { title: "Then and now", notes: "The answers of this time come in with a click.", charts: [{ kind: "bar", title: "", play: "steps", rows: [["Question", "Last time", "This time"], ["Service", "68%", "81%"], ["Quality", "74%", "79%"], ["Price", "52%", "49%"], ["Waiting", "45%", "63%"]] }] },
        { title: "In their own words", layout: "two-column", bullets: ["“A sentence that says what many said.”", "“One that surprised you.”"] },
        { title: "What we will do", bullets: ["What we change first", "What stays as it is", "When we ask again"] },
      ],
    },
  },
  {
    id: "pitch",
    kind: "slides",
    name: "Pitch deck",
    description: "Problem, solution, how it works, growth, plan and the ask",
    slides: {
      title: "Product name",
      subtitle: "One line on what it does and for whom",
      outline: [
        { title: "The problem", bullets: ["Who has this problem", "What it costs them today"] },
        { title: "Our solution", bullets: ["What we built", "Why it is better"] },
        { title: "How it works", bullets: ["Step one", "Step two", "Step three"] },
        { title: "How it grows", notes: OWN_NUMBERS, charts: [{ kind: "area", title: "Up {change} since {first}", highlight: "last", rows: [["Month", "Customers"], ["Jan", "120"], ["Feb", "150"], ["Mar", "210"], ["Apr", "260"], ["May", "380"], ["Jun", "510"]] }] },
        { title: "Plan", bullets: ["Now", "Next quarter", "This year"] },
        { title: "The ask", bullets: ["What we need", "What it makes possible"] },
      ],
    },
  },
  {
    id: "status-update",
    kind: "slides",
    name: "Status update",
    description: "Progress, numbers, risks and next steps",
    slides: {
      title: "Status update",
      subtitle: "Team or project, and the date",
      outline: [
        { title: "Where we are", bullets: ["Done since last time", "In progress"] },
        { title: "Numbers", bullets: ["What moved, and why", "What to watch"], notes: OWN_NUMBERS, charts: [{ kind: "bar", title: "{last value} tasks done in {last}", highlight: "last", rows: [["Week", "Tasks done"], ["Week 1", "8"], ["Week 2", "11"], ["Week 3", "9"], ["Week 4", "14"]] }] },
        { title: "Risks and blockers", bullets: ["Risk, owner and plan"] },
        { title: "Next steps", bullets: ["What happens next", "Decisions we need"] },
      ],
    },
  },
];

/** What the assistant is told of them, a line for each. */
export const templateLines = (): string =>
  TEMPLATES.map((t) => `${t.id} (${t.kind === "doc" ? "document" : t.kind === "sheet" ? "spreadsheet" : "presentation"}): ${t.name}. ${t.description}.`).join("\n");
