/** Small Markdown to HTML converter for AI answers. Input is escaped before any markup is added. */

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `//name` leads to another site without looking like it. */
const safeUrl = (url: string) => /^(https?:\/\/|mailto:|\/(?![/\\])|#)/i.test(url);

function inline(src: string): string {
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_m, code: string) => {
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\uE000${codes.length - 1}\uE000`;
  });
  s = escapeHtml(s);
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_m, text: string, url: string) =>
    safeUrl(url) ? `<a href="${url}">${text}</a>` : text,
  );
  s = s.replace(/\*\*(?!\s)(.+?)(?<!\s)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(?<![\w_])__(?!\s)(.+?)(?<!\s)__(?![\w_])/g, "<strong>$1</strong>");
  s = s.replace(/\*(?![\s*])([^*]+?)(?<!\s)\*/g, "<em>$1</em>");
  s = s.replace(/(?<![\w_])_(?![\s_])([^_]+?)(?<!\s)_(?![\w_])/g, "<em>$1</em>");
  s = s.replace(/~~(?!\s)(.+?)(?<!\s)~~/g, "<s>$1</s>");
  return s.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => codes[Number(i)] ?? "");
}

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (line: string) => (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ").length;

const listKind = (line: string) =>
  /^\s*\d+[.)]\s/.test(line) ? "ordered" : /^\s*[-*+]\s+\[( |x|X)\]\s/.test(line) ? "task" : "bullet";

const splitRow =(line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

function list(lines: string[]): string {
  const base = indentOf(lines[0] ?? "");
  const ordered = /^\s*\d+[.)]\s/.test(lines[0] ?? "");
  const items: { text: string[]; children: string[] }[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const marker = line.match(ITEM);
    const current = items[items.length - 1];
    if (marker && (indentOf(line) <= base + 1 || !current)) {
      items.push({ text: [line.slice(marker[0].length)], children: [] });
    } else if (current) {
      if (marker || current.children.length) current.children.push(line);
      else current.text.push(line.trim());
    }
  }

  const TASK = /^\[( |x|X)\]\s+/;
  const isTaskList = !ordered && items.length > 0 && items.every((it) => TASK.test(it.text[0] ?? ""));
  const body = items
    .map((it) => {
      const nested = it.children.length ? list(it.children) : "";
      if (isTaskList) {
        const checked = /^\[(x|X)\]/.test(it.text[0] ?? "");
        const text = it.text.join(" ").replace(TASK, "");
        return `<li data-type="taskItem" data-checked="${checked}"><p>${inline(text)}</p>${nested}</li>`;
      }
      return `<li><p>${inline(it.text.join(" "))}</p>${nested}</li>`;
    })
    .join("");
  if (isTaskList) return `<ul data-type="taskList">${body}</ul>`;
  return ordered ? `<ol>${body}</ol>` : `<ul>${body}</ul>`;
}

function blocks(lines: string[]): string {
  const out: string[] = [];
  let i = 0;
  const startsBlock = (line: string) =>
    FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      const lang = fence[2] ? ` class="language-${escapeHtml(fence[2])}"` : "";
      out.push(`<pre><code${lang}>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2]!)}</h${level}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(lines[i++]!.replace(QUOTE, ""));
      out.push(`<blockquote>${blocks(body)}</blockquote>`);
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && lines[i + 1]!.includes("-") && TABLE_DIVIDER.test(lines[i + 1]!)) {
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) rows.push(splitRow(lines[i++]!));
      const th = head.map((c) => `<th><p>${inline(c)}</p></th>`).join("");
      const trs = rows
        .map((r) => `<tr>${head.map((_h, c) => `<td><p>${inline(r[c] ?? "")}</p></td>`).join("")}</tr>`)
        .join("");
      out.push(`<table><tbody><tr>${th}</tr>${trs}</tbody></table>`);
      continue;
    }

    if (ITEM.test(line)) {
      const body: string[] = [];
      const kind = listKind(line);
      while (i < lines.length) {
        const l = lines[i]!;
        if (!l.trim()) {
          const next = lines[i + 1];
          if (next === undefined || !(ITEM.test(next) || (next.trim() && indentOf(next) >= 2))) break;
          i++;
          continue;
        }
        if (!ITEM.test(l) && indentOf(l) < 2 && startsBlock(l)) break;
        // A different kind of list at the top level starts a new list.
        if (ITEM.test(l) && indentOf(l) < 2 && listKind(l) !== kind) break;
        body.push(l);
        i++;
      }
      out.push(list(body));
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !(para.length && startsBlock(lines[i]!))) para.push(lines[i++]!.trim());
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("");
}

export function markdownToHtml(markdown: string): string {
  return blocks(markdown.replace(/\r\n?/g, "\n").split("\n"));
}

/** A single paragraph is returned without its wrapper so it can be inserted inline. */
export function unwrapSingleParagraph(html: string): string {
  const m = html.match(/^<p>([\s\S]*)<\/p>$/);
  return m && !m[1]!.includes("<p>") ? m[1]! : html;
}
