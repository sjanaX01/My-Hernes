import { decodeNamedCharacterReference } from "decode-named-character-reference";
import { Marked, type TokensList } from "marked";

const markdown = new Marked({ gfm: true, breaks: true });

markdown.use({
  extensions: [
    {
      name: "displayMath",
      level: "block",
      tokenizer(source) {
        const match = /^ {0,3}\$\$[ \t]*\n([^\n]+(?:\n(?![ \t]*\n)[^\n]+)*?)\n {0,3}\$\$[ \t]*(?=\n|$)/.exec(source);
        if (match) return { type: "displayMath", raw: match[0], text: match[1] };
      },
    },
    {
      name: "inlineMath",
      level: "inline",
      start: source => source.indexOf("$"),
      tokenizer(source) {
        const match = /^\$(?![\s$])((?:\\[^\n]|[^\\$\n])+?)\$(?![\d$])/.exec(source);
        if (match && !/\s$/.test(match[1])) {
          return { type: "inlineMath", raw: match[0], text: match[1] };
        }
      },
    },
  ],
});

export type MarkdownDocument = {
  source: string;
  tokens: TokensList;
  settledCount: number;
  settledLength: number;
};

export function lexMarkdown(content: string, previous?: MarkdownDocument): MarkdownDocument {
  const source = content.replace(/\r\n?/g, "\n");
  if (previous?.source === source) return previous;

  const canReuse = previous && source.startsWith(previous.source) && !Object.keys(previous.tokens.links).length;
  let settledCount = canReuse ? previous.settledCount : 0;
  let settledLength = canReuse ? previous.settledLength : 0;
  let tail = markdown.lexer(source.slice(settledLength));

  // A definition in the tail can resolve a reference anywhere in the message.
  if (settledCount && Object.keys(tail.links).length) {
    settledCount = 0;
    settledLength = 0;
    tail = markdown.lexer(source);
  }

  const tokens = settledCount && previous
    ? Object.assign([...previous.tokens.slice(0, settledCount), ...tail], { links: tail.links })
    : tail;

  if (!Object.keys(tokens.links).length && !/<\/?a(?=[\s/>])/i.test(source)) {
    let offset = settledLength;
    // Restart at a top-level paragraph break with a complete line after it.
    // This leaves the last block mutable and avoids splitting a list, fence,
    // quote, or table across lexing calls.
    for (let index = settledCount; index < tokens.length; index++) {
      const token = tokens[index];
      if (!source.startsWith(token.raw, offset)) break;
      offset += token.raw.length;
      if (token.type !== "space" || !/\n[ \t]*\n$/.test(token.raw)) continue;
      const endOfLine = source.indexOf("\n", offset);
      if (endOfLine !== -1 && source.slice(offset, endOfLine).trim()) {
        settledLength = offset;
        settledCount = index + 1;
      }
    }
  }

  return { source, tokens, settledCount, settledLength };
}

export function decodeMarkdownEntities(value: string) {
  return value.replace(/&(#(?:[xX][\da-fA-F]{1,6}|\d{1,7})|[a-zA-Z][\da-zA-Z]+);/g, (raw, name: string) => {
    if (name[0] !== "#") return decodeNamedCharacterReference(name) || raw;

    const hex = name[1]?.toLowerCase() === "x";
    const point = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return !point || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)
      ? "\uFFFD"
      : String.fromCodePoint(point);
  });
}

export function safeMarkdownUrl(value: string, kind: "link" | "image") {
  const href = value.trim();
  // Block control characters, browser backslash normalization, and ambiguous
  // scheme-relative addresses before allowing relative paths and fragments.
  if (!href || /[\u0000-\u001f\u007f\\]/.test(href) || href.startsWith("//")) return null;

  const scheme = /^[^/?#]*:/.exec(href)?.[0].toLowerCase();
  if (!scheme) return { href, external: false };
  if (scheme === "mailto:" && kind === "link") return { href, external: false };
  if (!/^https?:\/\//i.test(href)) return null;

  try {
    const parsed = new URL(href);
    if (parsed.username || parsed.password) return null;
    return { href: parsed.href, external: true };
  } catch {
    return null;
  }
}
