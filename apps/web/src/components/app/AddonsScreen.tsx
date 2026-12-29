"use client";
import * as React from "react";
import { Music, Server } from "lucide-react";
import { ADDON_USERS, MUSIC, type AddonInfo } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { ADDON_WHO, addonOwn, addonState, allAddons, setAddon } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { useApp } from "./context";
import { useKept } from "./kept";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { Switch } from "./PlusSheet";

/** For admins: which addons there are, and who may use them. */
export function AddonsScreen() {
  const { user } = useApp();
  const toast = useToast();
  const { data, error, reload } = useKept("addons", allAddons);
  const [now, setNow] = React.useState<AddonInfo[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const list = now ?? data;
  const set = async (a: AddonInfo, to: Parameters<typeof setAddon>[1]) => {
    setBusy(true);
    try {
      setNow(await setAddon(a.id, to));
      reload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ScreenBar big="Addons" />
      <div className="app-scroll pb-10">
        <h1 className="app-big" style={{ paddingBottom: 6 }}>
          Addons
        </h1>
        <p className="app-hint px-[22px] pb-5" style={{ fontSize: "0.9375rem" }}>
          More that GleamSuite can do. Each is off until you switch it on.
        </p>
        {!user.isAdmin ? (
          <p className="app-hint px-[22px]">Only an admin can switch addons on.</p>
        ) : !list ? (
          error ? <Failed what="The addons" again={reload} /> : <ListGhost />
        ) : (
          list.map((a) => {
            const s = a.admin!;
            const wrong = addonState(a);
            return (
              <React.Fragment key={a.id}>
                <div className="app-group">
                  <Switch on={s.on} disabled={busy || (!s.on && s.state !== "ready")} onChange={(on) => void set(a, { on })} icon={React.createElement(a.id === MUSIC ? Music : Server, { size: 23, strokeWidth: 1.75, className: "shrink-0" })} label={a.name} about={a.about} />
                </div>
                {wrong && (
                  <div className="app-note mx-4 mb-3.5" role="status">
                    <span>
                      {wrong}
                      {s.state === "changed" && (
                        <>
                          {" "}
                          New or changed: {s.tools.filter((t) => t.fresh).map((t) => `${t.title}${t.reads ? "" : " (changes something)"}`).join(", ") || "some are gone"}.
                          <button type="button" className="app-link" disabled={busy} onClick={() => void set(a, { agree: true })}>
                            Allow these
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                )}
                {s.on && (
                  <>
                    <h2 className="app-sec">Who may use it</h2>
                    <div className="app-seg" role="radiogroup" aria-label="Who may use it">
                      {ADDON_USERS.map((w) => (
                        <button key={w} type="button" role="radio" aria-checked={s.who === w} disabled={busy} onClick={() => void set(a, { who: w })}>
                          {ADDON_WHO[w]}
                        </button>
                      ))}
                    </div>
                    <p className="app-hint px-[22px] pt-3">
                      {s.who === "chosen" ? `${s.people.length} ${s.people.length === 1 ? "person is" : "people are"} chosen. You choose them in the web version, in Settings › Addons.` : addonOwn(a.id)}
                    </p>
                  </>
                )}
                {s.can.length > 0 && (
                  <>
                    <h2 className="app-sec">What it can do</h2>
                    <div className="app-group">
                      {s.can.map((c) => (
                        <div key={c.what} className="app-row" style={{ background: "none" }}>
                          <span>
                            {c.what}
                            <small style={{ whiteSpace: "normal" }}>{c.about}</small>
                          </span>
                        </div>
                      ))}
                    </div>
                    {s.cannot && <p className="app-hint px-[22px]">{s.cannot}</p>}
                  </>
                )}
              </React.Fragment>
            );
          })
        )}
      </div>
    </>
  );
}
