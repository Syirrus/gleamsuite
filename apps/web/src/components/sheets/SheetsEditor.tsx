"use client";
import { copyText } from "@/lib/clipboard";
import * as React from "react";
import { ChartColumn, ChartLine, ChartPie, Download, ImagePlus, PanelTop, Printer, Table2, Upload } from "lucide-react";
import { extractFormula, type AITaskDef } from "@gleamsuite/core";
import { parseA1, rangeToA1, refToA1 } from "@gleamsuite/core/formula";
import { Button, Dialog, Menu, useToast, type MenuItem } from "@gleamsuite/ui";
import { EditorChrome, type AIConfig, type CommentsConfig } from "@/components/editor/EditorChrome";
import { errorMessage, uploadMedia } from "@/lib/api";
import { useCollab } from "@/lib/collab";
import { useImportOnOpen } from "@/lib/importOnOpen";
import { downloadAsPdf, usePdfDownload } from "@/lib/pdf";
import { useTemplateOnOpen } from "@/lib/templates";
import { FormatDefaultsDialog } from "./FormatDefaultsDialog";
import { ConditionalFormatDialog } from "./ConditionalFormatDialog";
import { createSheetAgent } from "./agent";
import { FormulaBar } from "./FormulaBar";
import { Grid } from "./Grid";
import { DataToolsMenus, EditViewMenus, FormatMenu } from "./Menus";
import { PivotDialog } from "./PivotDialog";
import { SheetPageSetupDialog } from "./PageSetupDialog";
import { printSheet } from "./print";
import { SheetTabs } from "./SheetTabs";
import { RowHeightDialog } from "./RowHeightDialog";
import { SheetsToolbar } from "./Toolbar";
import { buildXlsx, exportCsv, exportXlsx, importCsv, importXlsx, listOf } from "./io";
import { rangeSize, SheetStore, useTopic } from "./store";
import { sampleForAI } from "./aiSample";
import "./sheets.css";
import { useFileActions } from "@/components/editor/fileActions";

/** A picture file's own size. */
async function createImageSize(file: File): Promise<{ w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { w: img.naturalWidth || 240, h: img.naturalHeight || 240 };
  } catch {
    throw new Error("This picture cannot be shown.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function SheetBody({ store }: { store: SheetStore }) {
  useTopic(store, "layout");
  return (
    <div className="gs-sheets flex h-full flex-col">
      {store.view.formulaBar && <FormulaBar store={store} />}
      <div className="min-h-0 flex-1">
        <Grid store={store} />
      </div>
      <SheetTabs store={store} />
    </div>
  );
}

export default function SheetsEditor({ fileId }: { fileId: string }) {
  const state = useCollab(fileId);
  const pdf = usePdfDownload();
  const fileActions = useFileActions(state.collab ?? null);
  const toast = useToast();
  const { collab, synced } = state;
  const [store, setStore] = React.useState<SheetStore | null>(null);
  const [dialog, setDialog] = React.useState<"cf" | "pivot" | "formats" | "page" | "height" | null>(null);
  const [pendingCsv, setPendingCsv] = React.useState<{ name: string; text: string } | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const pictureInput = React.useRef<HTMLInputElement>(null);
  /** Cell the AI answer goes into: the active cell when the request was sent. */
  const aiTarget = React.useRef<{ sheetId: string; row: number; col: number } | null>(null);

  React.useEffect(() => {
    if (!collab || !synced) return;
    const next = new SheetStore(collab);
    next.onReject = (message) => toast(message, "error");
    setStore(next);
    return () => {
      next.destroy();
      setStore(null);
    };
  }, [collab, synced]);

  const onFile = async (file: File) => {
    if (!store) return;
    try {
      if (/\.xlsx$/i.test(file.name)) {
        const { sheets, complete, left } = await importXlsx(store, await file.arrayBuffer());
        toast(
          (complete
            ? `Imported ${sheets} ${sheets === 1 ? "sheet" : "sheets"} from ${file.name}.`
            : "The file is very large, so only the first part was imported.") + (left.length ? ` Not brought over: ${listOf(left)}.` : ""),
        );
      } else {
        setPendingCsv({ name: file.name, text: await file.text() });
      }
    } catch (err) {
      toast(`Could not import ${file.name}: ${errorMessage(err)}`, "error");
    }
  };

  // A file opened from Drive as a spreadsheet fills the new, empty sheet directly.
  useImportOnOpen(
    !!store && !!collab && state.synced && !collab.readOnly,
    async (file) => {
      if (!store) return;
      // A link can carry ?import=, so a spreadsheet that already has content is only changed after asking.
      if (store.cells.size > 0 && !window.confirm(`Import "${file.name}" into this spreadsheet? It already has content.`)) return;
      if (/\.xlsx$/i.test(file.name)) return onFile(file);
      const complete = importCsv(store, await file.text(), "current", file.name);
      toast(complete ? `Imported ${file.name}` : "The file is very large, so only the first part was imported");
    },
    (m) => toast(m, "error"),
  );

  // A workbook made from a template is filled once, and only while it is still empty.
  useTemplateOnOpen(!!store && !!collab && state.synced && !collab.readOnly, "sheet", (template) => {
    const sheet = template.sheet;
    if (!store || !sheet || store.cells.size > 0) return;
    const last = sheet.rows.length - 1;
    const width = sheet.rows[0]?.length ?? 0;
    store.doc.transact(() => {
      sheet.rows.forEach((row, r) => row.forEach((text, c) => text && store.setRaw(r, c, text)));
      store.applyStyle({ bold: true }, false, { r1: 0, c1: 0, r2: 0, c2: width - 1 });
      for (const col of sheet.currency ?? []) store.applyStyle({ format: "currency" }, false, { r1: 1, c1: col, r2: last, c2: col });
      for (const [r, c] of sheet.percent ?? []) store.applyStyle({ format: "percent" }, false, { r1: r, c1: c, r2: r, c2: c });
      sheet.widths?.forEach((w, col) => store.setColWidth(col, w));
      if (sheet.dropdown) store.setValidation({ r1: 1, c1: sheet.dropdown.col, r2: 200, c2: sheet.dropdown.col }, { kind: "list", values: sheet.dropdown.values, strict: true });
      store.setFrozen({ rows: 1 });
    });
  });

  const finishCsv = (target: "current" | "new") => {
    if (!store || !pendingCsv) return;
    const complete = importCsv(store, pendingCsv.text, target, pendingCsv.name);
    setPendingCsv(null);
    toast(complete ? `Imported ${pendingCsv.name}` : "The file is very large, so only the first part was imported");
    store.focusGrid();
  };

  const insertChart = (type: "bar" | "line" | "pie") => {
    if (!store) return;
    if (rangeSize(store.dataSelection()) < 2) {
      toast("Select the cells to chart first, including the header row");
      return;
    }
    store.addChart(type);
  };

  /** Puts a picture from this computer on the sheet, its corner on the active cell. */
  const insertPicture = async (file: File) => {
    if (!store) return;
    try {
      const size = await createImageSize(file);
      const src = await uploadMedia(fileId, file);
      const w = Math.min(320, size.w);
      store.addPicture({ ...store.cornerOf(store.cell.row, store.cell.col), src, alt: file.name.replace(/\.[^.]+$/, ""), w, h: Math.max(1, Math.round((w * size.h) / size.w)) });
    } catch (err) {
      toast(`Could not add ${file.name}: ${errorMessage(err)}`, "error");
    }
  };

  const comments: CommentsConfig = {
    getAnchor: () => {
      if (!store) return { anchor: null, quote: null };
      const { row, col } = store.cell;
      return { anchor: `${store.sheetName()}!${refToA1(row, col)}`, quote: store.display(row, col).text || null };
    },
    onSelect: (comment) => {
      if (!store || !comment.anchor) return;
      const bang = comment.anchor.lastIndexOf("!");
      const tab = store.sheets.find((t) => t.name === comment.anchor!.slice(0, bang));
      const pos = parseA1(comment.anchor.slice(bang + 1));
      if (bang < 0 || !tab || !pos) return;
      store.setActiveSheet(tab.id);
      store.select(pos.row, pos.col);
      store.focusGrid();
    },
  };

  const agentInput = React.useRef<AIConfig["getInput"]>(() => ({}));
  const agent = React.useMemo(
    () => (store && !store.readOnly ? createSheetAgent(store, () => agentInput.current({} as AITaskDef)) : undefined),
    [store],
  );

  const ai: AIConfig = {
    module: "sheets",
    agent,
    getInput: () => {
      if (!store) return {};
      const { row, col } = store.cell;
      aiTarget.current = { sheetId: store.activeSheet, row, col };
      return {
        context: sampleForAI(store),
        meta: { activeCell: refToA1(row, col), selection: rangeToA1(store.range), sheet: store.sheetName() },
      };
    },
    onApply: (task: AITaskDef, text: string) => {
      if (!store) return;
      if (task.id !== "sheets.formula") {
        void copyText(text).then((done) => toast(done ? "Answer copied" : "Could not copy the answer", done ? undefined : "error"));
        return;
      }
      const formula = extractFormula(text);
      const target = aiTarget.current;
      if (!formula || !target) {
        toast("The answer does not contain a formula", "error");
        return;
      }
      store.setRaw(target.row, target.col, formula, target.sheetId);
      store.setActiveSheet(target.sheetId);
      store.select(target.row, target.col);
      store.focusGrid();
    },
    applyLabel: (task) => {
      if (task.id !== "sheets.formula") return "Copy answer";
      const target = aiTarget.current;
      return target ? `Insert into ${refToA1(target.row, target.col)}` : "Insert";
    },
  };

  agentInput.current = ai.getInput;

  const readOnly = !store || store.readOnly;
  const print = () => {
    // After the menu or dialog that asked for it has closed.
    setTimeout(() => {
      if (store && !printSheet(store)) toast("This sheet is empty");
    }, 80);
  };
  const fileItems: MenuItem[] = [
    { label: "Import CSV or XLSX", icon: <Upload size={15} />, disabled: readOnly, onSelect: () => fileInput.current?.click() },
    { label: "Download sheet as CSV", icon: <Download size={15} />, separator: true, onSelect: () => store && exportCsv(store) },
    {
      label: "Download workbook as XLSX",
      icon: <Download size={15} />,
      onSelect: () => {
        if (!store) return;
        exportXlsx(store)
          .then((left) => {
            if (left.length) toast(`Downloaded. Excel will not have: ${listOf(left)}.`);
          })
          .catch((err) => toast(`Could not export: ${errorMessage(err)}`, "error"));
      },
    },
    ...(pdf
      ? [
          {
            label: "Download as PDF",
            icon: <Download size={15} />,
            onSelect: () => {
              if (!store || !state.collab) return;
              const name = state.collab.file.name;
              toast("Making the PDF");
              buildXlsx(store)
                .then((made) => downloadAsPdf(made.blob, "xlsx", name))
                .catch((err) => toast(`Could not make the PDF: ${errorMessage(err)}`, "error"));
            },
          },
        ]
      : []),
    { label: "Page setup", icon: <PanelTop size={15} />, separator: true, onSelect: () => setDialog("page") },
    { label: "Print or save as PDF", icon: <Printer size={15} />, onSelect: print },
    ...fileActions.items,
  ];
  const insertItems: MenuItem[] = [
    { label: "Bar chart", icon: <ChartColumn size={15} />, disabled: readOnly, onSelect: () => insertChart("bar") },
    { label: "Line chart", icon: <ChartLine size={15} />, disabled: readOnly, onSelect: () => insertChart("line") },
    { label: "Pie chart", icon: <ChartPie size={15} />, disabled: readOnly, onSelect: () => insertChart("pie") },
    { label: "Picture", icon: <ImagePlus size={15} />, separator: true, disabled: readOnly, onSelect: () => pictureInput.current?.click() },
    { label: "Pivot table", icon: <Table2 size={15} />, separator: true, onSelect: () => setDialog("pivot") },
  ];

  const actions = store && (
    <>
      <Menu trigger={<Button variant="ghost" size="sm">File</Button>} items={fileItems} />
      <EditViewMenus store={store} />
      <Menu trigger={<Button variant="ghost" size="sm">Insert</Button>} items={insertItems} />
      <FormatMenu store={store} onDialog={setDialog} />
      <DataToolsMenus store={store} />
      {fileActions.dialogs}
      <input
        ref={pictureInput}
        type="file"
        hidden
        accept="image/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void insertPicture(file);
        }}
      />
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void onFile(file);
        }}
      />
    </>
  );

  return (
    <>
      <EditorChrome
        state={state}
        email={{ attachment: async () => (store ? buildXlsx(store) : null), label: "Excel file" }}
        actions={actions}
        dictate={async () => {
          if (!store || store.readOnly) return null;
          if (!store.editing && store.getRaw(store.cell.row, store.cell.col).startsWith("=")) return "This cell holds a formula. Pick another cell to speak into.";
          store.startEdit();
          await new Promise((done) => requestAnimationFrame(done));
          return document.querySelector(".gs-editor");
        }}
        toolbar={store && !store.readOnly ? <SheetsToolbar store={store} /> : undefined}
        comments={comments}
        ai={ai}
      >
        {() =>
          store ? (
            <SheetBody store={store} />
          ) : null
        }
      </EditorChrome>

      {store && dialog === "cf" && <ConditionalFormatDialog store={store} onClose={() => setDialog(null)} />}
      {store && dialog === "height" && (
        <RowHeightDialog
          store={store}
          onClose={() => {
            setDialog(null);
            store.focusGrid();
          }}
        />
      )}
      {store && dialog === "formats" && <FormatDefaultsDialog store={store} onClose={() => setDialog(null)} />}
      {store && dialog === "page" && <SheetPageSetupDialog store={store} onClose={() => setDialog(null)} onPrint={print} />}
      {store && dialog === "pivot" && <PivotDialog store={store} onClose={() => setDialog(null)} />}
      <Dialog
        open={pendingCsv !== null}
        onClose={() => setPendingCsv(null)}
        title={`Import ${pendingCsv?.name ?? "file"}`}
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => finishCsv("current")}>Write into this sheet</Button>
            <Button variant="primary" onClick={() => finishCsv("new")}>
              Add as new sheet
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Add the data as a new sheet, or write it into {store?.sheetName() ?? "the current sheet"} starting at A1. Writing into
          this sheet replaces the cells it overlaps.
        </p>
      </Dialog>
    </>
  );
}
