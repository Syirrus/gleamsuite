/**
 * Inline script that applies light or dark before first paint (avoids a flash). The device's own choice wins
 * unless the workspace look is locked; without one, the workspace default applies.
 */
export const themeScript = (mode: "light" | "dark" | "system", locked: boolean) =>
  `(function(){try{var t=${locked ? "null" : 'localStorage.getItem("theme")'}||"${mode}";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;
