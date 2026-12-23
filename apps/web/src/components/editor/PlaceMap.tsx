"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import { Bike, Car, ExternalLink, Footprints, LocateFixed, MapPin, Navigation, X } from "lucide-react";
import { TRAVEL_BY, distance, duration, kmBetween, type MapView, type Place, type Point, type Route, type TravelBy } from "@gleamsuite/core";
import { Button, Input, Spinner, cn } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { canLocate, keepWhereabouts, locate, pageLanguage, startOf, useWhereabouts, usesMiles, type Whereabouts } from "@/lib/whereabouts";

const MapCanvas = dynamic(() => import("./MapCanvas"), { ssr: false, loading: () => <div className="size-full animate-pulse bg-surface-2" /> });

const WAYS: Record<TravelBy, { label: string; icon: typeof Car }> = { car: { label: "Car", icon: Car }, bike: { label: "Bike", icon: Bike }, walk: { label: "Walk", icon: Footprints } };
const KINDS: Record<string, string> = { N: "node", W: "way", R: "relation" };
/** The place's own page on OpenStreetMap, from the id its results carry. */
const pageOf = (p: Place) => (/^[NWR]\d+$/.test(p.id) ? `https://www.openstreetmap.org/${KINDS[p.id[0]!]}/${p.id.slice(1)}` : `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=17/${p.lat}/${p.lon}`);

const onTheme = (changed: () => void) => {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => watch.disconnect();
};
const useDark = () => React.useSyncExternalStore(onTheme, () => document.documentElement.classList.contains("dark"), () => false);

/** Asks the server for the way between two points. */
export const fetchRoute = async (from: Point, to: Place, by: TravelBy): Promise<Route> => {
  const { route } = await api<{ route: Omit<Route, "to"> }>("/ai/route", { body: { from: { lat: from.lat, lon: from.lon }, to: { lat: to.lat, lon: to.lon }, by, lang: pageLanguage() } });
  return { ...route, to: to.id };
};

/** The places of an answer on a map, with a list beside them and the way to any of them. */
export function PlaceMap({ map: given, page }: { map: MapView; page: boolean }) {
  const dark = useDark();
  const kept = useWhereabouts();
  const [miles] = React.useState(usesMiles);
  /** Where a route starts once the person lets the browser say it here, when the answer itself had no start. */
  const [start, setStart] = React.useState<MapView["from"]>(undefined);
  const map = React.useMemo<MapView>(() => (given.from || !start ? given : { ...given, from: start, places: given.places.map((p) => ({ ...p, km: kmBetween(start, p) })) }), [given, start]);
  const [picked, setPicked] = React.useState<string | null>(given.route?.to ?? null);
  const [route, setRoute] = React.useState<Route | undefined>(given.route);
  const [by, setBy] = React.useState<TravelBy>(given.route?.by ?? "car");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [steps, setSteps] = React.useState(false);
  const [more, setMore] = React.useState(false);
  /** A route was asked for, and there is no start yet. */
  const [asking, setAsking] = React.useState<{ to: Place; way: TravelBy } | null>(null);
  const asked = React.useRef(0);

  const go = async (to: Place, way: TravelBy, said: Whereabouts | null = kept) => {
    const n = ++asked.current;
    if (!map.from && !said) return setAsking({ to, way });
    setAsking(null);
    setBusy(to.id);
    setProblem(null);
    setPicked(to.id);
    setBy(way);
    try {
      let from = map.from;
      if (!from) {
        from = await startOf(said!);
        if (n !== asked.current) return;
        setStart(from);
        keepWhereabouts(said);
      }
      const found = await fetchRoute(from, to, way);
      if (n === asked.current) setRoute(found);
    } catch (err) {
      if (n !== asked.current) return;
      setRoute(undefined);
      setProblem(errorMessage(err));
    } finally {
      if (n === asked.current) setBusy(null);
    }
  };
  const clear = () => {
    asked.current++;
    setRoute(undefined);
    setBusy(null);
    setProblem(null);
    setSteps(false);
  };
  const target = map.places.find((p) => p.id === (route?.to ?? picked));
  const few = page ? 4 : 3;
  const shown = more ? map.places : map.places.slice(0, few);

  return (
    <section aria-label={`Map: ${map.title}`} className="gs-card-in overflow-hidden rounded-xl border border-border bg-surface">
      {failed ? (
        <p className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-xs text-muted">
          <MapPin size={13} className="shrink-0" /> The map could not be drawn here, so these are the places as a list.
        </p>
      ) : (
        <div className={cn("relative w-full border-b border-border", page ? "h-[320px]" : "h-[220px]")}>
          <MapCanvas key={start ? "from-here" : "as-given"} map={map} route={route} picked={picked} dark={dark} onPick={setPicked} onFail={() => setFailed(true)} />
        </div>
      )}
      {(route || problem) && target && (
        <div className="gs-rise space-y-2 border-b border-border bg-accent/5 px-3 py-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div role="group" aria-label="How to travel" className="flex rounded-full border border-border bg-surface p-0.5">
              {TRAVEL_BY.map((way) => {
                const { label, icon: Icon } = WAYS[way];
                return (
                  <button
                    key={way}
                    type="button"
                    aria-pressed={by === way}
                    onClick={() => by !== way && go(target, way)}
                    className={cn("flex items-center gap-1 rounded-full px-2.5 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-accent", by === way ? "bg-accent text-accent-fg" : "text-muted hover:text-text")}
                  >
                    <Icon size={13} /> {label}
                  </button>
                );
              })}
            </div>
            <p className="min-w-0 flex-1" role="status">
              {busy ? (
                <span className="text-muted">Finding the way…</span>
              ) : route ? (
                <>
                  <span className="font-medium">{duration(route.minutes)}</span> <span className="text-muted">· {distance(route.km, miles)}{by === "car" ? " · without traffic" : ""}</span>
                </>
              ) : (
                <span className="text-muted">{problem}</span>
              )}
            </p>
            <button type="button" aria-label="Remove the route" title="Remove the route" onClick={clear} className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-text">
              <X size={14} />
            </button>
          </div>
          {route && route.steps.length > 0 && (
            <>
              <button type="button" aria-expanded={steps} onClick={() => setSteps((s) => !s)} className="text-xs text-accent underline-offset-2 hover:underline">
                {steps ? "Hide the directions" : `Show the directions (${route.steps.length} steps)`}
              </button>
              {steps && (
                <ol className="relative max-h-60 list-decimal space-y-1 overflow-y-auto pl-6 text-xs leading-relaxed text-text">
                  {route.steps.map((s, i) => (
                    <li key={i}>
                      {s.text} {s.km > 0.02 && <span className="text-muted">({distance(s.km, miles)})</span>}
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}
      {asking && (
        <div className="border-b border-border p-2">
          <WhereCard what={asking.to.name} exact onAnswer={(answer) => (answer ? go(asking.to, asking.way, answer) : setAsking(null))} />
        </div>
      )}
      <ul className={cn("p-1.5", page && map.places.length > 1 && "@lg:grid @lg:grid-cols-2 @lg:gap-x-2")}>
        {shown.map((p, i) => (
          <li key={p.id} className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors", picked === p.id ? "bg-accent/10" : "hover:bg-surface-2")}>
            <button type="button" onClick={() => setPicked(p.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-accent">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold tabular-nums text-accent-fg">{map.places.length > 1 ? i + 1 : <MapPin size={13} />}</span>
              <span className="min-w-0">
                <span className="flex items-baseline gap-1.5">
                  <span className="truncate text-sm font-medium">{p.name}</span>
                  {p.km !== undefined && <span className="shrink-0 text-xs tabular-nums text-muted">{distance(p.km, miles)}</span>}
                </span>
                {(p.about || p.address) && (
                  <span className="block truncate text-xs text-muted">
                    {[p.about && p.about[0]!.toUpperCase() + p.about.slice(1), p.address].filter(Boolean).join(" · ")}
                  </span>
                )}
              </span>
            </button>
            <button
              type="button"
              onClick={() => go(p, by)}
              disabled={busy !== null}
              aria-label={`Route to ${p.name}${p.address ? `, ${p.address}` : ""}`}
              title={map.from && !map.from.me ? `Show the route from ${map.from.label}` : "Show the route from where you are"}
              className="flex shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs text-muted transition-colors hover:border-accent/60 hover:text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
            >
              {busy === p.id ? <Spinner className="size-3" /> : <Navigation size={12} />} Route
            </button>
            <a href={pageOf(p)} target="_blank" rel="noreferrer noopener" aria-label={`${p.name} on OpenStreetMap`} title="Open on OpenStreetMap" className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:text-text">
              <ExternalLink size={13} />
            </a>
          </li>
        ))}
      </ul>
      {map.places.length > few && (
        <button type="button" onClick={() => setMore((m) => !m)} className="px-3.5 pb-2 text-xs text-accent underline-offset-2 hover:underline">
          {more ? "Show fewer" : `Show all ${map.places.length}`}
        </button>
      )}
      <p className="flex flex-wrap gap-x-1.5 border-t border-border px-3.5 py-2 text-[11px] leading-relaxed text-muted">
        <span>
          Places and routes from{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-text">
            OpenStreetMap
          </a>
          .{" "}
          <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-text">
            Something wrong on the map?
          </a>
        </span>
        {map.from?.me && kept && (
          <span>
            {kept.way === "town" ? `Starting from ${kept.name}.` : "Your location is not saved."}{" "}
            <button type="button" onClick={() => keepWhereabouts(null)} className="underline underline-offset-2 hover:text-text">
              Ask me again next time
            </button>
          </span>
        )}
      </p>
    </section>
  );
}

export type WhereAnswer = Whereabouts | null;

/** Asks where the person is, when a request is about what is near them. Nothing is looked up until they answer. */
export function WhereCard({ what, exact, problem: given, onAnswer }: { what: string; /** For a route, which needs the exact start. */ exact: boolean; /** Why it is asked again. */ problem?: string; onAnswer: (answer: WhereAnswer) => void }) {
  const [town, setTown] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(given ?? null);
  const [able] = React.useState(canLocate);
  return (
    <section aria-label="Where are you?" className="gs-ask rounded-xl border border-accent/50 bg-accent/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
        <MapPin size={14} /> Where are you?
      </p>
      <p className="mt-1.5 text-sm leading-relaxed">{exact ? `To draw the way to ${what}, the map needs a starting point.` : `To look for “${what}” near you, the map needs a starting point.`}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {able && (
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setProblem(null);
              try {
                await locate();
                onAnswer({ way: "device" });
              } catch (err) {
                setProblem(errorMessage(err));
                setBusy(false);
              }
            }}
          >
            {busy ? <Spinner className="size-3.5" /> : <LocateFixed size={14} />} Use my location
          </Button>
        )}
        <form
          className="flex min-w-48 flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (town.trim()) onAnswer({ way: "town", name: town.trim().slice(0, 120) });
          }}
        >
          <Input value={town} onChange={(e) => setTown(e.target.value)} maxLength={120} placeholder={able ? "Or type a town or address" : "Type a town or address"} aria-label="Town or address" autoComplete="off" />
          <Button type="submit" disabled={!town.trim()}>
            Go
          </Button>
        </form>
        <Button variant="ghost" onClick={() => onAnswer(null)}>
          Not now
        </Button>
      </div>
      {problem && (
        <p role="alert" className="mt-2 text-xs text-text">
          {problem}
        </p>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {exact
          ? "A route needs the exact starting point: it goes to the route service, through this workspace's server."
          : "The map search gets only a rough position, good to about a kilometre, or the town as you typed it, through this workspace's server. A route you ask for later needs the exact starting point."}{" "}
        It is not saved with your answers. This browser remembers which way you chose.
      </p>
    </section>
  );
}
