"use client";
import * as React from "react";
import { ChevronRight, EyeOff, FileText, Globe, Table2 } from "lucide-react";
import { countState, stillUnseen, type AddonCount, type AddonDoubt, type AddonLook, type AddonTable, type DocSource, type FileMeta } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { ChartView } from "@/components/sheets/ChartView";
import { api, errorMessage } from "@/lib/api";
import { docPlace, useOpenDoc } from "./DocFrom";
import { Output, withOutput } from "./Output";

/* What an addon did for an answer: the commands that ran, and what it counted, as charts and a spreadsheet. */

/** Exactly what ran, to be read or run again by hand. */
export function Commands({ looks }: { looks: AddonLook[] }) {
  const [shown, setShown] = React.useState<AddonLook | null>(null);
  return (
    <>
      <ul className="app-commands">
        {looks.filter((l) => l.command).map((l, i) => (
          <li key={i}>
            <span>{l.title}</span>
            <code>{l.command}</code>
            {l.wrote && (
              <button type="button" className="app-link" aria-label={`Show the output of ${l.title} on ${l.server}`} onClick={() => setShown(l)}>
                Show the output
              </button>
            )}
          </li>
        ))}
      </ul>
      {shown && <Output looks={withOutput([shown])} onClose={() => setShown(null)} />}
    </>
  );
}

/** What the app itself knows to be missing under an answer. It does not depend on the AI saying so. */
export function NotSeen({ looks, doubt }: { looks: AddonLook[]; doubt?: AddonDoubt }) {
  const still = stillUnseen(looks);
  if (!still.length && !doubt?.unlooked && !doubt?.names?.length && !doubt?.written?.length && !doubt?.left?.length) return null;
  return (
    <div className="app-note app-unseen" data-bad role="note">
      <EyeOff size={17} strokeWidth={1.9} aria-hidden />
      <div>
        {still.map((l, i) => (
          <p key={i}>
            <b>{l.missed !== undefined || (!l.command && l.title === "Command") ? `Did not run on ${l.server}.` : `Not seen on ${l.server}: ${l.title}.`}</b> {l.unseen}
          </p>
        ))}
        {doubt?.unlooked && <p>No server was looked at for this answer.</p>}
        {!!doubt?.left?.length && <p>Not looked at: {doubt.left.join(", ")}.</p>}
        {!!doubt?.names?.length && (
          <p>
            <b>May be made up:</b> {doubt.names.join(", ")}. No server said {doubt.names.length === 1 ? "this" : "these"}.
          </p>
        )}
        {!!doubt?.written?.length && (
          <p>
            <b>From your documentation or a skill, not from a server:</b> {doubt.written.join(", ")}. It may be different by now.
          </p>
        )}
      </div>
    </div>
  );
}

/** The files and pages it was given something of. Those it went by come first, and show without a tap. */
export function WentBy({ docs }: { docs: DocSource[] }) {
  const open = useOpenDoc();
  const [all, setAll] = React.useState(false);
  const used = docs.filter((d) => d.used);
  const rest = docs.filter((d) => !d.used);
  const shown = all || !used.length ? [...used, ...rest] : used;
  if (!docs.length) return null;
  return (
    <section aria-label="Documentation" className="app-card">
      <p className="app-card-head">{used.length ? "It went by" : "Read for this"}</p>
      {shown.map((d) => {
        const Mark = d.url ? Globe : FileText;
        return (
          <button key={d.fileId ?? d.url} type="button" className="app-row" style={{ minHeight: 56 }} onClick={() => open(d)}>
            <Mark size={20} strokeWidth={1.75} className="shrink-0 text-muted" />
            <span>
              <b>{d.title}</b>
              <small>
                {docPlace(d).replace(/^y/, "Y")}
                {used.length > 0 && !d.used && " · Read, not used"}
              </small>
            </span>
            <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
          </button>
        );
      })}
      {shown.length < docs.length && (
        <button type="button" className="app-row text-accent" style={{ minHeight: 52 }} onClick={() => setAll(true)}>
          <span>{rest.length} more that it read</span>
        </button>
      )}
    </section>
  );
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

/** Names against one number: names are long, so each has a line of its own. */
function Bars({ table, column }: { table: AddonTable; column: number }) {
  const rows = table.rows.slice(0, 8).map((r) => ({ name: String(r[0] ?? ""), n: typeof r[column] === "number" ? r[column] : 0 }));
  const most = Math.max(...rows.map((r) => r.n), 1e-9);
  return (
    <ul className="app-bars">
      {rows.map((r, i) => (
        <li key={i}>
          <span>{r.name}</span>
          <b>{number.format(r.n)}</b>
          <i style={{ width: `${Math.max(1, (r.n / most) * 100)}%` }} />
        </li>
      ))}
    </ul>
  );
}

function Lines({ table }: { table: AddonTable }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = box.current!;
    const look = () => setWidth(el.clientWidth);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const chart = table.chart!;
  const rows = table.rows.slice(-200);
  const data = {
    categories: rows.map((r) => String(r[0] ?? "")),
    series: chart.values.map((c) => ({ name: table.columns[c] ?? "", values: rows.map((r) => (typeof r[c] === "number" ? r[c] : null)) })),
  };
  return (
    <div ref={box} style={{ height: 210 }}>
      {width > 0 && <ChartView data={data} type={chart.kind === "line" ? "line" : "bar"} width={width} height={210} />}
    </div>
  );
}

/** "Web requests on web-01, 26 Dec" */
const fileName = (counts: AddonCount[]) =>
  `${[...new Set(counts.map((c) => c.title))].join(" and ").replace(/[/\\]+/g, " ").trim().slice(0, 100)}, ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;

/** So many charts stand under an answer at once. */
const FIRST = 2;

export function Counts({ counts, folderId, onOpen }: { counts: AddonCount[]; folderId: string | null; onOpen: (file: FileMeta) => void }) {
  const toast = useToast();
  const [all, setAll] = React.useState(false);
  const [file, setFile] = React.useState<FileMeta | null>(null);
  const [busy, setBusy] = React.useState(false);
  const charts = counts.flatMap((c) => c.tables.filter((t) => t.chart && t.rows.length).map((t) => ({ t, of: counts.length > 1 ? c.server : null })));
  if (!charts.length) return null;
  const save = async () => {
    if (file) return onOpen(file);
    setBusy(true);
    try {
      const { file: made } = await api<{ file: FileMeta }>("/files", { body: { kind: "sheet", name: fileName(counts), state: countState(counts), parentId: folderId } });
      setFile(made);
      window.dispatchEvent(new Event("gs:drive-changed"));
      toast("Saved in Drive");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Counted" className="app-card gs-chart relative">
      {/* The answer stays in view: of the charts below it, only the first title and a little more shows by itself. */}
      <i data-rest aria-hidden className="absolute top-0 h-28" />
      {(all ? charts : charts.slice(0, FIRST)).map(({ t, of }, i) => (
        <figure key={i} className="app-chart">
          <figcaption>
            {t.chart!.title}
            {of && `, ${of}`}
          </figcaption>
          {t.chart!.kind === "bar" ? <Bars table={t} column={t.chart!.values[0] ?? 1} /> : <Lines table={t} />}
        </figure>
      ))}
      <div className="app-saves">
        {charts.length > FIRST && !all && (
          <button type="button" className="app-btn" onClick={() => setAll(true)}>
            {charts.length - FIRST} more
          </button>
        )}
        <button type="button" className="app-btn" disabled={busy} onClick={() => void save()}>
          <Table2 size={19} strokeWidth={1.75} /> {file ? "Open the spreadsheet" : "Save as spreadsheet"}
        </button>
      </div>
    </section>
  );
}
