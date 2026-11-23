"use client";

import { useEffect, useId, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from "react";
import { Bot, Cpu, Monitor, RefreshCw, Search, Settings2, UserRound } from "lucide-react";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import {
  defaultPreferences, readPreferences, sameModel, savePreferences,
  type Preferences, type SendShortcut, type ThemePreference,
} from "@/components/settings/preferences";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { fetchAgents, fetchProviders, type Agent, type ProvidersResponse } from "@/lib/api";
import { AccountConnections } from "@/components/settings/provider-connections";
import { ProviderLogo } from "@/components/models/provider-logo";
import ModelPicker from "@/components/models/model-picker";

const sections = [
  { id: "general", label: "General", icon: Settings2, description: "Set your workspace theme and chat keyboard shortcut.", keywords: "appearance theme light dark system conversations shortcut enter keyboard" },
  { id: "models", label: "Models & providers", icon: Cpu, description: "Set the default model for new chats and check provider connections.", keywords: "default model provider connection status credentials" },
  { id: "agents", label: "Agents", icon: Bot, description: "See the assistants available in this workspace.", keywords: "assistants bots avatars tools" },
  { id: "profile", label: "Profile", icon: UserRound, description: "Manage your name in this workspace.", keywords: "account display name personal" },
] as const;
type SectionId = (typeof sections)[number]["id"];

function SettingsRow({ title, description, id, children }: { title: string; description: string; id?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0">
        {id ? <label htmlFor={id} className="text-sm font-medium">{title}</label> : <p className="text-sm font-medium">{title}</p>}
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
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
          <AgentAvatar agent={agent} className="size-10" />
          <div className="min-w-0"><h4 className="text-sm font-medium">{agent.name}</h4><p className="mt-1 text-sm text-muted-foreground">{agent.description || agent.title}</p><p className="mt-2 break-words text-xs text-muted-foreground">{agent.provider} · {agent.model}</p></div>
        </div>
      ))}
    </SettingsGroup>
  );
}

function ProviderSettings({ catalog, loading, error, onRefresh }: {
  catalog: ProvidersResponse | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
}) {
  return (
    <SettingsGroup title="Provider connections">
      <div className="flex items-center justify-between gap-3 pb-4">
        <p className="text-sm text-muted-foreground">Available providers in this workspace.</p>
        <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : undefined} /> Refresh
        </Button>
      </div>
      {loading && <p role="status" className="pt-3 text-sm text-muted-foreground">Checking providers…</p>}
      {error && <p role="alert" className="pt-3 text-sm text-destructive">{error}</p>}
      {!loading && !error && catalog?.providers.map(provider => (
        <div key={provider.provider_id} className="flex items-center gap-4 py-3 last:pb-0">
          <ProviderLogo id={provider.provider_id} />
          <p className="min-w-0 flex-1 text-sm font-medium">{provider.name}</p>
          <p className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden="true" className={`size-1.5 rounded-full ${provider.error ? "bg-amber-500" : provider.configured ? "bg-emerald-500" : "bg-muted-foreground/40"}`} />
            {provider.error ? "Models unavailable" : provider.configured ? "Configured" : "Not configured"}
          </p>
        </div>
      ))}
    </SettingsGroup>
  );
}

function SettingsForm({ initialSection }: { initialSection: SectionId }) {
  const fieldId = useId();
  const [section, setSection] = useState<SectionId>(initialSection);
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState(readPreferences);
  const [preferences, setPreferences] = useState(saved);
  const [catalog, setCatalog] = useState<ProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const filtered = sections.filter(item => `${item.label} ${item.keywords}`.toLowerCase().includes(query.trim().toLowerCase()));
  const active = filtered.find(item => item.id === section) ?? filtered[0];
  const modelChanged = !sameModel(preferences.model, saved.model);
  const needsCatalog = active?.id === "models" || Boolean(preferences.model && modelChanged);

  useEffect(() => {
    if (!needsCatalog) return;
    const controller = new AbortController();
    fetchProviders(controller.signal, revision > 0).then(setCatalog).catch(reason => {
      if (!controller.signal.aborted) setCatalogError(reason instanceof Error ? reason.message : "Could not load providers.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [needsCatalog, revision]);

  const dirty = modelChanged || preferences.name.trim() !== saved.name || preferences.theme !== saved.theme || preferences.shortcut !== saved.shortcut;
  const editable = active && active.id !== "agents";

  function update(changes: Partial<Preferences>) {
    setPreferences(current => ({ ...current, ...changes }));
    setNotice(""); setError("");
  }
  function refreshProviders() {
    setLoading(true);
    setCatalogError("");
    setRevision(value => value + 1);
  }
  function changeSection(next: SectionId) {
    setQuery("");
    setSection(next);
    setError("");
    setNotice("");
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty) return;
    setError(""); setNotice("");
    if (modelChanged && preferences.model) {
      const provider = catalog?.providers.find(item => item.provider_id === preferences.model?.provider_id);
      if (loading || !provider?.configured || !provider.models.some(item => item.id === preferences.model?.model)) {
        setError("Choose an available model or use the server default.");
        return;
      }
    }
    const next = { ...preferences, name: preferences.name.trim() };
    try {
      savePreferences(saved, next);
      setSaved(next);
      setPreferences(next);
      setNotice("Preferences saved.");
    } catch {
      setSaved(readPreferences());
      setError("Some preferences could not be saved. Check browser storage permissions.");
    }
  }

  return (
    <form onSubmit={save} className="flex h-full min-h-0 w-full flex-col sm:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-border bg-muted/20 px-3 pt-5 pb-3 sm:w-56 sm:border-r sm:border-b-0 sm:pt-7 sm:pb-5">
        <h2 className="px-3 text-base font-semibold">Settings</h2>
        <div className="relative mt-4 mb-3">
          <Search aria-hidden="true" className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input aria-label="Search settings" placeholder="Search settings…" value={query}
            onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
            className="rounded-lg bg-background/40 pl-9 text-xs md:text-xs" />
        </div>
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto sm:min-h-0 sm:flex-1 sm:flex-col sm:overflow-y-auto">
          {filtered.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={active?.id === id ? "page" : undefined} onClick={() => changeSection(id)}
              className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${active?.id === id ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"}`}>
              <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.7} />{label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <div className={`min-h-0 flex-1 overflow-y-auto px-5 pt-7 pb-8 sm:px-10 sm:pt-10 ${active?.id === "models" ? "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden" : ""}`}>
          {active ? <>
            <h1 className="pr-8 text-2xl font-semibold tracking-tight sm:text-3xl">{active.label}</h1>
            <p className="mt-2 mb-7 text-sm leading-6 text-muted-foreground">{active.description}</p>
            <div className="space-y-7">
              {active.id === "general" && <>
                <SettingsGroup title="Appearance">
                  <SettingsRow id={`${fieldId}-theme`} title="Theme" description="Choose a theme or follow your device settings.">
                    <NativeSelect id={`${fieldId}-theme`} value={preferences.theme} onChange={event => update({ theme: event.target.value as ThemePreference })} className="w-full sm:w-52">
                      <NativeSelectOption value="dark">Dark</NativeSelectOption>
                      <NativeSelectOption value="light">Light</NativeSelectOption>
                      <NativeSelectOption value="system">System</NativeSelectOption>
                    </NativeSelect>
                  </SettingsRow>
                </SettingsGroup>
                <SettingsGroup title="Conversations">
                  <SettingsRow id={`${fieldId}-shortcut`} title="Send shortcut" description={preferences.shortcut === "enter" ? "Use Shift + Enter to insert a new line." : "Use Enter to insert a new line."}>
                    <NativeSelect id={`${fieldId}-shortcut`} value={preferences.shortcut} onChange={event => update({ shortcut: event.target.value as SendShortcut })} className="w-full sm:w-52">
                      <NativeSelectOption value="enter">Enter</NativeSelectOption>
                      <NativeSelectOption value="mod-enter">Ctrl / ⌘ + Enter</NativeSelectOption>
                    </NativeSelect>
                  </SettingsRow>
                  <SettingsRow title="Default model" description="Choose a provider and model for new conversations."><Button type="button" variant="outline" onClick={() => changeSection("models")}>Manage models</Button></SettingsRow>
                </SettingsGroup>
              </>}
              {active.id === "profile" && <SettingsGroup title="Personal details">
                <SettingsRow id={`${fieldId}-name`} title="Display name" description="Shown in your new-chat greeting.">
                  <Input id={`${fieldId}-name`} placeholder="Your name" autoComplete="nickname" maxLength={80} value={preferences.name}
                    onChange={event => update({ name: event.target.value })} className="w-full rounded-lg sm:w-52" />
                </SettingsRow>
              </SettingsGroup>}
              {active.id === "models" && <>
                <SettingsGroup title="Default model">
                  <SettingsRow title="Model & provider" description="Existing conversations keep their selected model.">
                    <div className="w-full rounded-lg border border-border bg-background px-1 sm:w-52">
                      <ModelPicker catalog={catalog} selection={preferences.model}
                        triggerLabel={preferences.model ? undefined : "Server default"} loading={loading} error={catalogError}
                        onSelect={next => update({ model: next })} onRefresh={refreshProviders} />
                    </div>
                  </SettingsRow>
                  {preferences.model && <div className="flex justify-end pt-3"><Button type="button" variant="ghost" size="sm" onClick={() => update({ model: null })}>Use server default</Button></div>}
                </SettingsGroup>
                <SettingsGroup title="Connect an account">
                  <AccountConnections onChange={() => { refreshProviders(); window.dispatchEvent(new Event("myhernes:providers-changed")); }} />
                </SettingsGroup>
                <ProviderSettings catalog={catalog} loading={loading} error={catalogError} onRefresh={refreshProviders} />
              </>}
              {active.id === "agents" && <AgentSettings />}
            </div>
          </> : <div className="flex h-full flex-col items-center justify-center text-center"><Search className="size-6 text-muted-foreground" /><h1 className="mt-4 text-lg font-medium">No matching settings</h1><p className="mt-2 text-sm text-muted-foreground">Try a different search.</p><Button type="button" variant="ghost" className="mt-4" onClick={() => setQuery("")}>Clear search</Button></div>}
        </div>
        <footer className="flex min-h-19 shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4 sm:px-10">
          <div className="min-w-0 flex-1">{error ? <p role="alert" className="text-xs text-destructive">{error}</p> : notice ? <p role="status" className="text-xs">{notice}</p> : <p className="flex items-center gap-2 text-xs text-muted-foreground"><Monitor className="size-3.5 shrink-0" />Preferences apply to this browser.</p>}</div>
          {(editable || dirty) && <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => update(defaultPreferences)}>Restore defaults</Button>
            <Button type="submit" size="sm" disabled={!dirty}>Save changes</Button>
          </div>}
        </footer>
      </div>
    </form>
  );
}

const subscribeReady = () => () => {};

export function SettingsPanel({ initialSection = "general" }: { initialSection?: SectionId }) {
  const ready = useSyncExternalStore(subscribeReady, () => true, () => false);
  return ready ? <SettingsForm initialSection={initialSection} /> : <div role="status" className="p-8 text-sm text-muted-foreground">Loading settings…</div>;
}

export function SettingsDialog({ open, onOpenChange, returnFocus }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent finalFocus={returnFocus} className="flex h-[min(720px,calc(100dvh-1.5rem))] w-[calc(100%-1.5rem)] max-w-4xl gap-0 overflow-hidden rounded-2xl p-0 shadow-2xl sm:h-[min(720px,calc(100dvh-3rem))] sm:w-[calc(100%-5rem)] sm:max-w-4xl [&>[data-slot=dialog-close]]:z-10">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">Manage your workspace, appearance, agents, profile, and default models.</DialogDescription>
        <SettingsPanel />
      </DialogContent>
    </Dialog>
  );
}
