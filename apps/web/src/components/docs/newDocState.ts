"use client";
import { docStateFrom } from "@gleamsuite/core/doc-state";

/** The saved state of a new document holding the given Markdown, base64, ready for `POST /files`. */
export const docStateFromMarkdown = (markdown: string): string => docStateFrom(markdown, (html) => new DOMParser().parseFromString(html, "text/html"));
