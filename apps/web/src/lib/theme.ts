"use client";
import { useEffect, useState } from "react";
import { themeCss, type UserTheme } from "@gleamsuite/core";

export type Theme = "light" | "dark" | "system";

/** The choice in force: this device's own, or the workspace default; the workspace's alone when the look is locked. */
export function currentMode(): Theme {
  const root = document.documentElement;
  const fallback = (root.dataset.mode as Theme) || "system";
  if (root.dataset.modeLocked !== undefined) return fallback;
  return (localStorage.getItem("theme") as Theme) || fallback;
}

function apply(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    setTheme(currentMode());
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => apply(currentMode());
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return [
    theme,
    (t) => {
      localStorage.setItem("theme", t);
      setTheme(t);
      apply(t);
    },
  ];
}

/** Shows a theme straight away by rewriting the style element the layout rendered. */
export function showTheme(theme: UserTheme | null) {
  let el = document.getElementById("user-theme");
  if (!el) {
    el = document.createElement("style");
    el.id = "user-theme";
    document.head.appendChild(el);
  }
  el.textContent = themeCss(theme);
}
