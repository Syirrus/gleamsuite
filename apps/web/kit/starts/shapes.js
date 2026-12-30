// Falling Shapes. Tap to drop one, drag to throw it.
const COLORS = ["#ff6b5e", "#ffb52e", "#2fb58a", "#3d7cf5", "#a35cf0"];
const START = 26;       // shapes at the beginning
const MOST = 120;       // the oldest go when there are more
const BOUNCE = 0.55;    // 0: none, 1: for ever
const GRAVITY = 1;

const { Engine, Bodies, Body, Composite, Mouse, MouseConstraint, Query } = Matter;
document.body.style.cssText = "margin:0;overflow:hidden;background:#fbf4e6;touch-action:none;user-select:none";
const canvas = document.createElement("canvas");
canvas.style.display = "block";
const hint = document.createElement("p");
hint.textContent = "Tap to drop a shape, drag to throw it";
hint.style.cssText = "position:fixed;top:22px;left:16px;right:16px;margin:0;text-align:center;font:600 17px system-ui;color:#4a4336;pointer-events:none;transition:opacity .6s";
document.body.append(canvas, hint);
const pen = canvas.getContext("2d");
const engine = Engine.create();
engine.gravity.y = GRAVITY;

// ---- the walls go along with the window ----
let walls = [];
function fit() {
  const [w, h, thick] = [innerWidth, innerHeight, 200];
  const sharp = Math.min(devicePixelRatio, 2);
  canvas.width = w * sharp;
  canvas.height = h * sharp;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  pen.setTransform(sharp, 0, 0, sharp, 0, 0);
  Composite.remove(engine.world, walls);
  walls = [
    Bodies.rectangle(w / 2, h + thick / 2, w * 3, thick, { isStatic: true }),
    Bodies.rectangle(-thick / 2, h / 2 - h, thick, h * 5, { isStatic: true }),
    Bodies.rectangle(w + thick / 2, h / 2 - h, thick, h * 5, { isStatic: true }),
  ];
  Composite.add(engine.world, walls);
  for (const s of shapes) if (s.position.x > w || s.position.y > h) Body.setPosition(s, { x: Math.min(s.position.x, w - 40), y: Math.min(s.position.y, h - 60) });
}

// ---- the shapes ----
const shapes = [];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
function drop(x, y) {
  const size = 22 + Math.random() * 30;
  const how = { restitution: BOUNCE, friction: 0.3, angle: Math.random() * 6 };
  const shape = pick([
    () => Bodies.circle(x, y, size, how),
    () => Bodies.rectangle(x, y, size * 1.9, size * 1.9, { ...how, chamfer: { radius: 9 } }),
    () => Bodies.polygon(x, y, 3, size * 1.25, { ...how, chamfer: { radius: 7 } }),
    () => Bodies.polygon(x, y, 6, size * 1.1, { ...how, chamfer: { radius: 6 } }),
  ])();
  shape.color = pick(COLORS);
  Composite.add(engine.world, shape);
  shapes.push(shape);
  if (shapes.length > MOST) Composite.remove(engine.world, shapes.shift());
}

fit();
addEventListener("resize", fit);
for (let i = 0; i < START; i++) drop(40 + Math.random() * (innerWidth - 80), -i * 55);

// ---- the finger or the mouse ----
const mouse = Mouse.create(canvas);
Composite.add(engine.world, MouseConstraint.create(engine, { mouse, constraint: { stiffness: 0.18 } }));
canvas.addEventListener("pointerdown", (e) => {
  hint.style.opacity = 0;
  if (!Query.point(shapes, { x: e.clientX, y: e.clientY }).length) drop(e.clientX, e.clientY);
});

// ---- drawing ----
let last = performance.now();
function draw(now) {
  Engine.update(engine, Math.min(1000 / 60, now - last));
  last = now;
  pen.clearRect(0, 0, innerWidth, innerHeight);
  for (const s of shapes) {
    pen.beginPath();
    if (s.circleRadius) pen.arc(s.position.x, s.position.y, s.circleRadius, 0, Math.PI * 2);
    else s.vertices.forEach((v, i) => (i ? pen.lineTo(v.x, v.y) : pen.moveTo(v.x, v.y)));
    pen.closePath();
    pen.fillStyle = s.color;
    pen.fill();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
