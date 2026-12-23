import {
  LABEL_SIZE, fromMarkdown, layoutDiagram, newId, shapeFields, withParas,
  type Area, type DiagramLine, type MasterSlide, type ShapeChoice, type SlideElement,
} from "@gleamsuite/core";
import { clean } from "./model";
import { textBoxHeight } from "./textLayout";

export interface Diagram {
  boxes: { text: string; choice: ShapeChoice; fill?: string }[];
  lines: DiagramLine[];
  down: boolean;
  arrows: boolean;
}

const [LARGEST, SMALLEST] = [18, 11];

/** The largest text size at which the words of every box fit, without breaking one in two. */
function sizeFor(boxes: SlideElement[], master: MasterSlide): number {
  const fits = (el: SlideElement, fontSize: number) => {
    if (textBoxHeight({ ...el, fontSize }, master) > el.h) return false;
    const line = textBoxHeight({ ...el, rich: undefined, text: "x", fontSize }, master);
    return (el.text ?? "").split(/\s+/).every((word) => !word || textBoxHeight({ ...el, rich: undefined, text: word, fontSize }, master) <= line);
  };
  for (let size = LARGEST; size > SMALLEST; size--) if (boxes.every((el) => fits(el, size))) return size;
  return SMALLEST;
}

/** The shapes, lines and labels of a diagram in this space, the boxes first; null when it does not fit. */
export function diagramElements({ boxes, lines, down, arrows }: Diagram, area: Area, z: number, master: MasterSlide): SlideElement[] | null {
  const plan = boxes.map((b) => ({ text: b.text, ...shapeFields(b.choice) }));
  const made = layoutDiagram(plan, lines, area, down) ?? layoutDiagram(plan, lines, area, !down);
  if (!made) return null;
  const shapes = boxes.map((b, i): SlideElement => withParas({ id: newId(), ...shapeFields(b.choice), ...made.boxes[i]!, fill: b.fill, z: z++ }, fromMarkdown(b.text, { lists: false })));
  const fontSize = sizeFor(shapes, master);
  const joins = lines.map((l, i): SlideElement => ({
    id: newId(), type: "line", x: 0, y: 0, w: 0, h: 0, z: z++,
    line: { route: "elbow", ...(arrows ? { end: "arrow" } : {}), from: { id: shapes[l.from]!.id, side: made.lines[i]!.from }, to: { id: shapes[l.to]!.id, side: made.lines[i]!.to } },
  }));
  const labels = lines.flatMap((l, i): SlideElement[] => {
    const at = made.lines[i]!.label;
    return l.label && at ? [{ id: newId(), type: "text", ...at, text: l.label, fontSize: LABEL_SIZE, align: "center", z: z++ }] : [];
  });
  return [...shapes.map((s) => ({ ...s, fontSize })), ...joins, ...labels].map((el) => clean(el));
}
