"use client";
import * as React from "react";
import { Trash2 } from "lucide-react";
import type { ConditionalFormat } from "@gleamsuite/core";
import { parseRangeA1, rangeToA1 } from "@gleamsuite/core/formula";
import { Button, Dialog, Field, IconButton, Input, Select } from "@gleamsuite/ui";
import { RULE_LABELS, type SheetStore } from "@gleamsuite/core/sheets";
import { useTopic } from "./store";

type Op = ConditionalFormat["op"];
const OPS = Object.keys(RULE_LABELS) as Op[];
const needsValue = (op: Op) => op !== "empty" && op !== "notEmpty";

function describe(rule: ConditionalFormat): string {
  const label = RULE_LABELS[rule.op];
  if (!needsValue(rule.op)) return label;
  return rule.op === "between" ? `${label} ${rule.a ?? ""} and ${rule.b ?? ""}` : `${label} ${rule.a ?? ""}`;
}

export function ConditionalFormatDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  useTopic(store, "data");
  const rules = store.rules;
  const [range, setRange] = React.useState(() => rangeToA1(store.range));
  const [op, setOp] = React.useState<Op>("gt");
  const [a, setA] = React.useState("");
  const [b, setB] = React.useState("");
  const [useBg, setUseBg] = React.useState(true);
  const [bg, setBg] = React.useState("#ffe08a");
  const [useColor, setUseColor] = React.useState(false);
  const [color, setColor] = React.useState("#b3261e");
  const [bold, setBold] = React.useState(false);

  const parsed = parseRangeA1(range);
  const complete = !!parsed && (!needsValue(op) || (a.trim() !== "" && (op !== "between" || b.trim() !== ""))) && (useBg || useColor || bold);

  const add = () => {
    if (!parsed || !complete) return;
    store.addRule({
      range: parsed,
      op,
      ...(needsValue(op) ? { a: a.trim() } : {}),
      ...(op === "between" ? { b: b.trim() } : {}),
      ...(useBg ? { bg } : {}),
      ...(useColor ? { color } : {}),
      ...(bold ? { bold: true } : {}),
    });
    setA("");
    setB("");
  };

  return (
    <Dialog open onClose={onClose} title="Conditional formatting" footer={<Button onClick={onClose}>Done</Button>}>
      <section aria-label="Rules on this sheet">
        <h3 className="mb-2 text-sm font-medium">Rules on {store.sheetName()}</h3>
        {rules.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-sm text-muted">
            No rules yet. Add one below to highlight cells that meet a condition.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span
                  aria-hidden
                  className="flex h-6 w-9 shrink-0 items-center justify-center rounded border border-border text-xs"
                  style={{ background: rule.bg, color: rule.color, fontWeight: rule.bold ? 700 : 400 }}
                >
                  12
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{describe(rule)}</span>
                  <span className="block text-xs text-muted">{rangeToA1(rule.range)}</span>
                </span>
                {!store.readOnly && (
                  <IconButton label="Delete rule" onClick={() => store.removeRule(rule.id)}>
                    <Trash2 size={15} />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!store.readOnly && (
        <form
          className="mt-5 space-y-3 border-t border-border pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <h3 className="text-sm font-medium">New rule</h3>
          <Field label="Apply to range" hint={parsed ? undefined : "Enter a range such as B2:B50"}>
            <Input value={range} onChange={(e) => setRange(e.target.value)} spellCheck={false} aria-invalid={!parsed} />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Format cells if">
              <Select value={op} onChange={(e) => setOp(e.target.value as Op)}>
                {OPS.map((o) => (
                  <option key={o} value={o}>
                    {RULE_LABELS[o]}
                  </option>
                ))}
              </Select>
            </Field>
            {needsValue(op) && (
              <Input aria-label={op === "between" ? "Lower value" : "Value"} placeholder="Value" className="w-28" value={a} onChange={(e) => setA(e.target.value)} />
            )}
            {op === "between" && (
              <Input aria-label="Upper value" placeholder="and" className="w-28" value={b} onChange={(e) => setB(e.target.value)} />
            )}
          </div>
          <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <legend className="mb-1 font-medium">Formatting</legend>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={useBg} onChange={(e) => setUseBg(e.target.checked)} />
              Fill
              <input type="color" aria-label="Fill color" value={bg} disabled={!useBg} onChange={(e) => setBg(e.target.value)} className="h-7 w-9 rounded border border-border bg-transparent disabled:opacity-40" />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={useColor} onChange={(e) => setUseColor(e.target.checked)} />
              Text
              <input type="color" aria-label="Text color" value={color} disabled={!useColor} onChange={(e) => setColor(e.target.value)} className="h-7 w-9 rounded border border-border bg-transparent disabled:opacity-40" />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} />
              Bold
            </label>
          </fieldset>
          <Button type="submit" variant="primary" disabled={!complete}>
            Add rule
          </Button>
        </form>
      )}
    </Dialog>
  );
}
