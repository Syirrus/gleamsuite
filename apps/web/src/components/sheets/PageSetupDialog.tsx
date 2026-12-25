"use client";
import * as React from "react";
import { Button, Dialog } from "@gleamsuite/ui";
import { PaperFields } from "@/components/docs/pageSetup";
import type { SheetStore } from "@gleamsuite/core/sheets";

/** How this spreadsheet prints: the paper, and what goes on it. */
export function SheetPageSetupDialog({ store, onClose, onPrint }: { store: SheetStore; onClose: () => void; onPrint: () => void }) {
  const [draft, setDraft] = React.useState(() => store.pageSetup());
  const save = () => {
    store.setPageSetup(draft);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Page setup"
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              save();
              onPrint();
            }}
          >
            Save and print
          </Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <PaperFields paper={draft.paper} onChange={(paper) => setDraft({ ...draft, paper })} />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={draft.fit} onChange={(e) => setDraft({ ...draft, fit: e.target.checked })} />
          <span>
            Fit all columns on one page across
            <span className="block text-xs text-muted">A wide sheet is printed smaller instead of spilling onto extra pages.</span>
          </span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.headings} onChange={(e) => setDraft({ ...draft, headings: e.target.checked })} />
          Print the column letters and row numbers
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={draft.gridlines} onChange={(e) => setDraft({ ...draft, gridlines: e.target.checked })} />
          <span>
            Print the grid lines
            <span className="block text-xs text-muted">The faint lines between all cells. Borders you add are always printed.</span>
          </span>
        </label>
        <p className="text-xs text-muted">Applies to every tab of this spreadsheet, for everyone who prints it.</p>
      </div>
    </Dialog>
  );
}
