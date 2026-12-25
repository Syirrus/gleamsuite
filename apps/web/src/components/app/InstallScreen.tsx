"use client";
import * as React from "react";
import { EllipsisVertical, Share, Smartphone, SquarePlus } from "lucide-react";
import { useApp } from "./context";
import { phoneOf, useInstallOffer, useInstalled } from "./install";
import { nav } from "./nav";
import { ScreenBar } from "./parts";

/** How to get the app on the home screen: a button where the phone allows one, else the way there in pictures. */
export function InstallScreen() {
  const { branding } = useApp();
  const installed = useInstalled();
  const offer = useInstallOffer();
  const [phone] = React.useState(() => (typeof navigator === "undefined" ? "computer" : phoneOf(navigator.userAgent, navigator.maxTouchPoints)));
  const icon = { size: 25, strokeWidth: 1.75 } as const;
  return (
    <>
      <ScreenBar big="Add to your phone" />
      <div role="region" aria-label="How to add the app" tabIndex={0} className="app-scroll pb-10">
        <h1 className="app-big">Add {branding.workspaceName} to your phone</h1>
        <div className="app-column px-[22px]">
          {installed ? (
            <p>It is on your home screen already, and this is it.</p>
          ) : offer ? (
            <>
              <p className="mb-5 text-muted">It gets its own icon and opens like any other app. It comes from your own GleamSuite, not from a store.</p>
              <button type="button" className="app-btn" data-go data-wide onClick={() => void offer().then((yes) => yes && nav.back())}>
                Install
              </button>
            </>
          ) : phone === "android" ? (
            <ol className="app-how">
              <li>
                <p>Open the browser’s menu</p>
                <EllipsisVertical {...icon} />
              </li>
              <li>
                <p>
                  Choose <b>Add to Home screen</b> or <b>Install app</b>
                </p>
                <Smartphone {...icon} />
              </li>
            </ol>
          ) : (
            <>
              <ol className="app-how">
                {phone === "computer" && (
                  <li>
                    <p>Open this page’s address on your phone, in Safari on an iPhone</p>
                    <Smartphone {...icon} />
                  </li>
                )}
                <li>
                  <p>
                    Tap <b>Share</b>. In newer versions it is behind the three dots
                  </p>
                  <Share {...icon} />
                </li>
                <li>
                  <p>
                    Scroll down and choose <b>Add to Home Screen</b>
                  </p>
                  <SquarePlus {...icon} />
                </li>
                <li>
                  <p>
                    Tap <b>Add</b>, then open it from your home screen
                  </p>
                  <Smartphone {...icon} />
                </li>
              </ol>
              <p className="app-hint">You stay signed in when you add it from Safari.</p>
            </>
          )}
        </div>
      </div>
    </>
  );
}
