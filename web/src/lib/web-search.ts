export const WEB_SEARCH_TOOL = "web_search_tool";

export function webSearchSources(output: string) {
  const sources = new Map<string, { title: string; href: string; hostname: string }>();
  // The search tool prints a numbered title followed by an indented URL.
  for (const [, title, address] of output.matchAll(/^\d+\. ([^\r\n]*)\r?\n {3}(\S+)[ \t]*\r?$/gm)) {
    if (!/^https?:\/\//i.test(address)) continue;
    try {
      const url = new URL(address);
      if (url.username || url.password || sources.has(url.href)) continue;
      sources.set(url.href, {
        title: title.trim() || url.hostname,
        href: url.href,
        hostname: url.hostname,
      });
    } catch {
      continue;
    }
  }
  return Array.from(sources.values());
}
