"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, History, Mail, MessageSquare, Share2, Sparkles } from "lucide-react";
import { EmailDialog, type EmailAttachment } from "./EmailDialog";
import type { AIModule, AITaskDef, AIToolCall, AITaskInput, Branding, Comment } from "@gleamsuite/core";
import type { AgentTools, FilePlace } from "@gleamsuite/core/agent";
import { DEFAULT_BRANDING } from "@gleamsuite/core";
import { Avatar, Button, IconButton, Spinner, WorkspaceLogo, cn, useToast } from "@gleamsuite/ui";
import { linkTo, useFileThere, useHome } from "@/lib/inApp";
import { api, errorMessage } from "@/lib/api";
import { watchChanges } from "@/lib/changeLog";
import { usePeers, type Collab, type CollabState } from "@/lib/collab";
import { ShareDialog } from "./ShareDialog";
import { DictateButton, type FindPlace } from "./DictationMark";
import { CommentsPanel } from "./CommentsPanel";
import { VersionHistory } from "./VersionHistory";
import { LostEditsDialog, SaveStatusLabel } from "./UnsentEdits";
import { usePanelPresence } from "./usePanelPresence";
import { withFileTools } from "./fileTools";
import { AIPanel, type Seed } from "./AIPanel";
import { FromResearch } from "./FromResearch";
import { AssistantBadge, useJobs } from "@/components/jobs/JobsHost";
import { takeHandoff } from "@/lib/handoff";

export interface CommentsConfig {
  /**
   * Describes where a new comment should attach, from the current selection.
   * `anchor` is module-specific (Docs mark id, "Sheet1!B2", slide id); `quote` is the text referred to.
   * Called when the user submits a new comment; may create the anchor (e.g. add a mark) as a side effect.
   */
  getAnchor?: () => { anchor: string | null; quote: string | null };
  /** Jump to the place a comment refers to. */
  onSelect?: (comment: Comment) => void;
  /** Called after a thread is resolved or deleted so the editor can drop its highlight. */
  onClosed?: (comment: Comment) => void;
}

export interface AIConfig {
  module: AIModule;
  /** Supplies document context for a task: selection, sheet sample, slide text. */
  getInput: (task: AITaskDef) => Pick<AITaskInput, "context" | "meta">;
  /** Applies a finished answer to the document. Absent for read-only users. */
  onApply?: (task: AITaskDef, text: string) => void;
  /** Label of the apply button per task; defaults to "Insert". */
  applyLabel?: (task: AITaskDef) => string;
  /** Lets the assistant read the file and propose edits through tool calls. */
  agent?: AgentConfig;
}

/** How an editor runs the assistant's tool calls, with what the panel shows of them. */
export interface AgentConfig extends AgentTools {
  /** As for the model, and `view` for the user. */
  preview?: (calls: AIToolCall[]) => { text: string; view: React.ReactNode; image?: () => Promise<string | null> };
  /** What a change would look like in the file as it was when the assistant began on the server: `made` is that file. */
  previewOf?: (made: Uint8Array, calls: AIToolCall[]) => Promise<React.ReactNode>;
  /** Where the person is in the file, for an assistant on the server. */
  here?: () => FilePlace;
  /** Label of the switch that turns the pictures on or off. */
  imagesLabel?: string;
}

export interface EditorChromeProps {
  state: CollabState;
  /** Menus or buttons shown on the title row, left of the presence avatars. */
  actions?: React.ReactNode;
  /** Buttons shown right after the AI assistant button, such as Docs' Translate. */
  besideAssistant?: React.ReactNode;
  /** Where spoken words go when the cursor is nowhere. Without it the file cannot be dictated into. */
  dictate?: FindPlace;
  /** The file's text as Markdown, for checking it against the research it came from. Without it, its plain text is read. */
  factText?: () => string | Promise<string>;
  /** Formatting toolbar under the title row. */
  toolbar?: React.ReactNode;
  comments?: CommentsConfig;
  ai?: AIConfig;
  /** Builds a copy of the file that can be attached to an email, with a short label of its format (".docx"). */
  email?: { attachment: EmailAttachment; label: string };
  /** The editor surface. Rendered only once the document is synced. */
  children: (collab: Collab) => React.ReactNode;
}

let mailCache: Promise<boolean> | null = null;
/** Whether outgoing mail is set up, asked once per page. */
function useMailEnabled(): boolean {
  const [enabled, setEnabled] = React.useState(false);
  React.useEffect(() => {
    mailCache ??= api<{ enabled: boolean }>("/mail/status").then((r) => r.enabled).catch(() => false);
    mailCache.then(setEnabled);
  }, []);
  return enabled;
}

let brandingCache: Promise<Branding> | null = null;
function useBranding(): Branding {
  const [branding, setBranding] = React.useState(DEFAULT_BRANDING);
  React.useEffect(() => {
    brandingCache ??= api<Branding>("/settings/branding").catch(() => DEFAULT_BRANDING);
    brandingCache.then(setBranding);
  }, []);
  return branding;
}

/**
 * Frame shared by Docs, Sheets and Slides: logo, editable title, presence,
 * sharing, comments, version history and the AI panel.
 */
export function EditorChrome({ state, actions, besideAssistant, dictate, factText, toolbar, comments, ai, children, email }: EditorChromeProps) {
  const mailEnabled = useMailEnabled();
  const [emailOpen, setEmailOpen] = React.useState(false);
  const { collab, synced, connected, error, recovered, lost } = state;
  const branding = useBranding();
  const toast = useToast();
  const peers = usePeers(collab?.awareness);
  const [panel, setPanel] = React.useState<"comments" | "ai" | null>(null);
  const aiDock = usePanelPresence(panel === "ai");
  const commentsDock = usePanelPresence(panel === "comments");
  /** A request another part of the editor hands to the assistant, which opens with it filled in. */
  const [seed, setSeed] = React.useState<Seed | null>(null);
  const router = useRouter();
  const home = useHome();
  /** After work the Drive assistant handed to this file, the next file it handed work to. */
  const [next, setNext] = React.useState<{ name: string; href: string } | null>(null);
  const fileId = state.collab?.fileId;
  // How the file is before it is changed here, so "what did I change?" can be answered later.
  React.useEffect(() => (collab && synced && !collab.readOnly ? watchChanges(collab.fileId, collab.file.kind, collab.doc) : undefined), [collab, synced]);
  const jobs = useJobs();
  const assistant = React.useMemo(
    () =>
      ai?.agent && collab
        ? {
            ...ai,
            // A new file the assistant hands work to gets it in the background; the person stays here.
            agent: withFileTools(ai.agent, { collab, go: (href) => (jobs ? jobs.follow(href, true) : router.push(href)) }),
          }
        : ai,
    [ai, collab, router, jobs],
  );
  const nextFile = React.useMemo(() => (next ? { name: next.name, go: () => router.push(next.href) } : null), [next, router]);
  // The assistant lives at the root of the app, so it keeps working when this file closes. This file lends it the
  // editor while it is open, and a place in the side panel while that is open.
  const closePanel = React.useCallback(() => setPanel(null), []);
  React.useEffect(() => {
    if (!jobs || !collab || !assistant) return;
    jobs.dock(collab.fileId, { module: assistant.module, title: collab.file.name, collab, config: assistant, seed, next: nextFile, onClose: closePanel, inApp: home.app });
  });
  React.useEffect(() => {
    if (!jobs || !fileId) return;
    return () => jobs.dock(fileId, null);
  }, [jobs, fileId]);
  const dockRef = React.useCallback((el: HTMLDivElement | null) => {
    if (jobs && fileId) jobs.slot(fileId, el);
  }, [jobs, fileId]);
  // Open from the task list: the assistant is shown with the file.
  React.useEffect(() => {
    if (!jobs || !fileId) return;
    const take = () => {
      if (jobs.takeOpen(fileId)) setPanel("ai");
    };
    take();
    // The file may be open already: going to its page again changes nothing.
    window.addEventListener("gs:task-open", take);
    return () => window.removeEventListener("gs:task-open", take);
  }, [jobs, fileId]);

  // A notification about the assistant in this file leads to what it has to say.
  React.useEffect(() => {
    // Only once the file is there: the panel has nothing to show before that.
    if (!fileId) return;
    const { pathname, search, hash } = window.location;
    const asked = new URLSearchParams(search);
    if (!asked.has("assistant")) return;
    asked.delete("assistant");
    window.history.replaceState(window.history.state, "", `${pathname}${asked.size ? `?${asked}` : ""}${hash}`);
    setPanel("ai");
  }, [fileId]);

  React.useEffect(() => {
    if (!fileId) return;
    const handed = takeHandoff(fileId);
    if (!handed) return;
    setNext(handed.next);
    setSeed({ text: handed.text, auto: true, review: true });
    setPanel("ai");
  }, [fileId]);
  React.useEffect(() => {
    const ask = (e: Event) => {
      const detail = (e as CustomEvent<string | Seed>).detail;
      const text = typeof detail === "string" ? detail : detail?.text;
      if (typeof text !== "string" || !text) return;
      setSeed({ text, auto: typeof detail === "object" && detail.auto === true, typed: typeof detail === "object" && detail.typed === true });
      setPanel("ai");
    };
    window.addEventListener("gs:ai-ask", ask);
    return () => window.removeEventListener("gs:ai-ask", ask);
  }, []);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  useFileThere((!!collab && synced) || !!error);

  React.useEffect(() => {
    if (collab) {
      setName(collab.file.name);
      document.title = collab.file.name;
    }
  }, [collab]);

  React.useEffect(() => {
    if (recovered) toast("Edits from your last visit that had not been sent were added");
  }, [recovered, toast]);

  if (error) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <LostEditsDialog lost={lost} denied />
        <h1 className="text-lg font-semibold">
          {error.status === 403 || error.status === 404 ? "You do not have access to this file" : "Could not open this file"}
        </h1>
        <p className="max-w-sm text-sm text-muted">
          {error.status === 403 || error.status === 404
            ? "Ask the owner to share it with you, or check that you are signed in with the right account."
            : error.message}
        </p>
        <Link {...linkTo(home)} className="text-sm font-medium text-accent hover:underline">
          {home.label}
        </Link>
      </div>
    );
  }

  const rename = async () => {
    if (!collab) return;
    const next = name.trim();
    if (!next || next === collab.file.name) {
      setName(collab.file.name);
      return;
    }
    try {
      await api(`/files/${collab.fileId}`, { method: "PATCH", body: { name: next } });
      collab.file.name = next;
      document.title = next;
    } catch (err) {
      toast(errorMessage(err), "error");
      setName(collab.file.name);
    }
  };

  // De-duplicate people who have the file open in several tabs.
  const uniquePeers = peers.filter((p, i) => peers.findIndex((q) => (q.id ?? q.clientId) === (p.id ?? p.clientId)) === i);

  return (
    <div data-file-page className="flex h-dvh flex-col bg-bg">
      {/* On phones the menus drop to a row of their own, starting under the file name, whatever the logo's width. */}
      <header className="no-print shrink-0 items-center gap-x-2 gap-y-0 border-b border-border bg-surface px-2 py-1.5 max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)_auto] md:flex md:gap-3 md:px-3">
        <Link {...linkTo(home)} aria-label={home.label} className={cn("my-1 flex rounded-md hover:bg-surface-2 max-md:[&_img]:!max-w-9", home.app ? "size-11 items-center justify-center !rounded-full" : "p-1")}>
          {home.app ? <ChevronLeft size={26} strokeWidth={1.75} /> : <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoUrl} logoDarkUrl={branding.logoDarkUrl} showName={false} />}
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-2 max-md:contents">
          <input
            aria-label="File name"
            value={name}
            disabled={!collab || collab.readOnly}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="min-w-0 max-w-[40ch] flex-1 truncate rounded-md border border-transparent bg-transparent px-2 py-1 text-[15px] font-medium hover:border-border focus:border-accent focus:outline-none disabled:hover:border-transparent"
          />
          {collab && <SaveStatusLabel collab={collab} connected={connected} />}
          <div className="flex min-w-0 items-center gap-1 max-md:col-span-2 max-md:col-start-2 max-md:row-start-2 max-md:flex-wrap max-md:gap-0 max-md:[&_button]:!px-1.5 md:ml-1">{actions}</div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {uniquePeers.length > 0 && (
            <div className="mr-1 flex -space-x-1.5" aria-label={`${uniquePeers.length} other people here`}>
              {uniquePeers.slice(0, 5).map((p) => (
                <Avatar key={p.clientId} name={p.name} color={p.color} />
              ))}
              {uniquePeers.length > 5 && <Avatar name={`+ ${uniquePeers.length - 5}`} color="#6a665d" title={`${uniquePeers.length - 5} more`} />}
            </div>
          )}
          {dictate && collab && synced && !collab.readOnly && <DictateButton find={dictate} />}
          {ai && (
            <IconButton label="AI assistant" active={panel === "ai"} onClick={() => setPanel(panel === "ai" ? null : "ai")} className="relative">
              <Sparkles size={17} className={panel === "ai" ? "gs-spark" : undefined} />
              {/* With the panel closed, the button shows that the assistant is still at work, or waits on the person. */}
              {panel !== "ai" && <AssistantBadge fileId={fileId} />}
            </IconButton>
          )}
          {besideAssistant}
          <IconButton label="Comments" active={panel === "comments"} onClick={() => setPanel(panel === "comments" ? null : "comments")}>
            <MessageSquare size={17} />
          </IconButton>
          <IconButton label="Version history" onClick={() => setHistoryOpen(true)} disabled={!collab}>
            <History size={17} />
          </IconButton>
          {mailEnabled && (
            <IconButton label="Email this file" onClick={() => setEmailOpen(true)} disabled={!collab}>
              <Mail size={17} />
            </IconButton>
          )}
          <Button variant="primary" onClick={() => setShareOpen(true)} disabled={!collab} className="ml-1">
            <Share2 size={15} /> <span className="max-sm:sr-only">Share</span>
          </Button>
        </div>
      </header>

      {toolbar && collab && synced && (
        <ToolbarRow>{toolbar}</ToolbarRow>
      )}

      <div className="flex min-h-0 flex-1">
        <main className={cn("relative min-w-0 flex-1", !synced && "flex items-center justify-center")}>
          {collab && synced ? children(collab) : <Spinner className="h-6 w-6" />}
        </main>
        {collab && commentsDock.present && (
          <div className="gs-dock" data-state={commentsDock.state} style={{ "--gs-dock-w": "20rem" } as React.CSSProperties}>
            <CommentsPanel collab={collab} config={comments ?? {}} onClose={() => setPanel(null)} />
          </div>
        )}
        {collab && ai && aiDock.present && (
          <div ref={jobs ? dockRef : undefined} className="gs-dock" data-state={aiDock.state} style={{ "--gs-dock-w": "22rem" } as React.CSSProperties}>
            {!jobs && <AIPanel collab={collab} config={assistant!} seed={seed} next={nextFile} onClose={closePanel} />}
          </div>
        )}
      </div>

      {collab && synced && <FromResearch collab={collab} text={factText} />}

      <LostEditsDialog lost={lost} denied={!!collab?.readOnly} />
      {collab && emailOpen && (
        <EmailDialog fileId={collab.fileId} fileName={name} attachment={email?.attachment} attachmentLabel={email?.label} onClose={() => setEmailOpen(false)} />
      )}
      {collab && shareOpen && <ShareDialog fileId={collab.fileId} fileName={name} onClose={() => setShareOpen(false)} onLeft={home.go} />}
      {collab && historyOpen && (
        <VersionHistory fileId={collab.fileId} kind={collab.file.kind} canEdit={!collab.readOnly} onClose={() => setHistoryOpen(false)} />
      )}
    </div>
  );
}

/** Small labelled group divider for toolbars. */
export function ToolbarDivider() {
  return <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />;
}

/**
 * The editor's toolbar. On a wide screen it wraps; on a phone it is one row that scrolls sideways. Wherever tools
 * are out of view, that edge fades and shows an arrow, which also scrolls the row when pressed.
 */
function ToolbarRow({ children }: { children: React.ReactNode }) {
  const row = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = React.useState({ left: false, right: false });
  const measure = React.useCallback(() => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);
  React.useEffect(() => {
    const el = row.current;
    if (!el) return;
    measure();
    // The row's width changes with the window; its contents change as tools appear (a table's tools, for one).
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    const contents = new MutationObserver(measure);
    contents.observe(el, { childList: true, subtree: true });
    return () => {
      sizes.disconnect();
      contents.disconnect();
    };
  }, [measure]);
  const step = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.75, behavior: "smooth" });
  const arrow = "absolute inset-y-0 flex w-10 items-center text-text md:hidden";
  return (
    <div className="no-print relative shrink-0 border-b border-border bg-surface">
      <div ref={row} onScroll={measure} className="gs-no-scrollbar flex items-center gap-0.5 px-3 py-1 max-md:overflow-x-auto max-md:[&>*]:shrink-0 md:flex-wrap">
        {children}
      </div>
      {more.left && (
        <button type="button" aria-label="Show earlier tools" onClick={() => step(-1)} className={cn(arrow, "left-0 justify-start bg-linear-to-r from-surface from-55% to-transparent pl-1.5")}>
          <ChevronLeft size={18} />
        </button>
      )}
      {more.right && (
        <button type="button" aria-label="Show more tools" onClick={() => step(1)} className={cn(arrow, "right-0 justify-end bg-linear-to-l from-surface from-55% to-transparent pr-1.5")}>
          <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}
