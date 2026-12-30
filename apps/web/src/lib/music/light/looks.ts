import { at, BANDS, blend, clamp, glow, ground, mix, ray, rgb, TAU, WHITE, type Scene } from "./brush";

/* The pictures that are drawn with a plain pen. The tunnel has a file of its own. */

const LAST = BANDS - 1;
const stars = Array.from({ length: 90 }, (_, i) => [(i * 0.61803) % 1, ((i * 0.7548) % 1) ** 1.4, 0.5 + ((i * 0.37) % 1) * 1.1, 32 + (((i * 13) % BANDS) % 16)] as const);

/** Curtains of light, each fed by a part of the sound. */
export function aurora(s: Scene) {
  const { x, w: W, t, sound, paint: p } = s;
  ground(s);
  const tall = s.bottom - s.top;
  const colours = [blend(p.c, p.b, 0.35), p.b, p.a, p.c];
  const n = Math.min(170, Math.ceil(W / 3));
  const w = W / n;
  x.fillStyle = "#fff";
  for (const [u, v, r, b] of stars) {
    x.globalAlpha = Math.min(1, 0.2 + sound.slow[b]! * 0.8);
    x.beginPath();
    x.arc(u * W, s.top + v * tall * 0.7, r * (1 + sound.band[b]! * 0.8), 0, TAU);
    x.fill();
  }
  x.globalCompositeOperation = "lighter";
  const r = Math.max(W, tall) * (0.55 + sound.bass * 0.35);
  x.globalAlpha = 0.12 + sound.bass * 0.4;
  x.drawImage(glow(p.b), W / 2 - r * 1.3, s.bottom - r * 0.75, r * 2.6, r * 1.5);
  for (let k = 0; k < 4; k++) {
    const im = ray(colours[k]!);
    const deep = 0.56 + k * 0.115;
    const pace = 0.1 + k * 0.035;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const phase = u * (3.2 + k * 0.7) + k * 1.9;
      const sway = Math.sin(phase + t * pace * 2) * 0.075 + Math.sin(phase * 2.3 - t * pace * 2.7) * 0.032;
      const e = at(sound.slow, clamp(k * 11 + (Math.sin(u * 6 + k + t * 0.13) * 0.5 + 0.5) * 13, 0, LAST));
      const q = at(sound.band, clamp(k * 11 + (Math.sin(u * 11 - k * 2 + t * 0.09) * 0.5 + 0.5) * 13, 0, LAST));
      const fold = 0.62 + 0.38 * Math.sin(u * 46 + Math.sin(u * 9 + t * 0.7) * 3.5 + k * 2 + t * 0.35);
      const h = tall * (0.16 + e * 0.42 + q * 0.16) * (0.7 + 0.3 * fold);
      const y = s.top + tall * (deep + sway * (1 + sound.bass * 0.35));
      x.globalAlpha = clamp((0.1 + e * 0.5 + q * 0.42) * fold * Math.sin(Math.PI * clamp(u * 1.04 - 0.02)) ** 0.35);
      x.drawImage(im, i * w - 0.6, y - h, w + 1.2, h * 1.06);
    }
  }
  x.globalAlpha = 1;
  x.globalCompositeOperation = "source-over";
}

/** The last seconds of the song as a land that comes towards you. */
export function ridges(s: Scene) {
  const { x, w: W, t, sound, paint: p } = s;
  ground(s);
  const [rows, step] = [34, 0.085];
  const tall = s.bottom - s.top;
  const [top, end] = [mix(s.top, s.bottom, 0.17), mix(s.top, s.bottom, 0.99)];
  const shift = (t % step) / step;
  const r = tall * 0.5;
  x.globalAlpha = Math.min(1, 0.32 + sound.bass * 0.5);
  x.drawImage(glow(p.b), W / 2 - r, top - r * 0.75, r * 2, r * 1.5);
  x.globalAlpha = 1;
  x.fillStyle = rgb(blend(p.a, p.b, 0.35));
  x.beginPath();
  x.arc(W / 2, top + 4, Math.min(W * 0.16, tall * 0.16) * (1 + sound.bass * 0.16), 0, TAU);
  x.fill();
  const n = 64;
  for (let k = rows; k >= 0; k--) {
    const z = (k + shift) / rows;
    const near = 1 - z;
    const y = mix(top, end, near ** 1.75);
    const wide = mix(0.62, 1.32, near);
    const hi = mix(0.055, 0.34, near ** 1.3) * tall;
    const then = Math.floor(t / step) * step - k * step;
    const line = new Path2D();
    let [px, py] = [0, 0];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const m = Math.abs(u - 0.5) * 2;
      const [qx, qy] = [W / 2 + (u - 0.5) * W * wide, y - sound.raw(then, m ** 0.85 * LAST) ** 1.5 * hi * (1 - m ** 3 * 0.55)];
      if (!i) line.moveTo(qx, qy);
      else line.quadraticCurveTo(px, py, (px + qx) / 2, (py + qy) / 2);
      [px, py] = [qx, qy];
    }
    line.lineTo(px, py);
    const c = blend(p.c, p.a, near);
    // Filled, so that a ridge hides what lies behind it.
    const land = new Path2D(line);
    land.lineTo(W * 1.4, y + hi + 30);
    land.lineTo(-W * 0.4, y + hi + 30);
    x.fillStyle = rgb(blend(p.g, p.c, 0.04 + z * 0.14));
    x.fill(land);
    x.strokeStyle = rgb(blend(c, WHITE, near * 0.25), mix(0.2, 1, near));
    x.lineWidth = mix(0.8, 2.3, near);
    x.stroke(line);
  }
  x.fillStyle = rgb(p.g);
  x.fillRect(0, end + 2, W, s.h);
}

/** The cover turns, and the sound stands around it. */
export function halo(s: Scene) {
  const { x, t, sound, paint: p } = s;
  ground(s);
  const [cx, cy] = [s.w / 2, (s.top + s.bottom) / 2];
  const R = Math.min(s.w * 0.42, (s.bottom - s.top) * 0.46);
  const r = R * (0.5 + sound.bass * 0.075);
  x.globalCompositeOperation = "lighter";
  let q = R * (1.75 + sound.bass * 1.1);
  x.globalAlpha = Math.min(1, 0.25 + sound.bass * 0.5);
  x.drawImage(glow(p.b), cx - q, cy - q, q * 2, q * 2);
  q = R * 1.25;
  x.globalAlpha = Math.min(1, 0.15 + sound.high * 0.8);
  x.drawImage(glow(p.a), cx - q, cy - q, q * 2, q * 2);
  x.globalAlpha = 1;
  const n = 144;
  x.lineCap = "round";
  x.lineWidth = Math.max(2, ((r * TAU) / n) * 0.52);
  for (let i = 0; i < n; i++) {
    const m = Math.abs(((i / n + 0.5) % 1) - 0.5) * 2;
    const v = at(sound.band, m * LAST);
    const top = at(sound.peak, m * LAST);
    const turn = (i / n) * TAU + Math.PI / 2 + t * 0.045;
    const [co, si] = [Math.cos(turn), Math.sin(turn)];
    const from = r * 1.09 + 3;
    const to = from + R * 0.62 * v ** 1.4;
    x.strokeStyle = rgb(blend(blend(p.b, p.a, clamp(m * 1.6)), p.c, clamp(m * 1.6 - 0.7)), 0.95);
    x.beginPath();
    x.moveTo(cx + co * from, cy + si * from);
    x.lineTo(cx + co * to, cy + si * to);
    x.stroke();
    const d = from + R * 0.62 * top ** 1.4 + 7;
    x.fillStyle = "rgba(255,255,255,.55)";
    x.beginPath();
    x.arc(cx + co * d, cy + si * d, 1.3, 0, TAU);
    x.fill();
  }
  x.globalCompositeOperation = "source-over";
  x.save();
  x.beginPath();
  x.arc(cx, cy, r, 0, TAU);
  if (s.cover) {
    x.clip();
    x.translate(cx, cy);
    x.rotate(t * 0.12);
    x.drawImage(s.cover, -r, -r, r * 2, r * 2);
  } else {
    x.fillStyle = rgb(blend(p.g, p.b, 0.35));
    x.fill();
  }
  x.restore();
}

export function bars(s: Scene) {
  const { x, w: W, sound, paint: p } = s;
  ground(s);
  const n = W < 560 ? 24 : 48;
  const each = BANDS / n;
  const w = Math.min(W - 36, 1100);
  const step = w / n;
  const wide = step * 0.64;
  const x0 = (W - w) / 2 + (step - wide) / 2;
  const floor = mix(s.top, s.bottom, 0.76);
  const hi = (floor - s.top) * 0.97;
  const fill = x.createLinearGradient(0, floor - hi, 0, floor);
  fill.addColorStop(0, rgb(blend(p.a, WHITE, 0.35)));
  fill.addColorStop(0.35, rgb(p.a));
  fill.addColorStop(0.72, rgb(p.b));
  fill.addColorStop(1, rgb(blend(p.b, p.g, 0.35)));
  const mirror = x.createLinearGradient(0, floor, 0, floor + hi * 0.3);
  mirror.addColorStop(0, rgb(p.b, 0.42));
  mirror.addColorStop(1, rgb(p.b, 0));
  const most = (of: Float32Array, i: number) => {
    let v = 0;
    for (let j = 0; j < each; j++) v = Math.max(v, of[i * each + j]!);
    return v;
  };
  x.globalCompositeOperation = "lighter";
  for (let i = 0; i < n; i++) {
    const v = most(sound.band, i);
    if (v <= 0.35) continue;
    const q = step * 4.2;
    x.globalAlpha = (v - 0.35) * 0.5;
    x.drawImage(glow(blend(p.b, p.a, v)), x0 + i * step + wide / 2 - q, floor - hi * v - q, q * 2, q * 2);
  }
  x.globalAlpha = 1;
  x.globalCompositeOperation = "source-over";
  for (let i = 0; i < n; i++) {
    const [v, top] = [most(sound.band, i), most(sound.peak, i)];
    const X = x0 + i * step;
    const h = Math.max(wide, hi * v);
    x.fillStyle = fill;
    x.beginPath();
    x.roundRect(X, floor - h, wide, h, [wide / 2, wide / 2, 3, 3]);
    x.fill();
    x.fillStyle = mirror;
    x.beginPath();
    x.roundRect(X, floor + 4, wide, h * 0.3, [3, 3, wide / 2, wide / 2]);
    x.fill();
    if (top <= v + 0.02) continue;
    x.fillStyle = "rgba(255,255,255,.75)";
    x.beginPath();
    x.roundRect(X, floor - hi * top - 7, wide, 3, 1.5);
    x.fill();
  }
}
