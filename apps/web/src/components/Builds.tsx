"use client";
import * as React from "react";
import type { PartBuild } from "@gleamsuite/core";
import { PAGE_BUILD, buildsNow, sameBuild } from "@/lib/build";

/** Below the version, for admins: the exact build, and which part is still on another one after an update. */
export function Builds({ className }: { className?: string }) {
  const [parts, setParts] = React.useState<PartBuild[] | null>(null);
  React.useEffect(() => {
    if (PAGE_BUILD) buildsNow().then(setParts, () => {});
  }, []);
  if (!PAGE_BUILD) return null;
  const same = !parts || sameBuild(parts);
  const away = parts?.filter((p) => p.away) ?? [];
  return (
    <div className={className}>
      {same ? (
        <p>
          Build {PAGE_BUILD}
          {parts && `, the same for ${parts.filter((p) => !p.away).map((p) => (p.name === "This page" ? "this page" : p.name === "Server" ? "the server" : p.name)).join(", ").replace(/, ([^,]+)$/, " and $1")}`}
        </p>
      ) : (
        <>
          <p>
            <b className="font-medium text-text">The parts are from different builds.</b> {parts!.filter((p) => !p.away).map((p) => `${p.name}: ${p.build ?? "older"}`).join(" · ")}
          </p>
          <p>Reload this page first, or close the app and open it again. If it still says so, get the images again and have the containers made anew. On TrueNAS that is Edit, then Save. A restart keeps the old ones.</p>
        </>
      )}
      {away.length > 0 && <p>{away.map((p) => p.name).join(" and ")} does not answer.</p>}
    </div>
  );
}
