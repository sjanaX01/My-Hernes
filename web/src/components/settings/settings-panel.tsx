"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Bot, Cpu, Monitor, Plug, RefreshCw, Search, Settings2, UserRound, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { fetchAgents, fetchProviders, type Agent, type ProvidersResponse } from "@/lib/api";
import ModelPicker from "@/components/models/model-picker";

const sections = [
  { id: "general", label: "General", icon: Settings2, keywords: "appearance theme light dark conversations shortcuts" },
  { id: "agents", label: "Agents", icon: Bot, keywords: "assistants tools" },
  { id: "models", label: "Models & providers", icon: Cpu, keywords: "default model provider" },
  { id: "plugins", label: "Plugins", icon: Plug, keywords: "connections integrations" },
  { id: "skills", label: "Skills", icon: Wrench, keywords: "instructions capabilities" },
  { id: "profile", label: "Profile", icon: UserRound, keywords: "account name personal" },
] as const;
type SectionId = (typeof sections)[number]["id"];
type Preferences = { name: string; theme: string; provider: string; model: string };

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem("myhernes.default-model") || "null");
    return {
      name: localStorage.getItem("myhernes.profile.name") || "Subha",
      theme: localStorage.getItem("myhernes.theme") === "light" ? "light" : "dark",
      provider: typeof saved?.provider_id === "string" ? saved.provider_id : "",
      model: typeof saved?.model === "string" ? saved.model : "",
    };
  } catch {
    return { name: "Subha", theme: "dark", provider: "", model: "" };
  }
}

const selectClass = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:w-52";

function SettingsRow({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0"><p className="text-sm font-medium">{title}</p><p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p></div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return <section><h3 className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{title}</h3><div className="divide-y divide-border/70 rounded-xl bg-muted/40 p-5">{children}</div></section>;
}

function AgentSettings() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetchAgents(controller.signal).then(setAgents).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load agents.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);
  return (
    <SettingsGroup title="Workspace agents">
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading agents…</p>}
      {error && <div className="space-y-3"><p role="alert" className="text-sm text-destructive">{error}</p><Button type="button" variant="outline" size="sm" onClick={() => { setLoading(true); setError(""); setRevision(value => value + 1); }}><RefreshCw />Retry</Button></div>}
      {!loading && !error && agents.length === 0 && <p className="text-sm text-muted-foreground">No agents are configured yet.</p>}
      {!error && agents.map(agent => (
        <div key={agent.id} className="flex gap-3 py-4 first:pt-0 last:pb-0">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background"><Bot className="size-5 text-muted-foreground" /></span>
          <div className="min-w-0"><h4 className="text-sm font-medium">{agent.name}</h4><p className="mt-1 text-sm text-muted-foreground">{agent.description || agent.title}</p><p className="mt-2 break-words text-xs text-muted-foreground">{agent.provider} · {agent.model}</p></div>
        </div>
      ))}
    </SettingsGroup>
  );
}

function SettingsForm() {
  const [section, setSection] = useState<SectionId>("general");
  const [query, setQuery] = useState("");
  const [preferences, setPreferences] = useState(readPreferences);
  const [modelChanged, setModelChanged] = useState(false);
  const [catalog, setCatalog] = useState<ProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetchProviders(controller.signal, revision > 0).then(setCatalog).catch(reason => {
      if (!controller.signal.aborted) setCatalogError(reason instanceof Error ? reason.message : "Could not load providers.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  const filtered = sections.filter(item => `${item.label} ${item.keywords}`.toLowerCase().includes(query.trim().toLowerCase()));
  const active = filtered.find(item => item.id === section) ?? filtered[0];
  const provider = catalog?.providers.find(item => item.provider_id === preferences.provider);
  const validModel = !preferences.provider || Boolean(provider?.configured && provider.models.some(item => item.id === preferences.model));
  const editable = active && ["general", "profile", "models"].includes(active.id);

  function update(changes: Partial<Preferences>) {
    setPreferences(current => ({ ...current, ...changes }));
    setNotice(""); setError("");
  }
  function save(event: FormEvent) {
    event.preventDefault(); setError(""); setNotice("");
    if (!preferences.name.trim()) { setError("Enter a display name in Profile."); return; }
    if (modelChanged && (!validModel || loading)) { setError("Choose an available model or use the server default."); return; }
    try {
      localStorage.setItem("myhernes.profile.name", preferences.name.trim());
      localStorage.setItem("myhernes.theme", preferences.theme);
      if (modelChanged) {
        if (preferences.provider) localStorage.setItem("myhernes.default-model", JSON.stringify({ provider_id: preferences.provider, model: preferences.model }));
        else localStorage.removeItem("myhernes.default-model");
      }
      document.documentElement.classList.toggle("dark", preferences.theme === "dark");
      window.dispatchEvent(new Event("myhernes:appearance"));
      window.dispatchEvent(new Event("myhernes:profile"));
      setPreferences(current => ({ ...current, name: current.name.trim() }));
      setModelChanged(false); setNotice("Preferences saved.");
    } catch { setError("Preferences could not be saved. Check browser storage permissions."); }
  }

  return (
    <form onSubmit={save} className="flex h-full min-h-0 w-full flex-col sm:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-border bg-muted/20 px-3 pt-5 pb-3 sm:w-60 sm:border-r sm:border-b-0 sm:pt-7 sm:pb-5">
        <h2 className="px-3 text-sm font-semibold">Settings</h2>
        <div className="relative mt-5 mb-3"><Search aria-hidden="true" className="absolute top-2.5 left-3 size-4 text-muted-foreground" /><Input aria-label="Search settings" placeholder="Search settings…" value={query} onChange={event => setQuery(event.target.value)} className="rounded-lg bg-background/40 pl-9 text-xs md:text-xs" /></div>
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto sm:min-h-0 sm:flex-1 sm:flex-col sm:overflow-y-auto">
          {filtered.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={active?.id === id ? "page" : undefined} onClick={() => { setSection(id); setError(""); setNotice(""); }}
              className={`flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${active?.id === id ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"} ${id === "profile" ? "sm:mt-5" : ""}`}>
              <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.7} />{label}
            </button>
          ))}
        </nav>
        <div className="mt-6 hidden items-center gap-2 px-3 text-xs text-muted-foreground sm:flex"><Bot className="size-4" /><span>MyHernes <span className="text-muted-foreground/60">/ Personal workspace</span></span></div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-7 pb-8 sm:px-10 sm:pt-10">
          {active ? <>
            <h1 className="pr-8 text-2xl font-semibold tracking-tight sm:text-3xl">{active.label}</h1>
            <p className="mt-2 mb-8 text-sm leading-6 text-muted-foreground">{({ general: "Make this workspace feel like yours.", profile: "Your personal details in this workspace.", models: "Set the starting point for new conversations.", agents: "The assistants available in your workspace.", plugins: "Connect your workspace to your tools.", skills: "Reusable instructions for your assistants." })[active.id]}</p>
            <div className="space-y-7">
              {active.id === "general" && <>
                <SettingsGroup title="Appearance"><SettingsRow title="Theme" description="Choose light or dark colors for your workspace."><select aria-label="Theme" value={preferences.theme} onChange={event => update({ theme: event.target.value })} className={selectClass}><option value="dark">Dark</option><option value="light">Light</option></select></SettingsRow></SettingsGroup>
                <SettingsGroup title="Conversations">
                  <SettingsRow title="Send shortcut" description="Send a message, or start a new line with Shift + Enter."><span className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm text-muted-foreground"><kbd className="font-sans">Enter</kbd> to send</span></SettingsRow>
                  <SettingsRow title="Default model" description="Choose a provider and model for new conversations."><Button type="button" variant="outline" onClick={() => setSection("models")}>Manage models</Button></SettingsRow>
                </SettingsGroup>
              </>}
              {active.id === "profile" && <SettingsGroup title="Personal details"><SettingsRow title="Display name" description="Your name in this workspace."><Input aria-label="Display name" autoComplete="nickname" maxLength={80} value={preferences.name} onChange={event => update({ name: event.target.value })} className="w-full rounded-lg sm:w-52" /></SettingsRow><p className="pt-4 text-xs leading-5 text-muted-foreground">Your profile is saved locally in this browser.</p></SettingsGroup>}
              {active.id === "models" && <>
                <SettingsGroup title="Default model">
                  <SettingsRow title="Model & provider" description="Existing conversations keep their selected model.">
                    <div className="w-full rounded-lg border border-border bg-background px-1 sm:w-52">
                      <ModelPicker catalog={catalog} selection={preferences.provider ? { provider_id: preferences.provider, model: preferences.model } : null}
                        triggerLabel={preferences.provider ? undefined : "Server default"} loading={loading} error={catalogError}
                        onSelect={next => { update({ provider: next.provider_id, model: next.model }); setModelChanged(true); }}
                        onRefresh={() => { setLoading(true); setCatalogError(""); setRevision(value => value + 1); }} />
                    </div>
                  </SettingsRow>
                  <div className="flex items-center justify-between gap-4 pt-4"><p className="text-xs leading-5 text-muted-foreground">Provider credentials are managed on the server.</p>{preferences.provider && <Button type="button" variant="ghost" size="sm" onClick={() => { update({ provider: "", model: "" }); setModelChanged(true); }}>Use server default</Button>}</div>
                </SettingsGroup>
                {catalogError && <p role="alert" className="text-sm text-destructive">{catalogError}</p>}
              </>}
              {active.id === "agents" && <AgentSettings />}
              {(active.id === "plugins" || active.id === "skills") && <section className="flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 text-center"><active.icon className="size-7 text-muted-foreground/60" strokeWidth={1.5} /><h3 className="mt-4 text-sm font-medium">{active.id === "plugins" ? "No plugins connected" : "No skills added"}</h3><p className="mt-2 max-w-xs text-sm leading-6 text-muted-foreground">{active.id === "plugins" ? "Plugin configuration is not available yet." : "Skill configuration is not available yet."}</p></section>}
            </div>
          </> : <div className="flex h-full flex-col items-center justify-center text-center"><Search className="size-6 text-muted-foreground" /><h1 className="mt-4 text-lg font-medium">No matching settings</h1><p className="mt-2 text-sm text-muted-foreground">Try a different search.</p><Button type="button" variant="ghost" className="mt-4" onClick={() => setQuery("")}>Clear search</Button></div>}
        </div>
        <footer className="flex min-h-19 shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4 sm:px-10">
          <div className="min-w-0 flex-1">{error ? <p role="alert" className="text-xs text-destructive">{error}</p> : notice ? <p role="status" className="text-xs">{notice}</p> : <p className="flex items-center gap-2 text-xs text-muted-foreground"><Monitor className="size-3.5 shrink-0" />Preferences apply to this browser.</p>}</div>
          {editable && <div className="flex items-center gap-2"><Button type="button" variant="ghost" size="sm" aria-label="Restore defaults" onClick={() => { setPreferences({ name: "Subha", theme: "dark", provider: "", model: "" }); setModelChanged(true); setError(""); setNotice("Defaults restored. Save to apply."); }}>Reset</Button><Button type="submit" size="sm">Save changes</Button></div>}
        </footer>
      </div>
    </form>
  );
}

const subscribeReady = () => () => {};

export function SettingsPanel() {
  const ready = useSyncExternalStore(subscribeReady, () => true, () => false);
  return ready ? <SettingsForm /> : <div role="status" className="p-8 text-sm text-muted-foreground">Loading settings…</div>;
}

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(780px,calc(100dvh-3rem))] w-[calc(100%-1.5rem)] max-w-6xl gap-0 overflow-hidden rounded-2xl p-0 shadow-2xl sm:w-[calc(100%-5rem)] sm:max-w-6xl [&>[data-slot=dialog-close]]:z-10">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">Manage your workspace, appearance, agents, profile, and default models.</DialogDescription>
        <SettingsPanel />
      </DialogContent>
    </Dialog>
  );
}
