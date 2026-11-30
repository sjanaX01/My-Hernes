import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownMessageText } from "../src/components/conversation/MarkdownMessageText";
import { lexMarkdown } from "../src/lib/chat-markdown";

const render = (content, streaming = false) =>
  renderToStaticMarkup(createElement(MarkdownMessageText, { content, streaming }));

test("reuses settled blocks during streaming and refreshes forward references", () => {
  const previous = lexMarkdown("# First\r\n\r\nSee [docs][ref].\r\n");
  const next = lexMarkdown(previous.source + "More text.", previous);
  expect(next.tokens[0]).toBe(previous.tokens[0]);
  expect(next.tokens).toEqual(lexMarkdown(next.source).tokens);

  const resolved = lexMarkdown(next.source + "\n\n[ref]: https://example.test/docs", next);
  expect(resolved.tokens).toEqual(lexMarkdown(resolved.source).tokens);
  expect(resolved.tokens.find(token => token.type === "paragraph").tokens[1]).toMatchObject({
    type: "link",
    href: "https://example.test/docs",
  });
});

test("streamed lists, tables, and fences converge to the full document", () => {
  const chunks = [
    "4. Begin\n\n\u00a0\n", "5. Finish\n\n", "Separate paragraph.\n\n",
    "| Name | Value |\n", "| --- | ---: |\n", "| One | ", "2 |\n\n",
    "~~~js\n", "const x = 1;\n\n", "console.log(x);\n", "~~~\n\n",
    "$$\n", "x^2\n", "$$\n",
  ];
  let source = "";
  let document;
  for (const chunk of chunks) {
    source += chunk;
    document = lexMarkdown(source, document);
    expect(document.tokens).toEqual(lexMarkdown(source).tokens);
  }
  expect(document.tokens.filter(token => token.type !== "space").map(token => token.type))
    .toEqual(["list", "paragraph", "table", "code", "displayMath"]);
});

test("renders nested formatting, lists, quotes, tables, and math", () => {
  const html = render([
    "## Heading",
    "4. **A *nested* heading**\n   - [x] Complete\n   - [ ] Pending",
    "> Quoted `code`",
    "| Label | Number |\n| --- | ---: |\n| A | 2 |",
    "Pay $5 or $10. Given $x^2$.",
    "$$\nx = 2\n$$",
  ].join("\n\n"));

  expect(html).toContain("<h2>Heading</h2>");
  expect(html).toContain('<ol start="4"><li><strong>A <em>nested</em> heading</strong><ul>');
  expect(html.match(/type="checkbox" disabled=""/g)).toHaveLength(2);
  expect(html.match(/checked=""/g)).toHaveLength(1);
  expect(html).toContain("<blockquote><p>Quoted <code>code</code></p></blockquote>");
  expect(html).toContain('<th scope="col" style="text-align:right">Number</th>');
  expect(html).toContain("Pay $5 or $10.");
  expect(html).toContain("katex-display");
});

test("renders only safe URLs, with HTML shown literally and image alt text preserved", () => {
  const html = render([
    "[External](https://example.test/?a=1&amp;b=2)",
    "[Relative](/docs) [Fragment](#examples) [Email](mailto:help@example.test)",
    "[Rejected](unsupported&colon;address) [Network path](//example.test)",
    "![**Logo** &copy;](/logo.png) ![Unavailable](mailto:help@example.test)",
    "<mark>Literal HTML</mark>",
    "&#38;amp; &lt; &ouml;",
  ].join("\n\n"));

  expect(html).toContain('href="https://example.test/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer"');
  expect(html).toContain('href="/docs"');
  expect(html).toContain('href="#examples"');
  expect(html).toContain('href="mailto:help@example.test"');
  expect(html).toContain("<p>Rejected Network path</p>");
  expect(html).toContain('src="/logo.png" alt="Logo ©"');
  expect(html.match(/<img /g)).toHaveLength(1);
  expect(html).toContain("&lt;mark&gt;Literal HTML&lt;/mark&gt;");
  expect(html).toContain("&amp;amp; &lt; ö");
});

test("uses a plain preview for unfinished syntax and renders open fences as code", () => {
  const partial = "Here is [a link](https://exa";
  expect(render(partial, true)).toContain("<p>Here is a link</p>");
  expect(render(partial)).toContain("[a link](");
  expect(render("Here is **text", true)).toContain("<p>Here is text</p>");
  expect(render("Here is **text**", true)).toContain("<strong>text</strong>");
  const code = render("~~~js\nconst x = 1;\n\nmore", true);
  expect(code).toContain('title="Copy code"');
  expect(code).toContain("const x = 1;\n\nmore");
});
