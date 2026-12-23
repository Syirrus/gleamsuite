import { kid, num } from "./importText";

const HEX = /^[0-9a-f]{6}$/i;
const NAMED: Record<string, string> = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", gray: "#808080", orange: "#ffa500" };

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0")).join("")}`;

function toHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [l, d] = [(max + min) / 2, max - min];
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function fromHsl([h, s, l]: [number, number, number]): number[] {
  const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  });
}

/** The colours of a PowerPoint theme, by the names its shapes and text use for them. */
export type ThemeColors = Map<string, string>;

/** `scheme` is the theme's list of colours, `map` the master's table of what bg1, tx1 and so on stand for. */
export function themeColors(scheme: Element | null | undefined, map: Element | null | undefined): ThemeColors {
  const colors: ThemeColors = new Map();
  for (const entry of Array.from(scheme?.children ?? [])) {
    const value = kid(entry, "srgbClr")?.getAttribute("val") ?? kid(entry, "sysClr")?.getAttribute("lastClr") ?? "";
    if (HEX.test(value)) colors.set(entry.localName, `#${value.toLowerCase()}`);
  }
  for (const [name, usual] of [["bg1", "lt1"], ["tx1", "dk1"], ["bg2", "lt2"], ["tx2", "dk2"]] as const) {
    const value = colors.get(map?.getAttribute(name) ?? usual);
    if (value) colors.set(name, value);
  }
  return colors;
}

/** The colour inside a fill or a reference to a style, worked out from the theme where it names one of its colours. */
export function colorIn(fill: Element | null | undefined, theme: ThemeColors): string | undefined {
  for (const node of Array.from(fill?.children ?? [])) {
    const val = node.getAttribute("val") ?? "";
    const base =
      node.localName === "srgbClr" ? (HEX.test(val) ? `#${val.toLowerCase()}` : undefined)
      : node.localName === "schemeClr" ? theme.get(val)
      : node.localName === "sysClr" ? (HEX.test(node.getAttribute("lastClr") ?? "") ? `#${node.getAttribute("lastClr")!.toLowerCase()}` : undefined)
      : node.localName === "prstClr" ? NAMED[val]
      : undefined;
    if (!base) continue;
    let rgb: number[] = channels(base);
    for (const change of Array.from(node.children)) {
      const by = num(change.getAttribute("val")) / 100000;
      if (!Number.isFinite(by)) continue;
      if (change.localName === "lumMod" || change.localName === "lumOff") {
        const [h, s, l] = toHsl(rgb as [number, number, number]);
        rgb = fromHsl([h, s, Math.max(0, Math.min(1, change.localName === "lumMod" ? l * by : l + by))]);
      } else if (change.localName === "shade") rgb = rgb.map((c) => (c ** 2.2 * by) ** (1 / 2.2));
      else if (change.localName === "tint") rgb = rgb.map((c) => (1 - (1 - c ** 2.2) * by) ** (1 / 2.2));
    }
    return toHex(rgb);
  }
  return undefined;
}

/** What a shape is filled with: a colour, the first colour of a gradient, "none", or undefined when it does not say. */
export function fillIn(props: Element | null, theme: ThemeColors): string | undefined {
  return colorIn(kid(props, "solidFill"), theme) ?? colorIn(kid(kid(kid(props, "gradFill"), "gsLst"), "gs"), theme) ?? (kid(props, "noFill") ? "none" : undefined);
}
