import * as React from "react";
import { listDepth, listMarks, parasOf, safeLink, type MasterSlide, type ListMark, type SlideElement, type TextPara } from "@gleamsuite/core";
import { BULLET_FONT, LINE_HEIGHT, lineSize, linkColor, listStep, lookOf, markLook, resolveText, type ResolvedText } from "@gleamsuite/core/slides";
// The fonts a box can be set in; the browser only loads the ones a slide uses.
import "@/components/docs/fonts";
import "./slides.css";

type Css = React.CSSProperties & Record<`--${string}`, string | number | undefined>;

/** The look of a whole box, which its words follow unless they have their own. */
export function textCss(el: SlideElement, master: MasterSlide): React.CSSProperties {
  const t = resolveText(el, master);
  return {
    color: t.color,
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    fontWeight: t.bold ? 700 : 400,
    fontStyle: t.italic ? "italic" : "normal",
    textAlign: t.align,
    lineHeight: LINE_HEIGHT,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  };
}

/** Style of one paragraph. The editor on the slide uses it too, so text stays where it is when editing starts. */
export function paraCss(p: TextPara, box: ResolvedText): Css {
  const css: Css = {};
  if (p.align && p.align !== box.align) css.textAlign = p.align;
  const size = lineSize(p, box);
  if (size !== box.fontSize) css.fontSize = size;
  if (p.list) {
    const step = listStep(box);
    const mark = markLook(p, box);
    css.paddingLeft = step * listDepth(p);
    css["--step"] = `${step}px`;
    css["--mark-color"] = mark.color;
    css["--mark-size"] = `${mark.fontSize}px`;
    // Bullets are drawn in one font, as they are tiny or missing in some; PowerPoint does the same.
    css["--mark-font"] = p.list === "bullet" ? BULLET_FONT : mark.fontFamily;
    css["--mark-weight"] = mark.bold ? 700 : 400;
    css["--mark-style"] = mark.italic ? "italic" : "normal";
  }
  return css;
}

function runCss(look: ResolvedText, box: ResolvedText): React.CSSProperties | undefined {
  const css: React.CSSProperties = {};
  if (look.color !== box.color) css.color = look.color;
  if (look.fontFamily !== box.fontFamily) css.fontFamily = look.fontFamily;
  if (look.fontSize !== box.fontSize) css.fontSize = look.fontSize;
  if (look.bold !== box.bold) css.fontWeight = look.bold ? 700 : 400;
  if (look.italic !== box.italic) css.fontStyle = look.italic ? "italic" : "normal";
  // A line under a whole box cannot be taken away from some of its words, so it is always drawn on the words.
  const lines = [look.underline && "underline", look.strike && "line-through"].filter(Boolean).join(" ");
  if (lines) css.textDecoration = lines;
  return Object.keys(css).length ? css : undefined;
}

/** The text of a box. `links` makes its links open; elsewhere they only look like links. */
export function RichText({ el, master, links }: { el: SlideElement; master: MasterSlide; links?: boolean }) {
  const box = resolveText(el, master);
  const paras = parasOf(el);
  const marks: (ListMark | null)[] = listMarks(paras);
  const accent = linkColor(el, master);
  return (
    <div style={textCss(el, master)}>
      {paras.map((p, i) => (
        <div key={i} className="slides-para" data-mark={marks[i]?.text} style={paraCss(p, box)}>
          {p.runs.length === 0 && <br />}
          {p.runs.map((r, k) => {
            const href = safeLink(r.link);
            const css = runCss(lookOf(r, box, accent), { ...box, fontSize: lineSize(p, box) });
            if (href && links) {
              return (
                <a key={k} href={href} target="_blank" rel="noopener noreferrer" style={css}>
                  {r.text}
                </a>
              );
            }
            return css ? <span key={k} style={css}>{r.text}</span> : <React.Fragment key={k}>{r.text}</React.Fragment>;
          })}
        </div>
      ))}
    </div>
  );
}
