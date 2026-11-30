"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { ProviderLogo } from "@/components/models/provider-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  connectProvider, disconnectProvider, fetchGoogleConnection, fetchProviderConnections,
  setupGoogleConnection, startProviderSignIn, testProviderConnection, type ProviderConnection,
} from "@/lib/api";

async function readGoogleClient(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size || file.size > 65536) {
    throw new Error("Select your Google web OAuth client JSON file.");
  }
  try {
    const { web } = JSON.parse(await file.text());
    if (typeof web?.client_id === "string" && typeof web?.client_secret === "string") {
      return { client_id: web.client_id, client_secret: web.client_secret };
    }
  } catch {
    // Report the file type without exposing its contents.
  }
  throw new Error("Select a valid Google web OAuth client JSON file.");
}

function ConnectionRow({ provider, googleReady, onChange }: {
  provider: ProviderConnection;
  googleReady: boolean;
  onChange: () => void;
}) {
  const { provider_id: id, name, kind, configured, stored } = provider;
  const google = id === "google_vertex";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function run(action: () => Promise<void>, success = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The connection request failed.");
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run(async () => {
      if (google) {
        const client = await readGoogleClient(values.get("client"));
        await setupGoogleConnection({
          client_id: client.client_id,
          client_secret: client.client_secret,
          project: String(values.get("project")).trim(),
          location: String(values.get("location")).trim(),
          models: String(values.get("models")).split(/[\s,]+/).filter(Boolean),
        });
      } else {
        await connectProvider(id, {
          key: kind === "local" ? undefined : String(values.get("key")),
          endpoint: kind === "azure" || kind === "local" ? String(values.get("endpoint")) : undefined,
          deployment: kind === "azure" ? String(values.get("deployment")).trim() : undefined,
        });
      }
      form.reset();
      onChange();
    }, google ? "OAuth client saved. Continue with Google." : "Connection verified and saved.");
  }

  return (
    <details className="group py-3 first:pt-0 last:pb-0">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background"><ProviderLogo id={id} /></span>
        <span className="min-w-0 flex-1 text-sm font-medium">{name}</span>
        <span className="text-xs text-muted-foreground">{configured ? "Configured" : "Not configured"}</span>
        <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-3 rounded-lg border bg-background p-3">
        {(kind !== "oauth" || google) && <form onSubmit={save} className="grid gap-3">
          <fieldset disabled={busy} className="grid gap-3">
            {google && <>
              <p className="text-xs text-muted-foreground">
                Register <code className="break-all">http://127.0.0.1:8000/v1/connections/google/callback</code> in your Google OAuth client.
              </p>
              <label className="grid gap-1.5 text-xs">OAuth client JSON<Input name="client" type="file" accept=".json,application/json" required /></label>
              <label className="grid gap-1.5 text-xs">Google Cloud project ID<Input name="project" required /></label>
              <label className="grid gap-1.5 text-xs">Vertex AI location<Input name="location" defaultValue="global" required /></label>
              <label className="grid gap-1.5 text-xs">Gemini model IDs<Input name="models" placeholder="Separate model IDs with commas" required /></label>
            </>}
            {(kind === "azure" || kind === "local") && (
              <label className="grid gap-1.5 text-xs">Server URL<Input name="endpoint" type="url" defaultValue={provider.endpoint ?? ""} required /></label>
            )}
            {kind === "azure" && (
              <label className="grid gap-1.5 text-xs">Azure deployment name<Input name="deployment" defaultValue={provider.deployment ?? ""} required /></label>
            )}
            {(kind === "api_key" || kind === "azure") && (
              <label className="grid gap-1.5 text-xs">API key<Input name="key" type="password" autoComplete="off" maxLength={2048} required /></label>
            )}
            <Button type="submit" size="sm" className="justify-self-start">{google ? "Save OAuth client" : "Test and save"}</Button>
          </fieldset>
        </form>}
        <div className="flex flex-wrap gap-2">
          {kind === "oauth" && <Button type="button" size="sm" disabled={busy || (google && !googleReady)}
            onClick={() => void run(async () => {
              const { url } = await startProviderSignIn(google ? "google" : "codex");
              window.location.assign(url);
            })}>
            {google ? "Continue with Google" : "Continue with ChatGPT"}
          </Button>}
          {configured && <Button type="button" variant="outline" size="sm" disabled={busy}
            onClick={() => void run(async () => { await testProviderConnection(id); }, "Connection verified.")}>
            Test connection
          </Button>}
          {(stored || (configured && kind === "oauth")) && <Button type="button" variant="ghost" size="sm" disabled={busy}
            onClick={() => void run(async () => {
              await disconnectProvider(google ? "google" : id);
              onChange();
            }, "Saved connection removed.")}>
            Disconnect
          </Button>}
        </div>
        {busy && <p role="status" className="text-xs text-muted-foreground">Working…</p>}
        {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </details>
  );
}

export function ProviderConnections({ onChange }: { onChange: () => void }) {
  const [providers, setProviders] = useState<ProviderConnection[] | null>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetchProviderConnections(controller.signal), fetchGoogleConnection(controller.signal)])
      .then(([connections, google]) => {
        if (controller.signal.aborted) return;
        setProviders(connections.providers);
        setGoogleReady(google.ready);
        setError("");
      })
      .catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load providers.");
      });
    return () => controller.abort();
  }, [revision]);

  function refresh() {
    setRevision(current => current + 1);
    onChange();
  }

  return <>
    {error && <div className="flex items-center gap-3">
      <p role="alert" className="text-sm text-destructive">{error}</p>
      <Button type="button" size="sm" variant="outline" onClick={refresh}>Retry</Button>
    </div>}
    {!providers && !error && <p role="status" className="text-sm text-muted-foreground">Loading providers…</p>}
    {providers?.map(provider => <ConnectionRow key={provider.provider_id}
      provider={provider} googleReady={googleReady} onChange={refresh} />)}
  </>;
}
