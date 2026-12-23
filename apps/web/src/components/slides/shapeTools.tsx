"use client";
import * as React from "react";
import { ChevronDown, Minus, Replace, Shapes, Spline } from "lucide-react";
import {
  LINE_WIDTH, SHAPES, SHAPE_CHOICES, choiceOf, dashOf, drawLine, shapeFields, shapeLabel, shapePath, withEnds,
  type LineDash, type ShapeChoice, type SlideElement, type SlideLine,
} from "@gleamsuite/core";
import { Button, IconButton, Menu, type MenuItem } from "@gleamsuite/ui";
import { Popup } from "./Popup";

const PER_ROW = 6;

/** The size a new shape starts with. */
const SIZES: Partial<Record<ShapeChoice, [number, number]>> = {
  rect: [200, 120], round: [200, 100], ellipse: [160, 160], diamond: [200, 140], parallelogram: [200, 100], trapezoid: [200, 110], hexagon: [180, 140],
  cloud: [220, 140], cylinder: [130, 150], callout: [220, 120], process: [200, 90], chevron: [200, 90],
  "arrow-right": [200, 110], "arrow-left": [200, 110], "arrow-both": [220, 110], "arrow-up": [110, 180], "arrow-down": [110, 180],
};
export function newShape(choice: ShapeChoice): Omit<SlideElement, "id" | "z"> {
  const [w, h] = SIZES[choice] ?? [160, 150];
  return { ...shapeFields(choice), x: Math.round((960 - w) / 2), y: Math.round((540 - h) / 2), w, h };
}

function ShapeIcon({ choice }: { choice: ShapeChoice }) {
  const wide = choice === "ellipse" || (SIZES[choice]?.[0] ?? 0) <= (SIZES[choice]?.[1] ?? 0) ? 16 : 20;
  const box = { ...shapeFields(choice), w: wide, h: choice === "round" || choice === "rect" ? 13 : 15 };
  const lid = box.shape && SHAPES[box.shape].lid?.(box.w, box.h);
  return (
    <svg aria-hidden width={box.w + 2} height={box.h + 3} viewBox={`-1 -1 ${box.w + 2} ${box.h + 3}`} fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round">
      <path d={shapePath(box)} />
      {lid && <path d={lid} />}
    </svg>
  );
}

/** A panel of all the shapes: to add one, or to turn the selected ones into another. */
function ShapePicker({ label, icon, disabled, current, onPick }: { label: string; icon: React.ReactNode; disabled?: boolean; current?: ShapeChoice; onPick: (choice: ShapeChoice) => void }) {
  return (
    <Popup
      label={label}
      icon={icon}
      disabled={disabled}
      width={PER_ROW * 36 + 18}
      onKeyDown={(e) => {
        const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: PER_ROW, ArrowUp: -PER_ROW }[e.key];
        if (!by) return;
        e.preventDefault();
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[at < 0 ? 0 : Math.max(0, Math.min(buttons.length - 1, at + by))]?.focus();
      }}
    >
      {(close) => (
        <div className="grid" style={{ gridTemplateColumns: `repeat(${PER_ROW}, 36px)` }}>
          {SHAPE_CHOICES.map((choice) => (
            <button
              key={choice}
              type="button"
              aria-label={shapeLabel(choice)}
              title={shapeLabel(choice)}
              aria-pressed={current === undefined ? undefined : current === choice}
              onClick={() => {
                close();
                onPick(choice);
              }}
              className="flex h-9 items-center justify-center rounded-md text-text hover:bg-surface-2 focus:bg-surface-2 focus:outline-none aria-pressed:bg-accent/15 aria-pressed:text-accent"
            >
              <ShapeIcon choice={choice} />
            </button>
          ))}
        </div>
      )}
    </Popup>
  );
}

export const InsertShape = ({ disabled, onPick }: { disabled: boolean; onPick: (choice: ShapeChoice) => void }) => (
  <ShapePicker label="Insert shape" icon={<Shapes size={16} />} disabled={disabled} onPick={onPick} />
);

export const ChangeShape = ({ selected, onPick }: { selected: SlideElement[]; onPick: (choice: ShapeChoice) => void }) => {
  const kinds = new Set(selected.map(choiceOf));
  return <ShapePicker label="Change shape" icon={<Replace size={16} />} current={kinds.size === 1 ? [...kinds][0] : undefined} onPick={onPick} />;
};

const LINES: { label: string; line: SlideLine }[] = [
  { label: "Line", line: {} },
  { label: "Arrow", line: { end: "arrow" } },
  { label: "Two-way arrow", line: { start: "arrow", end: "arrow" } },
  { label: "Angled arrow", line: { route: "elbow", end: "arrow" } },
  { label: "Curved arrow", line: { route: "curved", end: "arrow" } },
];

function LineIcon({ line, width = 1.4, dash }: { line: SlideLine; width?: number; dash?: LineDash }) {
  const flat = !line.route;
  const el: SlideElement = withEnds({ id: "", type: "line", x: 0, y: 0, w: 0, h: 0, z: 0, strokeWidth: width, line }, flat ? { x1: 1, y1: 7, x2: 21, y2: 7 } : { x1: 1, y1: 2, x2: 21, y2: 12 });
  const { path, heads } = drawLine(el, []);
  return (
    <svg aria-hidden width={22} height={14} viewBox="0 0 22 14" className="overflow-visible">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={width} strokeDasharray={dashOf(dash, width)?.join(" ")} />
      {heads.map((d, i) => <path key={i} d={d} fill="currentColor" />)}
    </svg>
  );
}

/** Lines and arrows to draw. With two elements selected, the one picked joins them. */
export function InsertLine({ disabled, active, joins, onPick }: { disabled: boolean; active: boolean; joins: boolean; onPick: (line: SlideLine) => void }) {
  return (
    <Menu
      trigger={
        <IconButton label={joins ? "Join the two selected elements" : "Insert line or arrow"} disabled={disabled} active={active}>
          <Spline size={16} />
        </IconButton>
      }
      items={LINES.map(({ label, line }) => ({
        label: joins ? `Join with ${/^[AEIOU]/.test(label) ? "an" : "a"} ${label.toLowerCase()}` : label,
        icon: <LineIcon line={line} />,
        onSelect: () => onPick(line),
      }))}
    />
  );
}

const WIDTHS = [1, 2, 3, 4, 6, 8, 12];
const DASHES: { id: LineDash | undefined; label: string }[] = [{ id: undefined, label: "Solid" }, { id: "dash", label: "Dashed" }, { id: "dot", label: "Dotted" }];

/** What all of them have in common, or null when they differ. */
const shared = <T,>(els: SlideElement[], of: (el: SlideElement) => T): T | null => (els.length && els.every((e) => of(e) === of(els[0]!)) ? of(els[0]!) : null);

/** How thick the borders and lines are, and whether they are dashed. */
export function StrokeMenu({ selected, onPatch }: { selected: SlideElement[]; onPatch: (patch: Partial<SlideElement>) => void }) {
  const width = shared(selected, (e) => e.strokeWidth ?? LINE_WIDTH);
  const dash = shared(selected, (e) => e.dash ?? "solid");
  return (
    <Menu
      trigger={
        <IconButton label="Width and dashes of lines and borders" disabled={!selected.length}>
          <Minus size={16} strokeWidth={3.5} />
        </IconButton>
      }
      items={[
        ...WIDTHS.map((w): MenuItem => ({ label: `${w} px`, icon: <LineIcon line={{}} width={w} />, checked: width === w, onSelect: () => onPatch({ strokeWidth: w === LINE_WIDTH ? undefined : w }) })),
        ...DASHES.map((d, i): MenuItem => ({ label: d.label, icon: <LineIcon line={{}} width={2} dash={d.id} />, separator: i === 0, checked: dash === (d.id ?? "solid"), onSelect: () => onPatch({ dash: d.id }) })),
      ]}
    />
  );
}

/** The Line menu, shown while only lines are selected: how they run and what is at their ends. */
export function LineMenu({ selected, onLine }: { selected: SlideElement[]; onLine: (patch: Partial<SlideLine>) => void }) {
  const has = <K extends "route" | "start" | "end">(key: K) => shared(selected, (e) => e.line?.[key] ?? "none");
  const ends = (key: "start" | "end", where: string): MenuItem[] => ([[undefined, `Nothing at the ${where}`], ["arrow", `Arrow at the ${where}`], ["dot", `Dot at the ${where}`]] as const).map(([kind, label], i) => ({
    label, icon: <LineIcon line={{ [key]: kind }} />, separator: i === 0, checked: has(key) === (kind ?? "none"), onSelect: () => onLine({ [key]: kind }),
  }));
  return (
    <Menu
      trigger={
        <Button variant="ghost" size="sm" className="h-8">
          <Spline size={15} /> Line <ChevronDown size={13} className="text-muted" />
        </Button>
      }
      items={[
        ...([[undefined, "Straight"], ["elbow", "Angled"], ["curved", "Curved"]] as const).map(([route, label]) => ({
          label, icon: <LineIcon line={{ route }} />, checked: has("route") === (route ?? "none"), onSelect: () => onLine({ route }),
        })),
        ...ends("start", "start"),
        ...ends("end", "end"),
        { label: "Turn around", separator: true, onSelect: () => onLine({ start: selected[0]!.line?.end, end: selected[0]!.line?.start }), disabled: selected.length !== 1 },
      ]}
    />
  );
}
