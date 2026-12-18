"use client";
import * as React from "react";
import { CURRENCIES, DATE_FORMATS, isDayFirst } from "@gleamsuite/core/formula";
import { Button, Dialog, Field, Select } from "@gleamsuite/ui";
import { money } from "./format";
import type { SheetStore } from "./store";

/** The currency and date format this spreadsheet uses wherever a cell does not choose its own. */
export function FormatDefaultsDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  const [currency, setCurrency] = React.useState(store.defaults.currency ?? "USD");
  const [dateFormat, setDateFormat] = React.useState(store.defaults.dateFormat ?? "iso");
  const save = () => {
    store.setDefaults({ currency, dateFormat });
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Currency and dates"
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          These apply to the whole spreadsheet, for everyone who opens it. A cell can still be given its own currency or date format from the
          toolbar.
        </p>
        <Field label="Currency">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((x) => (
              <option key={x.code} value={x.code}>
                {x.name} ({money(x.code).format(1234.5)})
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Dates"
          hint={
            isDayFirst(dateFormat)
              ? "A date typed as 03/09/2026 is read day first: 3 September."
              : "A date typed as 03/09/2026 is read month first: 9 March."
          }
        >
          <Select value={dateFormat} onChange={(e) => setDateFormat(e.target.value)}>
            {DATE_FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
