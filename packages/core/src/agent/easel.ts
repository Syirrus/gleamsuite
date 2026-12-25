/*
 * What pictures of a file are drawn with: the canvas of a browser, or the one a server has.
 */

/** What is used of a canvas's drawing context. Outlines and pictures are whatever the easel made. */
export interface Pen {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  fill(outline?: never): void;
  stroke(outline?: never): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, most?: number): void;
  setLineDash(dashes: number[]): void;
  drawImage(picture: never, x: number, y: number, w: number, h: number): void;
}

export interface Easel {
  canvas(width: number, height: number): { pen: Pen; jpeg: (quality: number) => string | null } | null;
  /** An outline written as in an SVG path. */
  path(d: string): never;
  /** A picture by its address, ready to be drawn; null when it cannot be had. */
  picture(src: string): Promise<never | null>;
  /** Makes these fonts ready: a canvas does not wait for them, and would draw in another. */
  fonts(families: string[]): Promise<void>;
}
