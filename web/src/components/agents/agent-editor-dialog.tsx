"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import { ChevronDown, ImagePlus, LoaderCircle, SlidersHorizontal } from "lucide-react";
import { AgentAvatar, defaultAgentAvatar } from "@/components/agents/agent-avatar";
import { AgentCharacter, agentCharacters, avatarPalette, characterSymbol } from "./agent-character";
import ModelPicker from "@/components/models/model-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  createAgent, fetchAgentTools, fetchProviders, updateAgent,
  type Agent, type AgentAvatarConfig, type AgentDraft, type AgentTool,
  type EffortLevel, type ProvidersResponse,
} from "@/lib/api";

const avatarSymbols = [
  ["", "Initials"], ["✦", "Spark"], ["◈", "Diamond"], ["☾", "Moon"],
  ["⚡", "Lightning"], ["🦊", "Fox"], ["🌿", "Leaf"], ["🤖", "Robot"],
  ["🧭", "Compass"], ["🎨", "Palette"], ["📚", "Books"],
];
const imageTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const maxAvatarBytes = 512 * 1024;
const effortLevels: EffortLevel[] = ["low", "medium", "high"];

type EditorDraft = Omit<AgentDraft, "avatar" | "model"> & { avatar: AgentAvatarConfig; model: string | null };
type AgentEditorProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent?: Agent | null;
  onSaved: (agent: Agent) => void;
};

function initialDraft(agent: Agent | null | undefined, seed: string): EditorDraft {
  const configuredEffort = effortLevels.find(effort => effort === agent?.reasoning_effort);
  return {
    name: agent?.name ?? "New agent", title: agent?.title ?? "", description: agent?.description ?? "",
    identity: agent?.identity ?? "", behavior: agent?.behavior ?? "", system_prompt: agent?.system_prompt ?? "",
    avatar: agent?.avatar ?? defaultAgentAvatar(seed), tools: agent?.tools ?? [],
    provider: agent?.provider ?? "", model: agent?.model ?? null,
    reasoning_effort: configuredEffort ?? "low",
  };
}

function readAvatar(file: File): Promise<string> {
  if (!imageTypes.includes(file.type) || file.size > maxAvatarBytes) {
    return Promise.reject(new Error("Choose a PNG, JPG, WebP, or GIF image up to 512 KB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The image could not be read."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("The image could not be read."));
        return;
      }
      const data = reader.result;
      const preview = new Image();
      preview.src = data;
      void preview.decode().then(() => resolve(data), () => reject(new Error("The image could not be opened.")));
    };
    reader.readAsDataURL(file);
  });
}

function AvatarEditor({ draft, seed, update, reading, onReadingChange }: {
  draft: EditorDraft;
  seed: string;
  update: (changes: Partial<AgentAvatarConfig>) => void;
  reading: boolean;
  onReadingChange: (reading: boolean) => void;
}) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const preview = { id: seed, name: draft.name.trim() || "New agent", avatar: draft.avatar };

  async function upload(file?: File) {
    if (!file) return;
    setError("");
    onReadingChange(true);
    try {
      update({ image: await readAvatar(file) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The image could not be opened.");
    } finally {
      onReadingChange(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col items-center">
      <button type="button" aria-label="Upload avatar image" title="Upload avatar image"
        className="group relative flex size-24 shrink-0 items-center justify-center rounded-2xl focus-visible:outline-2 focus-visible:outline-ring"
        disabled={reading} onClick={() => fileRef.current?.click()}>
        <AgentAvatar agent={preview} className="size-[5.5rem] text-3xl" />
        <span className="absolute right-0.5 bottom-0.5 grid size-6 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-opacity group-focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          <ImagePlus className="size-3.5" />
        </span>
      </button>
      <input ref={fileRef} type="file" className="hidden" accept={imageTypes.join(",")}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void upload(file);
        }} />
      {reading && <p role="status" className="mt-2 text-xs text-muted-foreground">Reading image…</p>}
      {error && <p role="alert" className="mt-2 text-center text-xs text-destructive">{error}</p>}
      {draft.avatar.image && <Button variant="ghost" size="sm" type="button" disabled={reading} onClick={() => update({ image: null })}>Remove image</Button>}
      <fieldset disabled={reading || !!draft.avatar.image} className="mt-4 grid w-full max-w-[23rem] grid-cols-9 justify-items-center gap-y-1.5 disabled:opacity-40">
        <legend className="sr-only">Avatar color</legend>
        {avatarPalette.map(([name, color]) => (
          <label key={color} className="relative grid size-8 cursor-pointer place-items-center" title={name}>
            <input type="radio" className="peer sr-only" name={`${id}-color`} aria-label={name} value={color}
              checked={draft.avatar.color.toLowerCase() === color} onChange={() => update({ color })} />
            <span className="size-[1.35rem] rounded-full ring-offset-[3px] ring-offset-background peer-checked:ring-1 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-foreground"
              style={{ backgroundColor: color, color }} />
          </label>
        ))}
      </fieldset>
      <fieldset disabled={reading} className="mt-3 flex max-w-full flex-wrap justify-center gap-px">
        <legend className="sr-only">Avatar character</legend>
        {agentCharacters.map(character => {
          const symbol = characterSymbol(character);
          const selected = !draft.avatar.image && draft.avatar.symbol === symbol;
          return (
            <label key={symbol} className="relative cursor-pointer" title={character.name}>
              <input type="radio" className="peer sr-only" name={`${id}-character`} aria-label={character.name} value={symbol}
                checked={selected} onChange={() => update({ symbol, image: null })} />
              <span className="grid size-9 place-items-center rounded-lg border border-transparent p-[3px] transition-colors hover:bg-muted peer-checked:border-sky-500 peer-checked:bg-muted/50 peer-focus-visible:outline-2 peer-focus-visible:outline-ring sm:size-10">
                <AgentCharacter character={character} color={selected ? draft.avatar.color : character.color} />
              </span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}

function AgentEditorForm({ agent, onSaved, close, pendingRef, nameInputRef }: {
  agent?: Agent | null;
  onSaved: (agent: Agent) => void;
  close: () => void;
  pendingRef: RefObject<boolean>;
  nameInputRef: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const [seed] = useState(() => agent?.id ?? crypto.randomUUID());
  const [draft, setDraft] = useState(() => initialDraft(agent, seed));
  const [catalog, setCatalog] = useState<ProvidersResponse | null>(null);
  const [tools, setTools] = useState<AgentTool[] | null>(null);
  const [providerError, setProviderError] = useState("");
  const [toolsError, setToolsError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [readingAvatar, setReadingAvatar] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchProviders(controller.signal, revision > 0).then(setCatalog).catch(() => {
      if (!controller.signal.aborted) setProviderError("Could not load model providers.");
    });
    fetchAgentTools(controller.signal).then(data => setTools(data.tools.filter(tool => tool.name !== "terminal"))).catch(() => {
      if (!controller.signal.aborted) setToolsError("Could not load optional tools.");
    });
    return () => controller.abort();
  }, [revision]);

  const configured = catalog?.providers.filter(provider => provider.configured) ?? [];
  const providerId = draft.provider || (configured.find(provider => provider.provider_id === catalog?.default_provider_id) ?? configured[0])?.provider_id || "";
  const provider = configured.find(option => option.provider_id === providerId);
  const models = provider?.models ?? [];
  const defaultModel = providerId === catalog?.default_provider_id && models.some(model => model.id === catalog?.default_model)
    ? catalog?.default_model : models[0]?.id;
  const modelId = draft.model ?? defaultModel ?? "";
  const providerChanged = providerId !== agent?.provider || modelId.trim() !== agent?.model;
  const canSave = !readingAvatar && draft.name.trim() && modelId.trim() && (provider || (agent && !providerChanged));

  function retryCatalog() {
    setToolsError("");
    setProviderError("");
    setRevision(value => value + 1);
  }

  function setField<K extends keyof EditorDraft>(field: K, value: EditorDraft[K]) {
    setDraft(current => ({ ...current, [field]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || pendingRef.current) return;

    setError("");
    pendingRef.current = true;
    setSaving(true);
    let saved: Agent;
    try {
      const data: AgentDraft = { ...draft, name: draft.name.trim(), title: draft.title.trim(), provider: providerId, model: modelId.trim() };
      if (agent) {
        const { provider, model, ...profile } = data;
        saved = await updateAgent(agent.id, providerChanged ? { ...profile, provider, model } : profile);
      } else {
        saved = await createAgent(data);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The bot could not be saved.");
      return;
    } finally {
      pendingRef.current = false;
      setSaving(false);
    }
    onSaved(saved);
    close();
  }

  return (
    <form onSubmit={save} className="mx-auto my-auto w-full max-w-[32.75rem] shrink-0" aria-busy={saving}>
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <AvatarEditor draft={draft} seed={seed} reading={readingAvatar} onReadingChange={setReadingAvatar}
          update={changes => setDraft(current => ({ ...current, avatar: { ...current.avatar, ...changes } }))} />
        <div className="space-y-2 pt-2">
          <Label htmlFor={`${id}-name`}>Name <span aria-hidden="true" className="text-destructive">*</span></Label>
          <Input ref={nameInputRef} id={`${id}-name`} value={draft.name} required maxLength={80}
            placeholder="Agent name" className="h-11 rounded-lg bg-muted/40 px-3.5 shadow-none md:text-base"
            onChange={event => setField("name", event.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-description`}>What should this agent help with?</Label>
          <Textarea id={`${id}-description`} value={draft.description} maxLength={1000} rows={2}
            className="min-h-20 resize-y rounded-lg bg-muted/40 px-3.5 py-2.5 shadow-none md:text-base"
            placeholder="Plan trips, compare options, or help with everyday work."
            onChange={event => setField("description", event.target.value)} />
        </div>
        <div className="flex min-h-12 min-w-0 items-center justify-between gap-3 rounded-lg border border-input bg-muted/40 px-3.5 [&>button]:rounded-md [&>button]:text-sm [&>button]:font-medium [&>button]:text-foreground">
          <span className="text-sm">Model</span>
          <ModelPicker catalog={catalog} selection={providerId ? { provider_id: providerId, model: modelId } : null}
            disabled={saving} loading={!catalog && !providerError} error={providerError} onRefresh={retryCatalog}
            onSelect={selection => setDraft(current => ({ ...current, provider: selection.provider_id, model: selection.model }))} />
        </div>
        {providerError && <p role="alert" className="text-sm text-destructive">{providerError} <button type="button" className="underline" onClick={retryCatalog}>Retry</button></p>}
        {catalog && !configured.length && <p role="status" className="text-sm text-muted-foreground">Connect a provider in Settings to create an agent.</p>}
        {provider && !modelId && !models.length && <p role="status" className="text-sm text-muted-foreground">Enter this provider’s model ID under Advanced options.</p>}
        <details className="group/advanced">
          <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal aria-hidden="true" className="size-3.5" />
            Advanced options
            <ChevronDown aria-hidden="true" className="size-3.5 transition-transform group-open/advanced:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="mt-3 space-y-4 rounded-xl border border-border bg-muted/20 p-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-title`}>Role or title</Label>
              <Input id={`${id}-title`} value={draft.title} maxLength={120} placeholder="Research assistant"
                onChange={event => setField("title", event.target.value)} />
            </div>
            {([
              ["identity", "Identity", 4000], ["behavior", "Behavior and tone", 4000],
              ["system_prompt", "Instructions and rules", 16000],
            ] as const).map(([key, label, limit]) => (
              <div className="space-y-1.5" key={key}>
                <Label htmlFor={`${id}-${key}`}>{label}</Label>
                <Textarea id={`${id}-${key}`} value={draft[key] ?? ""} maxLength={limit} rows={2}
                  onChange={event => setField(key, event.target.value)} />
              </div>
            ))}
            <fieldset className="space-y-3 border-t border-border pt-3">
              <legend className="sr-only">Model settings</legend>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-effort`}>Reasoning effort</Label>
                <NativeSelect id={`${id}-effort`} className="w-full" value={draft.reasoning_effort}
                  onChange={event => setField("reasoning_effort", event.target.value as EffortLevel)}>
                  {effortLevels.map(effort => <NativeSelectOption key={effort} value={effort}>{effort[0].toUpperCase() + effort.slice(1)}</NativeSelectOption>)}
                </NativeSelect>
              </div>
              {configured.some(item => !item.models.length) && <>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-provider`}>Provider</Label>
                  <NativeSelect id={`${id}-provider`} className="w-full" value={providerId}
                    onChange={event => setDraft(current => ({ ...current, provider: event.target.value, model: null }))}>
                    {!provider && <NativeSelectOption value={providerId}>{providerId}</NativeSelectOption>}
                    {configured.map(item => <NativeSelectOption key={item.provider_id} value={item.provider_id}>{item.name}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
                {provider && !models.length && <div className="space-y-1.5">
                  <Label htmlFor={`${id}-model`}>Model ID</Label>
                  <Input id={`${id}-model`} value={modelId} onChange={event => setField("model", event.target.value)} />
                </div>}
              </>}
            </fieldset>
            <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-custom-color`}>Custom avatar color</Label>
                <input id={`${id}-custom-color`} type="color" value={draft.avatar.color} disabled={readingAvatar || !!draft.avatar.image}
                  onChange={event => setDraft(current => ({ ...current, avatar: { ...current.avatar, color: event.target.value } }))}
                  className="h-9 w-full cursor-pointer rounded-md border border-input bg-background px-1 outline-ring" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-symbol`}>Avatar style</Label>
                <NativeSelect id={`${id}-symbol`} className="w-full" value={draft.avatar.symbol}
                  disabled={readingAvatar || !!draft.avatar.image}
                  onChange={event => setDraft(current => ({ ...current, avatar: { ...current.avatar, symbol: event.target.value } }))}>
                  <optgroup label="Characters">{agentCharacters.map(character =>
                    <NativeSelectOption key={character.id} value={characterSymbol(character)}>{character.name}</NativeSelectOption>)}</optgroup>
                  <optgroup label="Symbols">{avatarSymbols.map(([symbol, label]) =>
                    <NativeSelectOption key={symbol} value={symbol}>{label}</NativeSelectOption>)}</optgroup>
                  {!avatarSymbols.some(([symbol]) => symbol === draft.avatar.symbol) && !agentCharacters.some(character => characterSymbol(character) === draft.avatar.symbol)
                    && <NativeSelectOption value={draft.avatar.symbol}>{draft.avatar.symbol}</NativeSelectOption>}
                </NativeSelect>
              </div>
            </div>
            <details className="border-t border-border pt-3">
              <summary className="cursor-pointer font-medium focus-visible:outline-ring">Tools <span className="ml-1 text-xs font-normal text-muted-foreground">{draft.tools.length} enabled</span></summary>
              {tools?.length === 0 && !draft.tools.length && <p className="pt-2 text-xs text-muted-foreground">No tools available.</p>}
              {!tools && !toolsError && <p role="status" className="pt-2 text-xs text-muted-foreground">Loading tools…</p>}
              {toolsError && <p role="alert" className="pt-2 text-xs text-destructive">{toolsError} <button type="button" onClick={retryCatalog} className="underline">Retry</button></p>}
              <ul className="divide-y divide-border">
                {draft.tools.includes("terminal") && <li className="flex items-start gap-2 py-2.5">
                  <Checkbox id={`${id}-tool-terminal`} className="mt-0.5" checked
                    onCheckedChange={() => setDraft(current => ({ ...current, tools: current.tools.filter(name => name !== "terminal") }))} />
                  <div className="space-y-1">
                    <Label htmlFor={`${id}-tool-terminal`}>Terminal</Label>
                    <p className="text-xs text-muted-foreground">Command-line only. Clear to remove it from this agent.</p>
                  </div>
                </li>}
                {tools?.map(tool => (
                  <li key={tool.name} className="flex items-start gap-2 py-2.5">
                    <Checkbox id={`${id}-tool-${tool.name}`} className="mt-0.5" checked={draft.tools.includes(tool.name)}
                      onCheckedChange={checked => setDraft(current => ({ ...current,
                        tools: checked ? [...current.tools, tool.name] : current.tools.filter(name => name !== tool.name),
                      }))} />
                    <div className="min-w-0 space-y-1">
                      <Label htmlFor={`${id}-tool-${tool.name}`} className="break-all">{tool.name}</Label>
                      <p className="text-xs text-muted-foreground">{tool.description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </details>
        {error && <p role="alert" className="text-center text-sm text-destructive">{error}</p>}
        <div className="flex justify-center">
          <Button type="submit" size="lg" className="min-w-36 rounded-lg px-6 text-base" disabled={!canSave || saving}>
            {saving && <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
            {saving ? "Saving…" : agent ? "Save changes" : "Create agent"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function AgentEditorDialog({ open, onOpenChange, agent, onSaved }: AgentEditorProps) {
  const pendingRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  function setOpen(next: boolean) {
    if (!pendingRef.current) onOpenChange(next);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={isOpen => {
      const panel = panelRef.current;
      if (isOpen && panel && !panel.contains(document.activeElement)) {
        const target = window.matchMedia("(pointer: coarse)").matches ? panel : nameInputRef.current;
        target?.focus({ preventScroll: true });
      }
    }}>
      <DialogContent ref={panelRef} initialFocus={interaction => interaction === "touch" ? panelRef.current : nameInputRef.current}
        className={agent
          ? "flex h-dvh max-w-none flex-col gap-0 rounded-none bg-background p-0 ring-0 sm:max-w-none data-open:zoom-in-100 data-closed:zoom-out-100"
          : "flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 shadow-2xl sm:max-h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)] sm:max-w-2xl"}>
        <DialogTitle className={agent ? "sr-only" : "shrink-0 border-b border-border px-5 py-4 pr-14 text-base font-semibold sm:pl-8"}>
          {agent ? "Edit agent" : "Create agent"}
        </DialogTitle>
        <DialogDescription className="sr-only">Choose an avatar, name, purpose and model for your agent.</DialogDescription>
        <div className={`flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 sm:px-8 ${agent ? "py-12 sm:py-14" : "scrollbar-none py-5 sm:py-6 [&::-webkit-scrollbar]:hidden"}`}>
          {open && <AgentEditorForm key={agent?.id ?? "new"} agent={agent} nameInputRef={nameInputRef} pendingRef={pendingRef} onSaved={onSaved} close={() => setOpen(false)} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
