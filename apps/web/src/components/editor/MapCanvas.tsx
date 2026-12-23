"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import * as React from "react";
import { LngLatBounds, Map as LibreMap, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import { routeLine, type MapView, type Route } from "@gleamsuite/core";

/*
 * The map itself. Only loaded when an answer has one, since the program that draws it is large. Every piece of map
 * comes through the workspace's own server, so the map service never sees who is looking.
 */

setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

const loaded = new Map<string, Promise<StyleSpecification>>();
/** How the map looks, light or dark, with this server's address filled in. */
function styleOf(theme: "light" | "dark"): Promise<StyleSpecification> {
  let style = loaded.get(theme);
  if (!style) {
    style = fetch(`/api/ai/map/style/${theme}`).then(async (res) => {
      if (!res.ok) throw new Error("no map");
      return JSON.parse((await res.text()).replaceAll("{gleamsuite}", location.origin)) as StyleSpecification;
    });
    loaded.set(theme, style);
    style.catch(() => loaded.delete(theme));
  }
  return style;
}

/** Everything the map should have in view. */
function frame(map: MapView, route: Route | undefined): LngLatBounds {
  const box = new LngLatBounds();
  if (route) {
    for (const p of routeLine(route.shape)) box.extend(p);
    return box;
  }
  for (const p of map.places) {
    // A country with islands on the other side of the world would show the whole globe.
    if (p.box && map.places.length === 1 && !map.from && p.box[2] - p.box[0] < 100 && p.box[2] > p.box[0]) box.extend(p.box);
    else box.extend([p.lon, p.lat]);
  }
  if (map.from) box.extend([map.from.lon, map.from.lat]);
  return box;
}

const PADDING = { top: 48, bottom: 36, left: 44, right: 44 };
const closest = (map: MapView) => (map.places.length === 1 && map.places[0]!.box ? (map.places[0]!.box[2] - map.places[0]!.box[0] >= 100 ? 3 : 15.4) : 15);

export default function MapCanvas({ map, route, picked, dark, onPick, onFail }: { map: MapView; route?: Route; picked: string | null; dark: boolean; onPick: (id: string) => void; onFail: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const live = React.useRef<LibreMap | null>(null);
  const pins = React.useRef(new Map<string, HTMLElement>());
  const [ready, setReady] = React.useState(false);
  const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const handlers = React.useRef({ onPick, onFail });
  React.useEffect(() => {
    handlers.current = { onPick, onFail };
  });
  const first = React.useRef({ map, route });

  // The map is built once for each look; places never change while it stands.
  React.useEffect(() => {
    let gone = false;
    let m: LibreMap | null = null;
    const signs = pins.current;
    styleOf(dark ? "dark" : "light")
      .then((style) => {
        if (gone || !box.current) return;
        const { map, route } = first.current;
        m = new LibreMap({
          container: box.current,
          style,
          bounds: frame(map, route),
          fitBoundsOptions: { padding: PADDING, maxZoom: closest(map) },
          attributionControl: { compact: false },
          // Scrolling the page past the map scrolls the page; zooming takes ⌘ or two fingers, and the map says so.
          cooperativeGestures: true,
          dragRotate: false,
          pitchWithRotate: false,
          rollEnabled: false,
        });
        live.current = m;
        m.touchZoomRotate.disableRotation();
        m.keyboard.disableRotation();
        m.addControl(new NavigationControl({ showCompass: false }), "top-right");
        if (map.from) {
          const dot = document.createElement("span");
          dot.className = map.from.me ? "gs-map-me" : "gs-map-start";
          dot.setAttribute("role", "img");
          dot.setAttribute("aria-label", map.from.me ? "You are about here" : map.from.label);
          dot.title = map.from.me ? "You are about here" : map.from.label;
          new Marker({ element: dot }).setLngLat([map.from.lon, map.from.lat]).addTo(m);
        }
        // The nearest is drawn last, so it lies on top where pins crowd.
        for (const [i, p] of [...map.places.entries()].reverse()) {
          const pin = document.createElement("button");
          pin.type = "button";
          pin.className = "gs-map-pin";
          pin.setAttribute("aria-label", `${p.name}${p.address ? `, ${p.address}` : ""}`);
          pin.title = p.name;
          const head = document.createElement("span");
          const number = document.createElement("b");
          number.textContent = map.places.length > 1 ? String(i + 1) : "";
          head.append(number);
          pin.append(head);
          pin.addEventListener("click", (e) => {
            e.stopPropagation();
            handlers.current.onPick(p.id);
          });
          new Marker({ element: pin, anchor: "bottom" }).setLngLat([p.lon, p.lat]).addTo(m);
          signs.set(p.id, pin);
        }
        m.on("style.load", () => !gone && setReady(true));
      })
      .catch(() => !gone && handlers.current.onFail());
    return () => {
      gone = true;
      setReady(false);
      signs.clear();
      live.current = null;
      m?.remove();
    };
  }, [dark]);

  React.useEffect(() => {
    for (const [id, pin] of pins.current) {
      pin.toggleAttribute("data-picked", id === picked);
      if (pin.parentElement) pin.style.zIndex = id === picked ? "2" : "";
    }
    const at = map.places.find((p) => p.id === picked);
    const m = live.current;
    if (!at || !m || !ready || route) return;
    if (!m.getBounds().contains([at.lon, at.lat])) m.easeTo({ center: [at.lon, at.lat], animate: !calm() });
  }, [picked, ready, map, route]);

  React.useEffect(() => {
    const m = live.current;
    if (!m || !ready) return;
    const line = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: route ? routeLine(route.shape) : [] } };
    const source = m.getSource<GeoJSONSource>("gs-route");
    if (source) source.setData(line);
    else if (route) {
      m.addSource("gs-route", { type: "geojson", data: line });
      const css = getComputedStyle(document.documentElement);
      // Under the names of streets and towns, so they stay readable.
      const layers = m.getStyle().layers;
      const names = layers[layers.findLastIndex((l) => l.type !== "symbol") + 1]?.id;
      const layout = { "line-cap": "round" as const, "line-join": "round" as const };
      m.addLayer({ id: "gs-route-edge", type: "line", source: "gs-route", layout, paint: { "line-color": css.getPropertyValue("--surface").trim() || "#fff", "line-width": 9, "line-opacity": 0.9 } }, names);
      m.addLayer({ id: "gs-route-line", type: "line", source: "gs-route", layout, paint: { "line-color": css.getPropertyValue("--accent").trim() || "#2f6f62", "line-width": 5 } }, names);
    }
    if (route) m.fitBounds(frame(map, route), { padding: PADDING, maxZoom: 16, animate: !calm(), duration: 700 });
  }, [route, ready, map]);

  return <div ref={box} className="gs-map size-full" />;
}
