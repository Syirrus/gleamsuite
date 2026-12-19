"use client";
import * as React from "react";

/** A starting point for a new file. The content is written into the file the first time it opens. */
export interface Template {
  id: string;
  kind: "doc" | "sheet" | "slides";
  name: string;
  description: string;
  /** Docs: the text, as Markdown. */
  doc?: string;
  /** Sheets: rows of cell text (the first is the header), with a few optional extras. */
  sheet?: {
    rows: string[][];
    widths?: number[];
    /** A column whose cells under the header pick from a list. */
    dropdown?: { col: number; values: string[] };
    /** Columns shown as money. */
    currency?: number[];
    /** Cells shown as a percentage, as [row, column]. */
    percent?: [number, number][];
  };
  /** Slides: the title slide, then one slide per entry. */
  slides?: { title: string; subtitle: string; outline: { title: string; bullets: string[]; notes: string }[] };
}

export const TEMPLATES: Template[] = [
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
    id: "budget",
    kind: "sheet",
    name: "Monthly budget",
    description: "Planned and actual amounts with the difference and totals",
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
    id: "pitch",
    kind: "slides",
    name: "Pitch deck",
    description: "Problem, solution, how it works, plan and the ask",
    slides: {
      title: "Product name",
      subtitle: "One line on what it does and for whom",
      outline: [
        { title: "The problem", bullets: ["Who has this problem", "What it costs them today"], notes: "" },
        { title: "Our solution", bullets: ["What we built", "Why it is better"], notes: "" },
        { title: "How it works", bullets: ["Step one", "Step two", "Step three"], notes: "" },
        { title: "Plan", bullets: ["Now", "Next quarter", "This year"], notes: "" },
        { title: "The ask", bullets: ["What we need", "What it makes possible"], notes: "" },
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
        { title: "Where we are", bullets: ["Done since last time", "In progress"], notes: "" },
        { title: "Numbers", bullets: ["Key figure one", "Key figure two"], notes: "" },
        { title: "Risks and blockers", bullets: ["Risk, owner and plan"], notes: "" },
        { title: "Next steps", bullets: ["What happens next", "Decisions we need"], notes: "" },
      ],
    },
  },
];

const used = new Set<string>();

/** When the editor was opened with ?template=<id>, hands that template over once the new file is ready. */
export function useTemplateOnOpen(ready: boolean, kind: Template["kind"], run: (template: Template) => void) {
  const latest = React.useRef(run);
  latest.current = run;
  React.useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get("template");
    if (!id) return;
    // The address is cleaned first, so a reload never fills the file a second time.
    url.searchParams.delete("template");
    window.history.replaceState(null, "", url.pathname + url.search);
    const template = TEMPLATES.find((t) => t.id === id && t.kind === kind);
    if (!template || used.has(url.pathname)) return;
    used.add(url.pathname);
    latest.current(template);
  }, [ready, kind]);
}
