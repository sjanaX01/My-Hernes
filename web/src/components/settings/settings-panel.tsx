"use client";

import { useEffect, useId, useState, type ReactNode, type RefObject } from "react";
import { Bot, Cpu, RefreshCw, Search, Settings2, UserRound } from "lucide-react";
import ModelPicker from "@/components/models/model-picker";
import { previewModels } from "@/components/models/preview-models";
import { ProviderLogo } from "@/components/models/provider-logo";
import { AgentEditorDialog } from "@/components/agents/agent-editor-dialog";
import { AgentDataSettings } from "@/components/settings/agent-data-settings";
import { AccountConnections } from "@/components/settings/provider-connections";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { fetchAgentRegistry, saveDefaultAgent, type Agent, type AgentRegistry, type ModelSelection } from "@/lib/api";

const sections = [
  { id: "general", label: "General", icon: Settings2, description: "Set your workspace theme and chat keyboard shortcut.", keywords: "appearance theme light dark system conversations shortcut enter keyboard" },
  { id: "models", label: "Models", icon: Cpu, description: "Choose a default model and see the provider connections.", keywords: "provider gemini nvidia codex claude llm default" },
  { id: "agents", label: "Agents", icon: Bot, description: "Choose the default agent and manage each agent’s files and memory.", keywords: "assistants bots avatars tools default memory shared workspace" },
  { id: "profile", label: "Profile", icon: UserRound, description: "Manage your name in this workspace.", keywords: "account display name personal" },
] as const;

type SectionId = (typeof sections)[number]["id"];

function SettingsRow({ title, description, id, children }: { title: string; description: string; id?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0">
        {id
          ? <label htmlFor={id} className="text-sm font-medium">{title}</label>
          : <p className="text-sm font-medium">{title}</p>}
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{title}</h3>
      <div className="divide-y divide-border/70 rounded-xl bg-muted/40 p-5">{children}</div>
    </section>
  );
}

function DefaultAgentSettings() {
  const id = useId();
  const [registry, setRegistry] = useState<AgentRegistry | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [editing, setEditing] = useState(false);
  const selected = registry?.agents.find(agent => agent.id === selectedId)
    ?? registry?.agents.find(agent => agent.id === registry?.default_agent_id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchAgentRegistry(controller.signal).then(result => {
      if (!controller.signal.aborted) setRegistry(result);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load agents.");
    });
    return () => controller.abort();
  }, [revision]);

  async function changeDefault(agentId: string) {
    setSaving(true);
    setError("");
    try {
      const result = await saveDefaultAgent(agentId);
      setRegistry(current => current ? { ...current, ...result } : current);
      window.dispatchEvent(new Event("myhernes:default-agent-changed"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the default agent.");
    } finally {
      setSaving(false);
    }
  }

  function agentUpdated(saved: Agent) {
    setRegistry(current => current ? {
      ...current, agents: current.agents.map(agent => agent.id === saved.id ? saved : agent),
    } : current);
    window.dispatchEvent(new Event("myhernes:agent-profile-changed"));
  }

  return (
    <SettingsGroup title="Workspace agents">
      {registry?.default_agent_id ? <SettingsRow title="Default agent" id={id} description="Used when you start a new chat from the workspace.">
        <NativeSelect id={id} value={registry.default_agent_id} disabled={saving}
          onChange={event => void changeDefault(event.target.value)} className="w-full sm:w-52">
          {registry.agents.map(agent => <NativeSelectOption key={agent.id} value={agent.id}>{agent.name}</NativeSelectOption>)}
        </NativeSelect>
      </SettingsRow> : registry ? <p className="text-sm text-muted-foreground">Restart the MyHernes API to choose a default agent.</p>
        : error ? <Button type="button" variant="outline" size="sm"
        onClick={() => { setError(""); setRevision(value => value + 1); }}>Retry loading agents</Button>
        : <p role="status" className="text-sm text-muted-foreground">Loading agents…</p>}
      {selected && <div className="pt-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label htmlFor={id + "-manage"} className="text-sm font-medium">Manage agent</label>
            <NativeSelect id={id + "-manage"} value={selected.id} onChange={event => setSelectedId(event.target.value)} className="w-full sm:w-52">
              {registry?.agents.map(agent => <NativeSelectOption key={agent.id} value={agent.id}>{agent.name}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          <Button type="button" variant="outline" onClick={() => setEditing(true)}>Edit agent</Button>
        </div>
        <AgentDataSettings key={selected.id} agent={selected} onUpdate={agentUpdated} />
        {editing && <AgentEditorDialog open agent={selected} onOpenChange={setEditing} onSaved={saved => {
          agentUpdated(saved);
          setEditing(false);
        }} />}
      </div>}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </SettingsGroup>
  );
}

export function SettingsPanel({ initialSection = "general" }: { initialSection?: SectionId }) {
  const fieldId = useId();
  const [section, setSection] = useState<SectionId>(initialSection);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const filtered = sections.filter(item => `${item.label} ${item.keywords}`.toLowerCase().includes(query.trim().toLowerCase()));
  const active = filtered.find(item => item.id === section) ?? filtered[0];

  function changeSection(next: SectionId) {
    setQuery("");
    setSection(next);
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col sm:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-border bg-muted/20 px-3 pt-5 pb-3 sm:w-56 sm:border-r sm:border-b-0 sm:pt-7 sm:pb-5">
        <h2 className="px-3 text-base font-semibold">Settings</h2>
        <div className="relative mt-4 mb-3">
          <Search aria-hidden="true" className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input aria-label="Search settings" placeholder="Search settings…" value={query}
            onChange={event => setQuery(event.target.value)} className="rounded-lg bg-background/40 pl-9 text-xs md:text-xs" />
        </div>
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto sm:min-h-0 sm:flex-1 sm:flex-col sm:overflow-y-auto">
          {filtered.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={active?.id === id ? "page" : undefined} onClick={() => changeSection(id)}
              className={`flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${active?.id === id ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"}`}>
              <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.7} />{label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <div className={`min-h-0 flex-1 overflow-y-auto px-5 pt-7 pb-8 sm:px-10 sm:pt-10 ${active?.id === "models" ? "scrollbar-none [&::-webkit-scrollbar]:hidden" : ""}`}>
          {active ? <>
            <h1 className="pr-8 text-2xl font-semibold tracking-tight sm:text-3xl">{active.label}</h1>
            <p className="mt-2 mb-7 text-sm leading-6 text-muted-foreground">{active.description}</p>
            <div className="space-y-7">
              {active.id === "general" && <>
                <SettingsGroup title="Appearance">
                  <SettingsRow id={`${fieldId}-theme`} title="Theme" description="Choose a theme or follow your device settings.">
                    <NativeSelect id={`${fieldId}-theme`} defaultValue="dark" className="w-full sm:w-52">
                      <NativeSelectOption value="dark">Dark</NativeSelectOption>
                      <NativeSelectOption value="light">Light</NativeSelectOption>
                      <NativeSelectOption value="system">System</NativeSelectOption>
                    </NativeSelect>
                  </SettingsRow>
                </SettingsGroup>
                <SettingsGroup title="Conversations">
                  <SettingsRow id={`${fieldId}-shortcut`} title="Send shortcut" description="Choose a keyboard shortcut to preview.">
                    <NativeSelect id={`${fieldId}-shortcut`} defaultValue="enter" className="w-full sm:w-52">
                      <NativeSelectOption value="enter">Enter</NativeSelectOption>
                      <NativeSelectOption value="mod-enter">Ctrl / ⌘ + Enter</NativeSelectOption>
                    </NativeSelect>
                  </SettingsRow>
                  <SettingsRow title="Default model" description="Preview the model selector.">
                    <Button type="button" variant="outline" onClick={() => changeSection("models")}>Manage models</Button>
                  </SettingsRow>
                </SettingsGroup>
              </>}
              {active.id === "profile" && <SettingsGroup title="Personal details">
                <SettingsRow id={`${fieldId}-name`} title="Display name" description="Preview the name field for your profile.">
                  <Input id={`${fieldId}-name`} placeholder="Your name" maxLength={80} className="w-full rounded-lg sm:w-52" />
                </SettingsRow>
              </SettingsGroup>}
              {active.id === "models" && <>
                <SettingsGroup title="Default model">
                  <SettingsRow title="Model & provider" description="Browse example models.">
                    <div className="w-full rounded-lg border border-border bg-background px-1 sm:w-52">
                      <ModelPicker catalog={previewModels} selection={selection} triggerLabel={selection ? undefined : "Server default"}
                        onSelect={setSelection} preview />
                    </div>
                  </SettingsRow>
                  {selection && <div className="flex justify-end pt-3">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelection(null)}>Use server default</Button>
                  </div>}
                </SettingsGroup>
                <SettingsGroup title="Connect an account"><AccountConnections /></SettingsGroup>
                <SettingsGroup title="Provider connections">
                  <div className="flex items-center justify-between gap-3 pb-4">
                    <p className="text-sm text-muted-foreground">Example providers.</p>
                    <Button type="button" variant="outline" size="sm" disabled><RefreshCw /> Refresh</Button>
                  </div>
                  {previewModels.providers.map(provider => (
                    <div key={provider.provider_id} className="flex items-center gap-4 py-3 last:pb-0">
                      <ProviderLogo id={provider.provider_id} />
                      <p className="min-w-0 flex-1 text-sm font-medium">{provider.name}</p>
                      <p className="text-xs text-muted-foreground">Preview</p>
                    </div>
                  ))}
                </SettingsGroup>
              </>}
              {active.id === "agents" && <DefaultAgentSettings />}
            </div>
          </> : <div className="flex h-full flex-col items-center justify-center text-center">
            <Search aria-hidden="true" className="size-6 text-muted-foreground" />
            <h1 className="mt-4 text-lg font-medium">No matching settings</h1>
            <p className="mt-2 text-sm text-muted-foreground">Try a different search.</p>
            <Button type="button" variant="ghost" className="mt-4" onClick={() => setQuery("")}>Clear search</Button>
          </div>}
        </div>
      </div>
    </div>
  );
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
        <DialogDescription className="sr-only">Preview workspace settings.</DialogDescription>
        <SettingsPanel />
      </DialogContent>
    </Dialog>
  );
}
