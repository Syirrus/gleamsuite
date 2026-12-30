import { chartRows, docChartTitle, readDocChart } from "@gleamsuite/core";
import type { JSONContent } from "@tiptap/core";

const esc = (text: string) => text.replace(/([\\`*_[\]<>])/g, "\\$1");

function inline(nodes: JSONContent[] | undefined): string {
  return (nodes ?? [])
    .map((n) => {
      if (n.type === "hardBreak") return "  \n";
      if (n.type === "image") return image(n);
      if (n.type !== "text") return inline(n.content);
      const marks = new Map((n.marks ?? []).map((m) => [m.type, m]));
      if (marks.has("code")) return `\`${n.text ?? ""}\``;
      // Markers go outside leading and trailing spaces, or Markdown readers do not treat them as formatting.
      const [, lead, core, trail] = (n.text ?? "").match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      if (!core) return n.text ?? "";
      let out = esc(core!);
      if (marks.has("bold")) out = `**${out}**`;
      if (marks.has("italic")) out = `*${out}*`;
      if (marks.has("strike")) out = `~~${out}~~`;
      if (marks.has("superscript")) out = `<sup>${out}</sup>`;
      if (marks.has("subscript")) out = `<sub>${out}</sub>`;
      const href = marks.get("link")?.attrs?.href;
      if (typeof href === "string" && href) out = `[${out}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
      return `${lead}${out}${trail}`;
    })
    .join("");
}

const image = (n: JSONContent) => {
  const src = String(n.attrs?.src ?? "");
  if (!src) return "";
  // Pictures stored in the document keep their address; it works for people signed in to the same workspace.
  const full = src.startsWith("/") && typeof window !== "undefined" ? window.location.origin + src : src;
  return `![${esc(String(n.attrs?.alt ?? ""))}](${full})`;
};

const indent = (text: string, pad: string) =>
  text
    .split("\n")
    .map((l, i) => (i === 0 || !l ? l : pad + l))
    .join("\n");

function list(node: JSONContent, kind: "bullet" | "ordered" | "task"): string {
  const start = Number(node.attrs?.start ?? 1) || 1;
  return (node.content ?? [])
    .map((item, i) => {
      const marker = kind === "ordered" ? `${start + i}. ` : kind === "task" ? `- [${item.attrs?.checked ? "x" : " "}] ` : "- ";
      const body = (item.content ?? []).map(block).filter(Boolean).join("\n\n");
      // Nested lists sit directly under their item, without a blank line.
      return marker + indent(body.replace(/\n\n(?=\s*(- |\d+\. ))/g, "\n"), " ".repeat(kind === "ordered" ? marker.length : 2));
    })
    .join("\n");
}

function table(node: JSONContent): string {
  const rows = (node.content ?? []).map((row) =>
    (row.content ?? []).map((cell) =>
      (cell.content ?? [])
        .map((b) => (b.type === "paragraph" || b.type === "heading" ? inline(b.content) : block(b)))
        .join(" ")
        .replace(/\|/g, "\\|")
        .replace(/\n+/g, " ")
        .trim(),
    ),
  );
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  return [line(rows[0]!), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n");
}

/** Its title and its numbers, which is all that Markdown can say of a chart. */
function chart(node: JSONContent): string {
  const read = readDocChart(node.attrs?.chart);
  if (!read) return "";
  const title = docChartTitle(read);
  const [head, ...rows] = chartRows(read).map((r) => `| ${r.map((c) => esc(c).replace(/\|/g, "\\|").replace(/\s+/g, " ")).join(" | ")} |`);
  return [...(title ? [`**${esc(title)}**`, ""] : []), head, `|${" --- |".repeat(read.data.series.length + 1)}`, ...rows].join("\n");
}

function block(node: JSONContent): string {
  switch (node.type) {
    case "paragraph":
      return inline(node.content);
    case "heading":
      return `${"#".repeat(Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6))} ${inline(node.content)}`;
    case "bulletList":
      return list(node, "bullet");
    case "orderedList":
      return list(node, "ordered");
    case "taskList":
      return list(node, "task");
    case "blockquote":
      return (node.content ?? [])
        .map(block)
        .join("\n\n")
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
    case "codeBlock": {
      const text = (node.content ?? []).map((n) => n.text ?? "").join("");
      const fence = text.includes("```") ? "~~~" : "```";
      return `${fence}${String(node.attrs?.language ?? "")}\n${text}\n${fence}`;
    }
    case "horizontalRule":
    case "pageBreak":
      return "---";
    case "table":
      return table(node);
    case "image":
      return image(node);
    case "chart":
      return chart(node);
    case "youtube":
      return String(node.attrs?.src ?? "");
    default:
      return (node.content ?? []).map(block).filter(Boolean).join("\n\n");
  }
}

/** The headings of the document as a nested list, standing in for its table of contents. */
function contents(doc: JSONContent): string {
  return (doc.content ?? [])
    .filter((n) => n.type === "heading" && Number(n.attrs?.level) <= 3)
    .map((n) => ({ level: Number(n.attrs?.level), text: plainText(n).trim() }))
    .filter((h) => h.text)
    .map((h) => `${"  ".repeat(h.level - 1)}- ${h.text}`)
    .join("\n");
}

const plainText = (node: JSONContent): string => node.text ?? (node.content ?? []).map(plainText).join("");

/** Writes a document as Markdown. Colours, fonts, sizes, alignment and picture placement have no Markdown form and are left out. */
export function docToMarkdown(doc: JSONContent): string {
  return (doc.content ?? []).map((n) => (n.type === "toc" ? contents(doc) : block(n))).filter((b) => b.trim()).join("\n\n") + "\n";
}
