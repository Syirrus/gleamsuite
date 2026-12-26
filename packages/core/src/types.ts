import type { UserTheme } from "./theme";
/** Shared domain types used by the API and the web app. */

export type Role = "owner" | "editor" | "commenter" | "viewer";

/** Roles ordered from least to most privileged. */
export const ROLE_ORDER: Role[] = ["viewer", "commenter", "editor", "owner"];

export function roleRank(role: Role | null | undefined): number {
  return role ? ROLE_ORDER.indexOf(role) : -1;
}

/** True when `role` grants at least the privileges of `needed`. */
export function roleAtLeast(role: Role | null | undefined, needed: Role): boolean {
  return roleRank(role) >= roleRank(needed);
}

export function maxRole(a: Role | null | undefined, b: Role | null | undefined): Role | null {
  return roleRank(a) >= roleRank(b) ? (a ?? null) : (b ?? null);
}

export const canEdit = (role: Role | null | undefined) => roleAtLeast(role, "editor");
export const canComment = (role: Role | null | undefined) => roleAtLeast(role, "commenter");
export const canView = (role: Role | null | undefined) => roleAtLeast(role, "viewer");

export type FileKind = "folder" | "doc" | "sheet" | "slides" | "blob";

export const EDITOR_KINDS: FileKind[] = ["doc", "sheet", "slides"];

export function isEditorKind(kind: FileKind): boolean {
  return EDITOR_KINDS.includes(kind);
}

/** Route of the editor (or folder view) for a file. */
export function fileHref(file: { id: string; kind: FileKind }): string {
  switch (file.kind) {
    case "folder":
      return `/drive/folders/${file.id}`;
    case "doc":
      return `/docs/${file.id}`;
    case "sheet":
      return `/sheets/${file.id}`;
    case "slides":
      return `/slides/${file.id}`;
    default:
      return `/api/files/${file.id}/download`;
  }
}

export interface FileMeta {
  id: string;
  ownerId: string;
  ownerName?: string;
  parentId: string | null;
  name: string;
  kind: FileKind;
  mime: string | null;
  size: number;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The requesting user's effective role on this file. */
  role?: Role;
  shared?: boolean;
  /** The requesting user starred this item. Stars are personal. */
  starred?: boolean;
  /** Linked translations (documents only): the language this file is a translation into, or, for an original, the
   * languages of the translations the requesting user owns. */
  translation?: { language: string } | { languages: string[] };
}

export interface FileVersion {
  id: string;
  fileId: string;
  label: string | null;
  size: number;
  createdAt: string;
  createdByName: string | null;
}

export interface User {
  id: string;
  email: string;
  name: string;
  color: string;
  isAdmin: boolean;
  quotaBytes: number;
  usedBytes: number;
  /** A deactivated account cannot sign in; its files stay. */
  disabled?: boolean;
  /** The user's own interface colours, font and size; null for the workspace default. */
  theme: import("./theme").UserTheme | null;
  /** The wallpaper behind My Drive and Re:Search. */
  wallpaper?: import("./wallpaper").Wallpaper;
  /** Email this person when they are mentioned in a comment or someone replies in their thread. */
  notifyComments?: boolean;
  /** Choices that go along to every device; left out until the person has chosen. */
  prefs?: UserPrefs;
}

export interface UserPrefs {
  /** How the assistant's answers come in. */
  effect?: import("./text-effects").TextEffect;
  /** How their voice is drawn while they speak. */
  voice?: import("./text-effects").VoiceShape;
  /** How a long chat is compacted before their eyes. */
  squish?: import("./text-effects").Squish;
  /** What is said is tidied up into a request. */
  ramble?: boolean;
  /** An email about long tasks, when no device of theirs can get notifications. */
  mailTasks?: boolean;
  /** The AI model they chose, out of those the admin offers. */
  model?: string;
  /** Whether names and the like are replaced before they reach the AI service, as they chose it for a service of this kind. */
  anonymizer?: { on: boolean; outside: boolean };
  /** What Sys:Admin goes by: a folder of documentation, and pages kept in research topics. Each for the kind of service in use when they chose it. */
  sysAdmin?: { docs?: { id: string; outside: boolean }; topics?: { on: boolean; outside: boolean } };
}

/** Identity used for presence; guests arriving through a share link have no id. */
export interface Collaborator {
  id: string | null;
  name: string;
  color: string;
}

export interface PermissionEntry {
  userId: string;
  email: string;
  name: string;
  role: Role;
}

export interface ShareLink {
  id: string;
  token: string;
  role: Exclude<Role, "owner">;
  hasPassword: boolean;
  expiresAt: string | null;
  createdAt: string;
}

export interface Comment {
  id: string;
  fileId: string;
  parentId: string | null;
  authorId: string | null;
  authorName: string;
  /** Module-specific location: a mark id in Docs, "Sheet!A1" in Sheets, a slide id in Slides. */
  anchor: string | null;
  /** Text the comment refers to, shown as a quote. */
  quote: string | null;
  body: string;
  resolved: boolean;
  createdAt: string;
}

export interface Branding {
  workspaceName: string;
  /** Logo shown on light backgrounds. */
  logoUrl: string | null;
  /** Optional logo for dark mode; falls back to `logoUrl`. */
  logoDarkUrl: string | null;
  /** The look everyone starts with, and the one visitors see; null is the built-in look. */
  theme: UserTheme | null;
  /** Light or dark for anyone who has not chosen on their device. */
  themeMode: "light" | "dark" | "system";
  /** True when people cannot choose a look of their own. */
  themeLocked: boolean;
  /** The phone app can be used here. */
  app: boolean;
}

export const DEFAULT_BRANDING: Branding = {
  workspaceName: "GleamSuite",
  logoUrl: null,
  logoDarkUrl: null,
  theme: null,
  themeMode: "system",
  themeLocked: false,
  app: false,
};

export const PRESENCE_COLORS = [
  "#e8590c", "#1971c2", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#5f3dc4", "#e67700",
];

export function colorFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PRESENCE_COLORS[h % PRESENCE_COLORS.length]!;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
