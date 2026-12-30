// A small made-up music library for the Music clip: covers, tags, and one song that is really played, all made here, so
// nothing in the clip belongs to anybody else. Needs ffmpeg.
//
//   node demo-songs.mjs <folder>
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const sharp = createRequire(import.meta.url)("sharp");
const run = promisify(execFile);
const out = path.resolve(process.argv[2] ?? "songs");
const RATE = 44100;
const TAU = Math.PI * 2;

/** Artist, album, year, genre, its cover and its songs. The first song of the first album is the one that plays. */
const ALBUMS = [
  ["Willow & the Wires", "Lantern Season", 2025, "Dream pop", "lantern", ["Lantern Season", "Paper Moths", "Slow Harbor", "Ninety Steps", "Kite Weather", "Home by Dark"]],
  ["Ada Fennimore", "Tide Tables", 2023, "Folk", "tide", ["Low Water", "Salt on the Glass", "Tide Tables", "The Ferry Clock", "Marram"]],
  ["Night Bus Trio", "Last Stop, First Light", 2021, "Jazz", "bus", ["Depot", "Rain on Route 9", "Last Stop, First Light", "Transfer", "Windowseat"]],
  ["Marigold Static", "Greenhouse Radio", 2024, "Electronic", "green", ["Seedlings", "Greenhouse Radio", "Photosynth", "Dew Point", "Glasswork"]],
  ["The Paper Cranes", "Folded Maps", 2020, "Indie", "cranes", ["North by Heart", "Folded Maps", "Crease", "Small Roads"]],
  ["Otto Venn", "Overlap", 2022, "Ambient", "venn", ["A and B", "Overlap", "Everything Else"]],
  ["Copper Kettle Club", "Second Breakfast", 2019, "Swing", "kettle", ["Second Breakfast", "Marmalade", "Boil and Bubble", "Toast to the Coast"]],
  ["Juniper Falls", "Far Field", 2025, "Country", "field", ["Far Field", "Fence Posts", "Harvest Radio", "Long Way Round"]],
];

const COVERS = {
  lantern: `<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#1b1446"/><stop offset=".6" stop-color="#7b3f8f"/><stop offset="1" stop-color="#f08a5d"/></linearGradient><radialGradient id="l"><stop stop-color="#fff3c4"/><stop offset=".35" stop-color="#ffc65c" stop-opacity=".9"/><stop offset="1" stop-color="#ff9d3c" stop-opacity="0"/></radialGradient></defs><rect width="600" height="600" fill="url(#g)"/>${[[150, 170, 70], [330, 110, 44], [460, 230, 92], [240, 330, 118], [90, 400, 50], [420, 420, 60]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r * 1.5}" fill="url(#l)"/><rect x="${x - r * 0.3}" y="${y - r * 0.4}" width="${r * 0.6}" height="${r * 0.8}" rx="${r * 0.18}" fill="#ffe6a3"/>`).join("")}<path d="M0 520Q150 470 300 515T600 495V600H0Z" fill="#150f36"/>`,
  tide: `<rect width="600" height="600" fill="#f3e7d3"/><circle cx="300" cy="230" r="120" fill="#e8694a"/>${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M0 ${300 + i * 52}q75 -40 150 0t150 0 150 0 150 0V600H0Z" fill="${["#9cc5c4", "#78adb0", "#54939b", "#357785", "#1e5b6d", "#103f51"][i]}"/>`).join("")}`,
  bus: `<rect width="600" height="600" fill="#10212e"/><rect y="400" width="600" height="200" fill="#f2b33d"/><rect x="90" y="180" width="420" height="250" rx="44" fill="#d8472f"/>${[0, 1, 2, 3].map((i) => `<rect x="${122 + i * 92}" y="218" width="74" height="88" rx="14" fill="${i === 2 ? "#fff1b8" : "#27485c"}"/>`).join("")}<circle cx="190" cy="430" r="42" fill="#0a141c"/><circle cx="410" cy="430" r="42" fill="#0a141c"/><circle cx="190" cy="430" r="16" fill="#cfd8dc"/><circle cx="410" cy="430" r="16" fill="#cfd8dc"/>`,
  green: `<rect width="600" height="600" fill="#0c3b2e"/>${Array.from({ length: 9 }, (_, i) => `<ellipse cx="300" cy="300" rx="${40 + i * 6}" ry="${270 - i * 12}" fill="none" stroke="${i % 2 ? "#ffba49" : "#6fd08c"}" stroke-width="9" transform="rotate(${i * 20} 300 300)"/>`).join("")}<circle cx="300" cy="300" r="56" fill="#ff5d73"/>`,
  cranes: `<rect width="600" height="600" fill="#f7c8c2"/><path d="M90 420 300 130 340 330Z" fill="#fff"/><path d="M340 330 300 130 520 300Z" fill="#f2f2f5"/><path d="M90 420 340 330 300 470Z" fill="#d9dbe6"/><path d="M340 330 520 300 430 400 300 470Z" fill="#c1c5d6"/><path d="M430 400 545 380 470 430Z" fill="#e04f5f"/>`,
  venn: `<rect width="600" height="600" fill="#ece9e2"/><circle cx="230" cy="300" r="165" fill="#3c6fe0"/><circle cx="370" cy="300" r="165" fill="#ffb700" style="mix-blend-mode:multiply" opacity=".9"/>`,
  kettle: `<rect width="600" height="600" fill="#ffd9a0"/>${Array.from({ length: 12 }, (_, i) => `<path d="M300 300 250 -200H350Z" fill="#ffc676" transform="rotate(${i * 30} 300 300)"/>`).join("")}<path d="M170 400Q170 220 300 220T430 400Z" fill="#b4532a"/><rect x="150" y="396" width="300" height="34" rx="17" fill="#8a3b1c"/><circle cx="300" cy="205" r="22" fill="#8a3b1c"/><path d="M420 330 510 265" stroke="#b4532a" stroke-width="30" stroke-linecap="round"/><path d="M200 235Q300 90 400 235" fill="none" stroke="#5b2814" stroke-width="18"/>`,
  field: `<defs><linearGradient id="f" x2="0" y2="1"><stop stop-color="#5b8fd6"/><stop offset="1" stop-color="#ffe2b0"/></linearGradient></defs><rect width="600" height="600" fill="url(#f)"/>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M300 330 ${-260 + i * 160} 600H${-160 + i * 160}Z" fill="${i % 2 ? "#c98a2b" : "#e5ad3f"}"/>`).join("")}<path d="M0 330H600V350H0Z" fill="#6b7f3a"/><path d="M420 330V240L455 205 490 240V330Z" fill="#a8322a"/>`,
};

/** What is sung in the song that plays. It has no singer here, so the words only stand there in time. */
const WORDS = [
  [2, "Hang a lantern by the water"], [6, "Hang another by the door"], [10, "We were kids with paper pockets"], [14, "Who could want for any more"],
  [18, "And the lights go up like questions"], [22, "And the dark says let them in"], [26, "It is lantern season, darling"], [30, "Let the evening begin"],
  [36, "Hang a lantern by the water"], [40, "Hang another by the door"], [44, "It is lantern season, darling"], [48, "Now we don't need any more"],
];

/** Drums, a bass, warm chords and a bell: enough for the light to have something to dance to. */
function song(seconds) {
  const n = seconds * RATE;
  const [left, right] = [new Float32Array(n), new Float32Array(n)];
  const beat = 60 / 112;
  const chords = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]];
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const add = (at, long, side, f) => {
    const from = Math.floor(at * RATE);
    for (let i = 0; i < long * RATE && from + i < n; i++) {
      const v = f(i / RATE, i);
      left[from + i] += v * (1 - side);
      right[from + i] += v * (1 + side);
    }
  };
  const bars = Math.floor(seconds / (beat * 4));
  for (let bar = 0; bar < bars; bar++) {
    const at = bar * beat * 4;
    const chord = chords[bar % 4];
    const full = bar >= 2;
    chord.forEach((m, k) => add(at, beat * 4.3, (k - 1.5) * 0.3, (t) => {
      const swell = Math.min(1, t / 0.5) * Math.min(1, (beat * 4.3 - t) / 0.4);
      const f = hz(m);
      return 0.032 * swell * (Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 1.004 * 2 * t) + 0.3 * Math.sin(TAU * f * 0.997 * 3 * t));
    }));
    for (let b = 0; b < 4; b++) {
      const now = at + b * beat;
      if (full) add(now, 0.3, 0, (t) => 0.5 * Math.exp(-t * 14) * Math.sin(TAU * (46 * t + 9 * (1 - Math.exp(-t * 28)))));
      if (full && b % 2) add(now, 0.2, 0.1, (t) => 0.16 * Math.exp(-t * 20) * (Math.random() * 2 - 1));
      if (full) add(now + beat / 2, 0.06, -0.25, (t) => 0.06 * Math.exp(-t * 70) * (Math.random() * 2 - 1));
      for (const half of [0, 0.5]) add(now + half * beat, beat * 0.46, 0, (t) => 0.17 * Math.exp(-t * 5) * Math.sin(TAU * hz(chord[0] - 24 + (half && b === 3 ? 12 : 0)) * t));
    }
    const tune = [3, 2, 1, 2, 3, 1, 2, 0];
    if (bar >= 1) tune.forEach((k, i) => (i + bar) % 5 && add(at + (i * beat) / 2, 1.1, i % 2 ? 0.4 : -0.4, (t) => 0.07 * Math.exp(-t * 4.2) * (Math.sin(TAU * hz(chord[k] + 12) * t) + 0.4 * Math.sin(TAU * hz(chord[k] + 24) * t))));
  }
  const wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    wav.writeInt16LE(Math.round(Math.tanh(left[i] * 1.25) * 32000), 44 + i * 4);
    wav.writeInt16LE(Math.round(Math.tanh(right[i] * 1.25) * 32000), 46 + i * 4);
  }
  return wav;
}

mkdirSync(out, { recursive: true });
const played = path.join(out, ".song.wav");
writeFileSync(played, song(192));
const jobs = [];
for (const [a, [artist, album, year, genre, cover, songs]] of ALBUMS.entries()) {
  const dir = path.join(out, artist, album);
  mkdirSync(dir, { recursive: true });
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="1000" height="1000">${COVERS[cover]}</svg>`)).jpeg({ quality: 90 }).toFile(path.join(dir, "cover.jpg"));
  songs.forEach((title, i) => {
    const plays = !a && !i;
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")} ${title}.mp3`);
    const from = plays ? ["-i", played] : ["-f", "lavfi", "-t", String(158 + ((a * 37 + i * 53) % 130)), "-i", `anoisesrc=color=brown:amplitude=0.02:sample_rate=22050`];
    const tags = Object.entries({ title, artist, album_artist: artist, album, date: year, genre, track: `${i + 1}/${songs.length}` }).flatMap(([k, v]) => ["-metadata", `${k}=${v}`]);
    jobs.push(() => run("ffmpeg", ["-y", "-loglevel", "error", ...from, ...tags, "-b:a", plays ? "192k" : "32k", file]));
    if (plays) writeFileSync(file.replace(/mp3$/, "lrc"), WORDS.map(([s, t]) => `[00:${String(s).padStart(2, "0")}.00]${t}`).join("\n") + "\n");
  });
}
await Promise.all(Array.from({ length: availableParallelism() }, async () => { while (jobs.length) await jobs.pop()(); }));
console.log(`${ALBUMS.length} albums in ${out}`);
