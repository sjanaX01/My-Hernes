"use client";

import { Fragment, memo, useMemo, useState, type ReactNode } from "react";
import katex from "katex";
import type { Token, Tokens } from "marked";

import {
  CodeBlock,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import { decodeMarkdownEntities, lexMarkdown, safeMarkdownUrl } from "@/lib/chat-markdown";
import "katex/dist/katex.min.css";
import "./markdown-message-text.css";

const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

export const MarkdownMessageText = memo(function MarkdownMessageText({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const [parsed, setParsed] = useState(() => ({
    content,
    streaming,
    document: lexMarkdown(content),
  }));
  if (parsed.content !== content || parsed.streaming !== streaming) {
    setParsed({
      content,
      streaming,
      // Re-lex the entire message once the stream settles.
      document: lexMarkdown(content, streaming ? parsed.document : undefined),
    });
  }

  const blocks = parsed.document.tokens.filter(({ type }) => type !== "space" && type !== "def");
  const pendingIndex = streaming && !/\n[ \t]*\n[ \t]*$/.test(parsed.document.source)
    ? blocks.length - 1
    : -1;

  return (
    <div className="markdown-body" data-slot="markdown-message" data-streaming={streaming || undefined}>
      {blocks.map((token, index) => (
        <div className="markdown-block" key={index}>
          <MarkdownBlock token={token} pending={index === pendingIndex} />
        </div>
      ))}
    </div>
  );
});

function MarkdownBlocks({ tokens, pending }: { tokens: Token[]; pending?: boolean }) {
  return tokens.map((token, index) => (
    <MarkdownBlock key={index} token={token} pending={pending && index === tokens.length - 1} />
  ));
}

const MarkdownBlock = memo(function MarkdownBlock({ token, pending }: { token: Token; pending?: boolean }) {
  switch (token.type) {
    case "heading": {
      const heading = token as Tokens.Heading;
      const Tag = headings[heading.depth - 1];
      return <Tag><MarkdownInline tokens={heading.tokens} pending={pending} /></Tag>;
    }
    case "paragraph":
      return <p><MarkdownInline tokens={token.tokens} pending={pending} /></p>;
    case "text":
      return token.tokens
        ? <MarkdownInline tokens={token.tokens} pending={pending} />
        : inlineText(token as Tokens.Text, pending);
    case "blockquote":
      return <blockquote><MarkdownBlocks tokens={(token as Tokens.Blockquote).tokens} pending={pending} /></blockquote>;
    case "code":
      return <MarkdownCode token={token as Tokens.Code} />;
    case "list":
      return <MarkdownList token={token as Tokens.List} pending={pending} />;
    case "table":
      return <MarkdownTable token={token as Tokens.Table} pending={pending} />;
    case "displayMath":
      return <MarkdownMath source={token.text} raw={token.raw} display />;
    case "html":
      return <p className="markdown-literal">{token.raw}</p>;
    case "hr":
      return <hr />;
    case "checkbox":
      return <TaskCheckbox checked={token.checked} />;
    case "space":
    case "def":
      return null;
    default:
      return token.raw;
  }
});

function MarkdownList({ token, pending }: { token: Tokens.List; pending?: boolean }) {
  const Tag = token.ordered ? "ol" : "ul";
  return (
    <Tag start={typeof token.start === "number" ? token.start : undefined}>
      {token.items.map((item, index) => (
        <li key={index} className={item.task ? "markdown-task" : undefined}>
          <MarkdownBlocks tokens={item.tokens} pending={pending && index === token.items.length - 1} />
        </li>
      ))}
    </Tag>
  );
}

function TaskCheckbox({ checked }: { checked: boolean }) {
  return <input type="checkbox" checked={checked} disabled aria-label="Task" className="markdown-checkbox" />;
}

function MarkdownTable({ token, pending }: { token: Tokens.Table; pending?: boolean }) {
  return (
    <div className="markdown-table-scroll" role="region" aria-label="Markdown table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {token.header.map((cell, index) => (
              <th key={index} scope="col" style={{ textAlign: cell.align ?? "start" }}>
                <MarkdownInline tokens={cell.tokens} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {token.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, columnIndex) => (
                <td key={columnIndex} style={{ textAlign: cell.align ?? "start" }}>
                  <MarkdownInline
                    tokens={cell.tokens}
                    pending={pending && rowIndex === token.rows.length - 1 && columnIndex === row.length - 1}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkdownCode({ token }: { token: Tokens.Code }) {
  const language = token.lang?.trim().split(/\s+/, 1)[0] ?? "";
  // The existing highlighter strips one separator. Preserve blank lines in the source.
  const lines = useHighlightedCode(token.text + "\n", token.text.length <= 50_000 ? language : "");

  return (
    <CodeBlock className="markdown-code">
      <CodeBlockHeader className="markdown-code-header">
        <CodeBlockTitle>{language || "Plain text"}</CodeBlockTitle>
        <CodeBlockCopyButton type="button" value={token.text} className="ms-auto shrink-0" title="Copy code" />
      </CodeBlockHeader>
      <CodeBlockContent>
        <span>
          {lines.map((line, index) => (
            <Fragment key={index}>{index > 0 && "\n"}{line}</Fragment>
          ))}
        </span>
      </CodeBlockContent>
    </CodeBlock>
  );
}

function MarkdownMath({ source, raw, display = false }: { source: string; raw: string; display?: boolean }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(source, {
        displayMode: display,
        trust: false,
        maxExpand: 200,
        maxSize: 20,
        strict: "ignore",
      });
    } catch {
      return null;
    }
  }, [source, display]);

  if (!html) return display ? <div className="markdown-literal">{raw}</div> : raw;
  // The markup comes only from KaTeX with untrusted commands disabled.
  return display
    ? <div className="markdown-math-scroll" dangerouslySetInnerHTML={{ __html: html }} />
    : <span dangerouslySetInnerHTML={{ __html: html }} />;
}

function MarkdownInline({ tokens = [], pending }: { tokens?: Token[]; pending?: boolean }) {
  const last = tokens.at(-1);
  // Marked can autolink the partial destination of a Markdown link.
  const labelIndex = tokens.length - (last?.type === "link" && last.autolink ? 2 : 1);
  const label = tokens[labelIndex];
  const partialLink = pending && label?.type === "text" && !label.escaped
    ? /!?\[([^\[\]\n]+)\]\([^\n)]*$/.exec(label.raw)
    : null;

  return tokens.map((token, index) => {
    if (partialLink && index > labelIndex) return null;
    const content = partialLink && index === labelIndex
      ? decodeMarkdownEntities(token.raw.slice(0, partialLink.index) + partialLink[1])
      : renderInline(token, pending && index === tokens.length - 1);
    return <Fragment key={index}>{content}</Fragment>;
  });
}

function inlineText(token: Tokens.Text, pending?: boolean) {
  if (token.escaped) return token.text;

  // Let unfinished formatting at the live edge read as plain text.
  const source = pending
    ? token.raw.replace(/(^|[ \t])(\*{1,3}|_{1,3}|~~|`+)([^\s*_~`][^*_~`\n]*|)$/, "$1$3")
    : token.raw;
  return decodeMarkdownEntities(source);
}
function imageAlt(tokens: Token[]): string {
  return tokens.map(token => {
    if (token.type === "br") return " ";
    if ("tokens" in token && token.tokens) return imageAlt(token.tokens);
    if (token.type === "text") return inlineText(token as Tokens.Text);
    return "text" in token && typeof token.text === "string" ? token.text : token.raw;
  }).join("");
}

function renderInline(token: Token, pending?: boolean): ReactNode {
  switch (token.type) {
    case "strong":
      return <strong><MarkdownInline tokens={token.tokens} pending={pending} /></strong>;
    case "em":
      return <em><MarkdownInline tokens={token.tokens} pending={pending} /></em>;
    case "del":
      return <del><MarkdownInline tokens={token.tokens} pending={pending} /></del>;
    case "codespan":
      return <code>{token.text}</code>;
    case "link": {
      const link = token as Tokens.Link;
      const url = safeMarkdownUrl(link.autolink ? link.href : decodeMarkdownEntities(link.href), "link");
      const label = link.autolink ? link.text : <MarkdownInline tokens={link.tokens} />;
      if (!url) return label;
      return (
        <a
          href={url.href}
          title={link.title ? decodeMarkdownEntities(link.title) : undefined}
          target={url.external ? "_blank" : undefined}
          rel={url.external ? "noopener noreferrer" : undefined}
        >
          {label}
        </a>
      );
    }
    case "image": {
      const image = token as Tokens.Image;
      const alt = imageAlt(image.tokens);
      const url = safeMarkdownUrl(decodeMarkdownEntities(image.href), "image");
      if (!url) return alt;
      // Markdown can reference arbitrary image hosts and does not supply dimensions.
      /* eslint-disable @next/next/no-img-element */
      return (
        <img
          src={url.href}
          alt={alt}
          title={image.title ? decodeMarkdownEntities(image.title) : undefined}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      );
      /* eslint-enable @next/next/no-img-element */
    }
    case "text":
      return token.tokens
        ? <MarkdownInline tokens={token.tokens} pending={pending} />
        : inlineText(token as Tokens.Text, pending);
    case "escape":
      return token.text;
    case "inlineMath":
      return <MarkdownMath source={token.text} raw={token.raw} />;
    case "checkbox":
      return <TaskCheckbox checked={token.checked} />;
    case "br":
      return <br />;
    default:
      return token.raw;
  }
}
