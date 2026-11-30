import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { NextApiRequest, NextApiResponse } from "next";

export const config = { api: { bodyParser: { sizeLimit: "30mb" }, responseLimit: false } };

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const loopbackPeers = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function localRequest(req: NextApiRequest) {
  if (!loopbackPeers.has(req.socket.remoteAddress ?? "") || !req.headers.host) return false;
  try {
    const host = new URL("http://" + req.headers.host);
    if (!loopbackHosts.has(host.hostname) || host.host !== req.headers.host.toLowerCase()) return false;
    if (req.headers.origin && new URL(req.headers.origin).host !== host.host) return false;
    return req.headers["x-myhernes-client"] === "workspace" && req.headers["sec-fetch-site"] !== "cross-site";
  } catch {
    return false;
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (!localRequest(req)) return res.status(403).json({ detail: "Open the workspace on localhost." });
  const segments = req.query.path;
  if (!Array.isArray(segments) || segments[0] !== "v1" ||
      segments.some(part => !/^[a-zA-Z0-9_.-]+$/.test(part) || part === "." || part === "..")) {
    return res.status(404).end();
  }
  const method = req.method ?? "GET";
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return res.status(405).end();
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const endpoint = new URL(process.env.MYHERNES_API_URL || "http://127.0.0.1:8000");
    if (!loopbackHosts.has(endpoint.hostname) || !["http:", "https:"].includes(endpoint.protocol)) {
      return res.status(503).json({ detail: "Configure a loopback workspace API address." });
    }
    endpoint.pathname = "/" + segments.join("/");
    for (const [key, value] of Object.entries(req.query)) {
      if (!value || key === "path") continue;
      for (const item of Array.isArray(value) ? value : [value]) endpoint.searchParams.append(key, item);
    }
    const token = process.env.MYHERNES_API_TOKEN ?? JSON.parse(
      await readFile(join(homedir(), "myhernes.config.json"), "utf8")
    ).workspace_token;
    if (typeof token !== "string" || token.length < 32) {
      return res.status(503).json({ detail: "Start the workspace API to initialize local access." });
    }
    const response = await fetch(endpoint, {
      method, signal: abort.signal, redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: req.headers.accept || "application/json" },
      body: method === "GET" || !req.body ? undefined : JSON.stringify(req.body),
    });
    res.statusCode = response.status;
    if (response.headers.get("content-type")?.startsWith("text/event-stream")) {
      res.setHeader("Cache-Control", "no-store, no-transform");
    }
    for (const header of ["content-type", "content-disposition", "x-content-type-options", "retry-after", "x-accel-buffering", "x-myhernes-turn"]) {
      const value = response.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    if (!response.body) return res.end();
    res.flushHeaders();
    await pipeline(Readable.from(response.body as unknown as AsyncIterable<Uint8Array>), res);
  } catch {
    if (!res.headersSent && !res.destroyed) res.status(503).json({ detail: "The workspace API is unavailable." });
    else res.destroy();
  }
}
