"use client";
import * as React from "react";
import { Button, Dialog, Field, Select } from "@gleamsuite/ui";
import { AGG_LABELS, computePivot, pivotSource, writePivot, type Aggregation, type SheetStore } from "@gleamsuite/core/sheets";

const PREVIEW_ROWS = 100;
const PREVIEW_COLS = 30;

const shown = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function PivotDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  // The source is read once, when the dialog opens, from the selection at that moment.
  const [source] = React.useState(() => pivotSource(store, store.dataSelection()));

  const firstNumeric = Math.max(0, source.headers.findIndex((_, i) => source.rows.some((r) => typeof r[i] === "number")));
  const [rowField, setRowField] = React.useState(0);
  const [colField, setColField] = React.useState(-1);
  const [valueField, setValueField] = React.useState(firstNumeric);
  const [agg, setAgg] = React.useState<Aggregation>("sum");

  const usable = source.headers.length >= 2 && source.rows.length >= 1;
  const pivot = React.useMemo(
    () => (usable ? computePivot(source, rowField, colField, valueField, agg) : null),
    [usable, source, rowField, colField, valueField, agg],
  );

  const insert = () => {
    if (!pivot) return;
    const id = store.addSheet("Pivot table");
    if (!id) return;
    writePivot(store, pivot, id);
    onClose();
    store.focusGrid();
  };

  const fieldOptions = source.headers.map((h, i) => (
    <option key={i} value={i}>
      {h}
    </option>
  ));
  const preview = pivot?.cells.slice(0, PREVIEW_ROWS + 1) ?? [];
  const clipped = !!pivot && (pivot.cells.length > PREVIEW_ROWS + 1 || pivot.cells[0]!.length > PREVIEW_COLS);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Pivot table"
      width="max-w-3xl"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {!store.readOnly && (
            <Button variant="primary" disabled={!pivot} onClick={insert}>
              Insert into new sheet
            </Button>
          )}
        </>
      }
    >
      {!usable ? (
        <p className="py-6 text-center text-sm text-muted">
          Select a range with a header row, at least two columns and one row of data, then open this dialog again.
        </p>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted">
            Source: {source.label} ({source.rows.length.toLocaleString()} rows)
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Rows">
              <Select className="w-full" value={rowField} onChange={(e) => setRowField(Number(e.target.value))}>
                {fieldOptions}
              </Select>
            </Field>
            <Field label="Columns">
              <Select className="w-full" value={colField} onChange={(e) => setColField(Number(e.target.value))}>
                <option value={-1}>None</option>
                {fieldOptions}
              </Select>
            </Field>
            <Field label="Values">
              <Select className="w-full" value={valueField} onChange={(e) => setValueField(Number(e.target.value))}>
                {fieldOptions}
              </Select>
            </Field>
            <Field label="Summarize by">
              <Select className="w-full" value={agg} onChange={(e) => setAgg(e.target.value as Aggregation)}>
                {(Object.keys(AGG_LABELS) as Aggregation[]).map((k) => (
                  <option key={k} value={k}>
                    {AGG_LABELS[k]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-4 max-h-[45vh] overflow-auto rounded-md border border-border">
            <table className="w-full border-collapse text-sm">
              <tbody>
                {preview.map((line, r) => {
                  const edge = r === 0 || (pivot !== null && r === pivot.cells.length - 1);
                  return (
                    <tr key={r} className={edge ? "bg-surface-2 font-medium" : undefined}>
                      {line.slice(0, PREVIEW_COLS).map((value, c) => {
                        const Tag = r === 0 || c === 0 ? "th" : "td";
                        return (
                          <Tag
                            key={c}
                            scope={r === 0 ? "col" : c === 0 ? "row" : undefined}
                            className={`whitespace-nowrap border-b border-r border-border px-2.5 py-1 ${
                              typeof value === "number" ? "text-right tabular-nums" : "text-left"
                            } ${Tag === "th" ? "font-medium" : "font-normal"}`}
                          >
                            {typeof value === "number" ? shown.format(value) : (value ?? "")}
                          </Tag>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {clipped && <p className="mt-2 text-xs text-muted">The preview is shortened. Inserting writes the full table.</p>}
        </>
      )}
    </Dialog>
  );
}
