"use client";

import React from "react";
import { Streamdown } from "@lobehub/streamdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const PROSE_CLASS =
  "markdown-body prose prose-sm dark:prose-invert max-w-none break-words";

/**
 * Markdown for streamed assistant content (SSE-safe).
 * Streamdown is headless, so it sits inside a styled prose container here.
 */
export function StreamingMarkdown({ content }: { content: string }) {
  return (
    <div className={PROSE_CLASS + " motion-reduce:[&_.stream-char]:animate-none! motion-reduce:[&_.stream-char]:opacity-100!"}>
      <Streamdown content={content} granularity="word" smoothing="realtime" remarkPlugins={[remarkGfm]} />
    </div>
  );
}

/** Markdown for static (non-streaming) message content. */
export function MarkdownContent({ children }: { children: string }) {
  return (
    <div className={PROSE_CLASS}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
  );
}
