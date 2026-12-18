import * as React from "react";
import { cn } from "./cn";

export interface WorkspaceLogoProps {
  /** Workspace name, shown next to the logo and used as its alt text. */
  name: string;
  /** Uploaded logo for light backgrounds. */
  logoUrl?: string | null;
  /** Optional logo for dark mode. Falls back to `logoUrl`. */
  logoDarkUrl?: string | null;
  /** Height in pixels. */
  size?: number;
  showName?: boolean;
  className?: string;
}

/** Built-in mark used until a workspace uploads its own logo. Follows the accent color. */
export function FallbackMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <rect width="32" height="32" rx="8" className="fill-accent" />
      <path d="M9 10.5h14M9 16h14M9 21.5h8" className="stroke-accent-fg" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="22.5" cy="21.5" r="2" className="fill-accent-fg" />
    </svg>
  );
}

/**
 * Header logo. Renders the uploaded image when there is one (switching to the
 * dark variant in dark mode) and the built-in mark otherwise.
 */
export function WorkspaceLogo({ name, logoUrl, logoDarkUrl, size = 28, showName = true, className }: WorkspaceLogoProps) {
  const dark = logoDarkUrl || logoUrl;
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      {logoUrl ? (
        <>
          <img
            src={logoUrl}
            alt={showName ? "" : name}
            style={{ height: size, maxWidth: size * 5 }}
            className={cn("w-auto shrink-0 object-contain", dark !== logoUrl && "dark:hidden")}
          />
          {dark !== logoUrl && (
            <img
              src={dark!}
              alt={showName ? "" : name}
              style={{ height: size, maxWidth: size * 5 }}
              className="hidden w-auto shrink-0 object-contain dark:block"
            />
          )}
        </>
      ) : (
        <FallbackMark size={size} />
      )}
      {showName && <span className="truncate text-[15px] font-semibold tracking-tight text-text">{name}</span>}
    </span>
  );
}
