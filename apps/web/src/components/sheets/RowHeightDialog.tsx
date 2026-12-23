"use client";
import * as React from "react";
import { ROW_H } from "@gleamsuite/core";
import { Button, Dialog, Input } from "@gleamsuite/ui";
import { MAX_ROW_H, MIN_ROW_H } from "./rowFit";
import type { SheetStore } from "./store";

/** Gives the selected rows a height, or lets them follow their text. */
export function RowHeightDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  const [first, count] = store.selectedLines("row");
  const set = store.setHeights();
  const [fit, setFit] = React.useState(!set.has(first));
  const [height, setHeight] = React.useState(String(store.lines.height(first) || ROW_H));
  const n = Number(height);
  const valid = fit || (Number.isFinite(n) && n >= MIN_ROW_H && n <= MAX_ROW_H);
  const save = () => {
    if (!valid) return;
    store.setRowHeight(first, count, fit ? null : n);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={count === 1 ? `Height of row ${first + 1}` : `Height of rows ${first + 1}-${first + count}`}
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="flex items-start gap-2">
          <input type="radio" name="height" className="mt-0.5" checked={fit} onChange={() => setFit(true)} />
          <span>
            Fit to the text
            <span className="block text-xs text-muted">The row grows and shrinks with wrapped or large text.</span>
          </span>
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="height" checked={!fit} onChange={() => setFit(false)} />
          <span className="whitespace-nowrap">Set a height</span>
          <span className="w-24">
            <Input
              aria-label="Height in pixels"
              type="number"
              min={MIN_ROW_H}
              max={MAX_ROW_H}
              value={height}
              onFocus={() => setFit(false)}
              onChange={(e) => setHeight(e.target.value)}
            />
          </span>
          <span className="text-muted">pixels</span>
        </label>
        {!valid && <p className="text-xs text-danger">Between {MIN_ROW_H} and {MAX_ROW_H} pixels.</p>}
      </form>
    </Dialog>
  );
}
