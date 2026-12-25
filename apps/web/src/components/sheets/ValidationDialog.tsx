"use client";
import * as React from "react";
import { parseRangeA1, rangeToA1 } from "@gleamsuite/core/formula";
import { Button, Dialog, Field, Input, Select } from "@gleamsuite/ui";
import type { SheetStore } from "@gleamsuite/core/sheets";

type Kind = "list" | "number" | "none";

/** Sets what may be typed into a range: one of a list (the cells become dropdowns), a number within limits, or anything. */
export function ValidationDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  const current = store.validationAt(store.cell.row, store.cell.col);
  const [range, setRange] = React.useState(() => rangeToA1(current?.range ?? store.range));
  const [kind, setKind] = React.useState<Kind>(current?.kind ?? "list");
  const [values, setValues] = React.useState((current?.values ?? []).join("\n"));
  const [min, setMin] = React.useState(current?.min === undefined ? "" : String(current.min));
  const [max, setMax] = React.useState(current?.max === undefined ? "" : String(current.max));
  const [strict, setStrict] = React.useState(current?.strict ?? true);

  const parsed = parseRangeA1(range.trim().toUpperCase());
  const list = values.split(/\n|,/).map((v) => v.trim()).filter(Boolean);
  const lo = min.trim() === "" ? undefined : Number(min);
  const hi = max.trim() === "" ? undefined : Number(max);
  const limitsOk = (lo === undefined || Number.isFinite(lo)) && (hi === undefined || Number.isFinite(hi)) && (lo === undefined || hi === undefined || lo <= hi);
  const complete = !!parsed && (kind === "none" || (kind === "list" ? list.length > 0 : limitsOk));

  const save = () => {
    if (!parsed || !complete) return;
    if (kind === "none") store.setValidation(parsed, null);
    else if (kind === "list") store.setValidation(parsed, { kind, values: [...new Set(list)], strict });
    else store.setValidation(parsed, { kind, ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}), strict });
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Data validation"
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!complete} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Cells" hint={parsed ? undefined : "Enter a range such as C2:C50"}>
          <Input value={range} onChange={(e) => setRange(e.target.value)} spellCheck={false} aria-invalid={!parsed} />
        </Field>
        <Field label="Allow">
          <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="list">A value from a list (dropdown)</option>
            <option value="number">A number</option>
            <option value="none">Anything (remove the rule)</option>
          </Select>
        </Field>
        {kind === "list" && (
          <Field label="Values" hint="One per line, or separated by commas">
            <textarea
              value={values}
              onChange={(e) => setValues(e.target.value)}
              rows={5}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </Field>
        )}
        {kind === "number" && (
          <div className="flex gap-3">
            <Field label="At least">
              <Input value={min} onChange={(e) => setMin(e.target.value)} inputMode="decimal" placeholder="No limit" aria-invalid={!limitsOk} />
            </Field>
            <Field label="At most">
              <Input value={max} onChange={(e) => setMax(e.target.value)} inputMode="decimal" placeholder="No limit" aria-invalid={!limitsOk} />
            </Field>
          </div>
        )}
        {kind !== "none" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
            Refuse anything else (otherwise it is kept and marked in red)
          </label>
        )}
      </form>
    </Dialog>
  );
}
