import { expect, test } from "bun:test";
import { webSearchSources } from "../src/lib/web-search";

test("search traces use the returned titles and URLs in result order", () => {
  const output = [
    "1. Image component\r\n   https://docs.example/image\r\n   Image docs.",
    "2. Build cache\r\n   https://build.example/cache\r\n   Cache docs.",
    "3. Duplicate\r\n   https://docs.example/image\r\n   Same source.",
  ].join("\r\n\r\n");
  expect(webSearchSources(output)).toEqual([
    { title: "Image component", href: "https://docs.example/image", hostname: "docs.example" },
    { title: "Build cache", href: "https://build.example/cache", hostname: "build.example" },
  ]);
});

test("search traces ignore malformed and unsafe link targets", () => {
  const output = [
    "1. Script\n   javascript:alert(1)\n   Unsafe link.",
    "2. Broken\n   https://[invalid]\n   Malformed link.",
    "3. Misleading\n   https://trusted.example@other.example/path\n   Embedded credentials.",
    "4. \n   https://example.org/\n   Untitled source.",
  ].join("\n\n");
  expect(webSearchSources(output)).toEqual([
    { title: "example.org", href: "https://example.org/", hostname: "example.org" },
  ]);
  expect(webSearchSources("No results. Try different keywords.")).toEqual([]);
});
