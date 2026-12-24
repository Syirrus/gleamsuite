import { once } from "node:events";
import type { Writable } from "node:stream";
import { ZipFile } from "yazl";
import { BARE_ANSWER, escapeHtml, markdownToHtml, researchDay, type ResearchCheck, type ResearchSource, type SavedTurn } from "@gleamsuite/core";
import { db } from "./db";
import { SOURCE_COLUMNS, toSource, type ResearchRow, type SourceRow } from "./research";
import { storage } from "./storage";

const EXTENSIONS: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };

/** A name every system can write to disk. */
const fileName = (n: string, max = 80) =>
  Array.from(n, (ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? " " : ch)).join("").replace(/\s+/g, " ").trim().replace(/^\.+|[. ]+$/g, "").slice(0, max).trim() || "Untitled";

const STYLE = `body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1c1c1e;background:#fff}
h1{font-size:1.7rem;margin-bottom:.2rem}h2{font-size:1.15rem;margin:2.6rem 0 .6rem;padding-top:1.2rem;border-top:1px solid #ddd}h3{font-size:1rem}
.small{color:#666;font-size:.85rem}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.3rem .6rem;text-align:left}
img{height:110px;border-radius:6px;margin:0 .4rem .4rem 0;vertical-align:top}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:1rem}
pre{overflow:auto;background:#f5f5f7;padding:.8rem}a{color:#0a58ca}`;

const web = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

/** The conversation as one page any browser opens, with links to the files beside it. */
function page(title: string, turns: { key: string; n: number; turn: SavedTurn; created_at: Date }[], sources: (ResearchSource & { path?: string })[], checks: ResearchCheck[], made: { name: string }[]): string {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const picture = new Map(sources.flatMap((s) => (s.path ? [[s.id, s.path] as const] : [])));
  const named = (s: ResearchSource & { path?: string }) => {
    const about = [s.kind === "pdf" ? `PDF${s.pages ? `, ${s.pages} ${s.pages === 1 ? "page" : "pages"}` : ""}` : s.kind === "file" ? "a file from Drive" : "", s.date ? `published ${s.date}` : "", `read ${researchDay(s.readAt)}`].filter(Boolean).join(", ");
    const here = s.path ? `<a href="${s.path.split("/").map(encodeURIComponent).join("/")}">${escapeHtml(s.title)}</a>` : escapeHtml(s.title);
    const there = s.url && web(s.url) ? ` &middot; <a href="${escapeHtml(s.url)}">on the web</a>` : "";
    const gone = s.deleted ? " &middot; this source was deleted" : s.note === "storage" ? " &middot; not all of it was kept, for lack of storage" : "";
    return `<li>${here}${there} <span class="small">(${escapeHtml(about)})${gone}</span></li>`;
  };
  const numbers = new Map(turns.map((t) => [t.key, t.n]));
  const body = turns.map(({ n, turn, created_at }) => {
    const back = (turn.back ?? []).flatMap((key) => numbers.get(key) ?? []).sort((a, b) => a - b);
    const from = (turn.from ?? []).flatMap((id) => byId.get(id) ?? []);
    const pictures = (turn.media ?? []).flatMap((m) => {
      const id = /\/sources\/([\w-]+)\/file$/.exec(m.thumb)?.[1];
      const path = id ? picture.get(id) : undefined;
      const label = `${m.title}${m.length ? ` (${m.length})` : ""}`;
      const look = path ? `<img src="${path.split("/").map(encodeURIComponent).join("/")}" alt="${escapeHtml(label)}" title="${escapeHtml(label)}">` : m.kind === "video" ? escapeHtml(`Video: ${label}`) : "";
      return look ? [web(m.page) ? `<a href="${escapeHtml(m.page)}">${look}</a>` : look] : [];
    });
    const places = (turn.map?.places ?? []).map((p) => `<li><a href="https://www.openstreetmap.org/?mlat=${Number(p.lat)}&amp;mlon=${Number(p.lon)}#map=17/${Number(p.lat)}/${Number(p.lon)}">${escapeHtml(p.name || "Unnamed place")}</a></li>`);
    return [
      `<h2 id="question-${n}">${n}. ${escapeHtml(turn.ask)}</h2>`,
      ...(turn.added ?? []).map((a) => `<p><strong>Added while it was answering:</strong> ${escapeHtml(a)}</p>`),
      `<p class="small">${researchDay(created_at)}</p>`,
      markdownToHtml(turn.said),
      turn.bare ? `<p class="small">${escapeHtml(BARE_ANSWER[turn.bare])}</p>` : "",
      turn.question ? `<p><strong>${escapeHtml(turn.question)}</strong></p>` : "",
      turn.proposed.length ? `<p class="small">Changes ${turn.outcome === "applied" ? "made" : turn.outcome === "discarded" ? "suggested and turned down" : "suggested"}:</p><ul class="small">${turn.proposed.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>` : "",
      pictures.length ? `<p>${pictures.join(" ")}</p>` : "",
      places.length ? `<h3>${escapeHtml(turn.map!.title)}</h3><ul>${places.join("")}</ul>` : "",
      back.length ? `<p class="small">It went back to: ${back.map((b) => `<a href="#question-${b}">answer ${b}</a>`).join(", ")}</p>` : "",
      from.length ? `<h3>Read for this answer</h3><ul>${from.map(named).join("")}</ul>` : "",
      turn.seen?.length ? `<h3>Found, not opened</h3><ul class="small">${turn.seen.filter((s) => web(s.url)).map((s) => `<li><a href="${escapeHtml(s.url)}">${escapeHtml(s.title)}</a></li>`).join("")}</ul>` : "",
    ].join("\n");
  });
  const list = sources.filter((s) => s.kind !== "picture");
  const marks = (verdict: ResearchCheck["verdict"], heading: string) => {
    const of = checks.filter((c) => c.verdict === verdict);
    return of.length ? `<h3>${heading}</h3><ul>${of.map((c) => `<li>${c.note ? `<s>${escapeHtml(c.text)}</s><br>${escapeHtml(c.note)}${c.source ? ` (${web(c.source) ? `<a href="${escapeHtml(c.source)}">${escapeHtml(c.source)}</a>` : escapeHtml(c.source)})` : ""}` : escapeHtml(c.text)} <span class="small">(${researchDay(c.at)})</span></li>`).join("")}</ul>` : "";
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>
<h1>${escapeHtml(title)}</h1><p class="small">Written by an AI assistant from the sources listed. Check what matters against them.</p>
${body.join("\n")}
${list.length ? `<h2>All sources</h2><ul>${list.map(named).join("")}</ul>` : ""}
${checks.length ? `<h2>Checked by you</h2>${marks("checked", "Right")}${marks("corrected", "Corrected")}${marks("wrong", "Wrong")}` : ""}
${made.length ? `<h2>Made from this</h2><ul>${made.map((m) => `<li>${escapeHtml(m.name)}</li>`).join("")}</ul>` : ""}
</body></html>`;
}

/** Writes subjects to a zip, each in a folder of its own when there are more. One file is open at a time. */
export async function researchZip(out: Writable & { destroyed: boolean }, ids: string[], folders: boolean): Promise<void> {
  const zip = new ZipFile();
  zip.outputStream.pipe(out);
  const used = new Set<string>();
  const unique = (path: string) => {
    let name = path;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = path.replace(/(\.[^./]*)?$/, ` (${n})$1`);
    used.add(name.toLowerCase());
    return name;
  };
  try {
    for (const researchId of ids) {
      if (out.destroyed) return;
      const [row] = await db.query<ResearchRow>("select * from research where id = $1", [researchId]);
      if (!row) continue;
      const base = folders ? `${unique(fileName(row.title))}/` : "";
      const turns = await db.query<{ key: string; n: number; turn: SavedTurn; created_at: Date }>("select key, n, turn, created_at from research_turns where research_id = $1 order by n", [researchId]);
      const rows = await db.query<SourceRow>(`select ${SOURCE_COLUMNS} from research_sources where research_id = $1 order by read_at, id`, [researchId]);
      const made = await db.query<{ name: string }>("select f.name from research_made m join files f on f.id = m.file_id where m.research_id = $1 and f.owner_id = $2 order by m.created_at", [researchId, row.user_id]);
      const listed: (ResearchSource & { path?: string })[] = [];
      let n = 0;
      for (const r of rows) {
        const source = toSource(r);
        let path: string | undefined;
        if (!r.deleted_at && r.blob_key) {
          const ext = EXTENSIONS[r.mime ?? ""] ?? "bin";
          path = r.kind === "picture" ? `Pictures/${fileName(r.title, 60)}.${ext}` : `Sources/${String(++n).padStart(2, "0")} ${fileName(r.title.replace(/\.pdf$/i, ""))}.${ext}`;
        } else if (!r.deleted_at && r.chars > 0) path = `Sources/${String(++n).padStart(2, "0")} ${fileName(r.title)}.txt`;
        if (path) {
          const full = unique(base + path);
          path = full.slice(base.length);
          if (r.blob_key) {
            const stream = await storage.get(r.blob_key).catch(() => null);
            if (!stream) path = undefined;
            else {
              const done = Promise.race([once(stream, "close"), once(out, "close")]);
              zip.addReadStream(stream, full, { compress: false });
              await done;
            }
          } else {
            const [t] = await db.query<{ text: string }>("select text from research_sources where id = $1", [r.id]);
            const head = [r.title, r.url ?? "", r.date ? `Published ${r.date}` : "", `Read ${researchDay(r.read_at)}`].filter(Boolean).join("\r\n");
            zip.addBuffer(Buffer.from(`\ufeff${head}\r\n\r\n${t?.text ?? ""}\r\n`), full);
          }
        }
        listed.push({ ...source, ...(path ? { path } : {}) });
      }
      zip.addBuffer(Buffer.from(page(row.title, turns, listed, (row.checks as ResearchCheck[]) ?? [], made)), `${base}Conversation.html`);
      const links = listed.filter((s) => s.url && s.kind !== "picture").map((s) => `${s.title}\r\n${s.url}\r\n`);
      if (links.length) zip.addBuffer(Buffer.from(`\ufeff${links.join("\r\n")}`), `${base}Links.txt`);
    }
  } finally {
    zip.end();
  }
}
