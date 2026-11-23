"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { ProviderLogo } from "@/components/models/provider-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { request } from "@/lib/api";

type Connection = "codex" | "google" | "anthropic";
type Status = { configured: boolean; ready?: boolean; stored?: boolean; revoked?: boolean };
const labels = {
  codex: ["ChatGPT · Codex", "Use your eligible ChatGPT plan for conversations.", "codex"],
  google: ["Google Cloud", "Use Gemini on Vertex AI, billed to your Google Cloud project.", "google_vertex"],
  anthropic: ["Claude", "Use an Anthropic Console API key. Claude plans have separate billing.", "claude"],
} as const;

async function connection(id: Connection, suffix = "", method = "GET", body?: object, signal?: AbortSignal) {
  return request("/v1/connections/" + id + suffix, {
    method, signal, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
}

function AccountConnection({ id, onChange }: { id: Connection; onChange: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [editingClient, setEditingClient] = useState(false);
  const [key, setKey] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [modelIds, setModelIds] = useState("");
  const [location, setLocation] = useState("global");
  const [title, description, icon] = labels[id];

  useEffect(() => {
    const controller = new AbortController();
    connection(id, "", "GET", undefined, controller.signal).then(r => r.json()).then(value => {
      if (!controller.signal.aborted) setStatus(value);
    }).catch(() => { if (!controller.signal.aborted) setError("Connection status is unavailable."); });
    return () => controller.abort();
  }, [id, revision]);

  async function act(action: "signin" | "setup" | "key" | "disconnect") {
    setBusy(true); setError(""); setNotice("");
    try {
      if (action === "signin") {
        const { url } = await (await connection(id, "/start", "POST")).json();
        const consent = new URL(url);
        const expected = id === "google" ? "https://accounts.google.com" : "https://auth.openai.com";
        if (consent.origin !== expected) throw new Error("The server returned an unexpected sign-in address.");
        window.location.assign(consent.href);
        return;
      }
      if (action === "setup") {
        if (!file || file.size > 65536) throw new Error("Choose your Google Cloud web client JSON file (up to 64 KB).");
        let client;
        try { client = JSON.parse(await file.text()).web; } catch { /* Show setup guidance below. */ }
        if (!client?.client_id || !client.client_secret || !client.project_id ||
          !client.redirect_uris?.includes("http://127.0.0.1:8000/v1/connections/google/callback"))
          throw new Error("Choose a web client JSON that includes the callback address shown below.");
        const models = modelIds.split(",").map(value => value.trim()).filter(Boolean);
        if (!models.length) throw new Error("Enter at least one Gemini model ID for your project.");
        setStatus(await (await connection(id, "/setup", "PUT", {
          client_id: client.client_id, client_secret: client.client_secret, project: client.project_id, location: location.trim(), models,
        })).json());
        setFile(null); setEditingClient(false);
        setNotice("Client saved. Continue with Google to connect.");
      } else if (action === "key") {
        await connection(id, "", "PUT", { key: key.trim() });
        setKey("");
        setStatus(await (await connection(id)).json());
        setNotice("API key connected.");
      } else {
        const result = await (await connection(id, "", "DELETE")).json();
        setStatus(await (await connection(id)).json());
        setNotice(result.revoked === false ? "Disconnected locally. You can also revoke access in your provider account." : "Saved connection removed.");
      }
      onChange();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the connection."); }
    finally { setBusy(false); }
  }

  return <div className="py-3 first:pt-0 last:pb-0">
    <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setKey(""); }}
      className="flex w-full items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background"><ProviderLogo id={icon} /></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{title}</span><span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{description}</span></span>
      <span className="sr-only">{status?.configured ? "Connected" : "Connection settings"}</span>
      {status?.configured && <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />}
      <ChevronDown className={`size-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
    {open && <div className="mt-3 grid gap-3 rounded-lg border bg-background p-3">
      {!status && !error && <p role="status" className="text-xs">Checking connection…</p>}
      {!status && error && <Button type="button" variant="outline" size="sm" onClick={() => { setError(""); setRevision(n => n + 1); }}>Retry</Button>}
      {status && id === "google" && (!status.ready || editingClient) && <>
        <p className="text-xs leading-5 text-muted-foreground">Enable Vertex AI in your Google Cloud project. Create a web OAuth client and register this redirect URI. <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer" className="underline">Open Google Cloud</a></p>
        <code className="select-all break-all rounded bg-muted p-2 text-xs">http://127.0.0.1:8000/v1/connections/google/callback</code>
        <label className="grid gap-1 text-xs">OAuth client JSON<Input type="file" accept="application/json,.json" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="grid gap-1 text-xs">Vertex AI location<Input value={location} onChange={e => setLocation(e.target.value)} /></label>
        <label className="grid gap-1 text-xs">Gemini model IDs, separated by commas<Input placeholder="Enter a model from your Vertex AI project" value={modelIds} onChange={e => setModelIds(e.target.value)} /></label>
        <Button type="button" size="sm" disabled={busy || !file || !modelIds.trim() || !location.trim()} onClick={() => void act("setup")}>Save Google client</Button>
      </>}
      {status?.ready && id === "google" && !status.configured &&
        <button type="button" className="justify-self-start text-xs underline" onClick={() => setEditingClient(!editingClient)}>{editingClient ? "Cancel editing" : "Change Google client or models"}</button>}
      {status && id === "anthropic" && <>
        <label className="grid gap-1.5 text-xs">Anthropic API key<Input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" placeholder="Enter your API key" /></label>
        <div className="flex flex-wrap items-center gap-3"><Button type="button" size="sm" disabled={busy || !key.trim()} onClick={() => void act("key")}>Connect key</Button><a className="text-xs underline" href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">Get an API key</a></div>
      </>}
      {status && (id === "codex" || (id === "google" && status.ready)) &&
        <Button type="button" size="sm" variant={status.configured ? "outline" : "default"} disabled={busy} onClick={() => void act("signin")}>{id === "codex" ? "Continue with ChatGPT" : "Continue with Google"}</Button>}
      {status?.configured && (id !== "anthropic" || status.stored) &&
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void act("disconnect")}>Disconnect</Button>}
      {busy && <p role="status" className="text-xs text-muted-foreground">Updating connection…</p>}
      {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>}
  </div>;
}

export function AccountConnections({ onChange }: { onChange: () => void }) {
  return <>{(["codex", "google", "anthropic"] as const).map(id => <AccountConnection key={id} id={id} onChange={onChange} />)}</>;
}
