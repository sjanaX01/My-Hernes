"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import { ChevronDown, ImagePlus, SlidersHorizontal } from "lucide-react";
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
  type Agent, type AgentAvatarConfig, type AgentDraft, type AgentTool, type EffortLevel, type ModelSelection, type ProvidersResponse,
} from "@/lib/api";

const avatarSymbols = [
  ["", "Initials"], ["✦", "Spark"], ["◈", "Diamond"], ["☾", "Moon"],
  ["⚡", "Lightning"], ["🦊", "Fox"], ["🌿", "Leaf"], ["🤖", "Robot"],
  ["🧭", "Compass"], ["🎨", "Palette"], ["📚", "Books"],
];
const effortLevels: EffortLevel[] = ["low", "medium", "high"];
const avatarTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function defaultSelection(catalog: ProvidersResponse | null): ModelSelection | null {
  const providers = catalog?.providers.filter(provider => provider.configured && provider.models.length);
  const provider = providers?.find(item => item.provider_id === catalog?.default_provider_id) ?? providers?.[0];
  if (!provider) return null;
  const model = provider.models.find(item => item.id === catalog?.default_model) ?? provider.models[0];
  return { provider_id: provider.provider_id, model: model.id };
}

function AvatarEditor({ name, avatar, update, onReadingChange }: {
  name: string;
  avatar: AgentAvatarConfig;
  update: (changes: Partial<AgentAvatarConfig>) => void;
  onReadingChange: (reading: boolean) => void;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [imageError, setImageError] = useState("");
  const preview = { id: "new-agent-preview", name: name.trim() || "New agent", avatar };

  function upload(file: File) {
    setImageError("");
    if (!avatarTypes.includes(file.type) || !file.size || file.size > 512 * 1024) {
      setImageError("Choose a PNG, JPEG, WebP, or GIF up to 512 KiB.");
      return;
    }
    onReadingChange(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setImageError("The image could not be read.");
      onReadingChange(false);
    };
    reader.onload = () => {
      if (typeof reader.result === "string") update({ image: reader.result });
      onReadingChange(false);
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="flex min-w-0 flex-col items-center">
      <button type="button" aria-label="Upload avatar image" title="Upload avatar image"
        className="group relative flex size-24 shrink-0 items-center justify-center rounded-2xl focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => fileInput.current?.click()}>
        <AgentAvatar agent={preview} className="size-22 text-3xl" />
        <span className="absolute right-0.5 bottom-0.5 grid size-6 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-opacity group-focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          <ImagePlus className="size-3.5" />
        </span>
      </button>
      <input ref={fileInput} type="file" hidden accept={avatarTypes.join(",")} onChange={event => {
        const file = event.target.files?.[0];
        if (file) upload(file);
        event.target.value = "";
      }} />
      {avatar.image && <Button type="button" variant="ghost" size="sm"
        onClick={() => { update({ image: null }); setImageError(""); }}>Remove image</Button>}
      {imageError && <p role="alert" className="text-xs text-destructive">{imageError}</p>}
      <fieldset className="mt-4 grid w-full max-w-92 grid-cols-9 justify-items-center gap-y-1.5">
        <legend className="sr-only">Avatar color</legend>
        {avatarPalette.map(([name, color]) => (
          <label key={color} className="relative grid size-8 cursor-pointer place-items-center" title={name}>
            <input type="radio" className="peer sr-only" name={`${id}-color`} aria-label={name} value={color}
              checked={avatar.color.toLowerCase() === color} onChange={() => update({ color })} />
            <span className="size-[1.35rem] rounded-full ring-offset-[3px] ring-offset-background peer-checked:ring-1 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-foreground"
              style={{ backgroundColor: color, color }} />
          </label>
        ))}
      </fieldset>
      <fieldset className="mt-3 flex max-w-full flex-wrap justify-center gap-px">
        <legend className="sr-only">Avatar character</legend>
        {agentCharacters.map(character => {
          const symbol = characterSymbol(character);
          const selected = avatar.symbol === symbol;
          return (
            <label key={symbol} className="relative cursor-pointer" title={character.name}>
              <input type="radio" className="peer sr-only" name={`${id}-character`} aria-label={character.name} value={symbol}
                checked={selected} onChange={() => update({ symbol })} />
              <span className="grid size-9 place-items-center rounded-lg border border-transparent p-[3px] transition-colors hover:bg-muted peer-checked:border-sky-500 peer-checked:bg-muted/50 peer-focus-visible:outline-2 peer-focus-visible:outline-ring sm:size-10">
                <AgentCharacter character={character} color={selected ? avatar.color : character.color} />
              </span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}

function AgentEditorForm({ agent, nameInputRef, onSaved }: {
  agent?: Agent;
  nameInputRef: RefObject<HTMLInputElement | null>;
  onSaved: (agent: Agent) => void;
}) {
  const id = useId();
  const [name, setName] = useState(agent?.name ?? "New agent");
  const [avatar, setAvatar] = useState(() => agent?.avatar ?? defaultAgentAvatar(agent?.id ?? crypto.randomUUID()));
  const [selection, setSelection] = useState<ModelSelection | null>(agent ? { provider_id: agent.provider, model: agent.model } : null);
  const [catalog, setCatalog] = useState<ProvidersResponse | null>(null);
  const [toolCatalog, setToolCatalog] = useState<AgentTool[] | null>(null);
  const [customTools, setCustomTools] = useState<string[] | null>(agent?.tools ?? null);
  const [catalogError, setCatalogError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [readingAvatar, setReadingAvatar] = useState(false);
  const [allowSharedWorkspace, setAllowSharedWorkspace] = useState(agent?.allow_shared_workspace ?? false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetchProviders(controller.signal), fetchAgentTools(controller.signal)]).then(([providers, result]) => {
      if (controller.signal.aborted) return;
      setCatalog(providers);
      setToolCatalog(result.tools);
    }).catch(reason => {
      if (!controller.signal.aborted) setCatalogError(reason instanceof Error ? reason.message : "Could not load models and tools.");
    });
    return () => controller.abort();
  }, []);

  const selected = selection ?? defaultSelection(catalog);
  const tools = customTools ?? toolCatalog?.filter(tool => tool.default_enabled).map(tool => tool.name) ?? [];
  const canSave = name.trim() && selected && toolCatalog && !saving && !readingAvatar;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !selected) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const draft: AgentDraft = {
      name: name.trim(), title: value("title"), description: value("description"),
      identity: value("identity"), behavior: value("behavior"), system_prompt: value("system_prompt"),
      provider: selected.provider_id, model: selected.model, tools, avatar,
      allow_shared_workspace: allowSharedWorkspace,
      reasoning_effort: effortLevels.find(effort => effort === value("reasoning_effort")) ?? "low",
    };
    setSaving(true);
    setError("");
    try {
      const saved = agent ? await updateAgent(agent.id, draft) : await createAgent(draft);
      onSaved(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the agent.");
      setSaving(false);
    }
  }

  return (
    <form className="mx-auto my-auto w-full max-w-[32.75rem] shrink-0 space-y-4" onSubmit={save}>
      <AvatarEditor name={name} avatar={avatar} onReadingChange={setReadingAvatar}
        update={changes => setAvatar(current => ({ ...current, ...changes }))} />
      <div className="space-y-2 pt-2">
        <Label htmlFor={`${id}-name`}>Name <span aria-hidden="true" className="text-destructive">*</span></Label>
        <Input ref={nameInputRef} id={`${id}-name`} value={name} required maxLength={80}
          placeholder="Agent name" className="h-11 rounded-lg bg-muted/40 px-3.5 shadow-none md:text-base"
          onChange={event => setName(event.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>What should this agent help with?</Label>
        <Textarea id={`${id}-description`} name="description" defaultValue={agent?.description} maxLength={1000} rows={2}
          className="min-h-20 resize-y rounded-lg bg-muted/40 px-3.5 py-2.5 shadow-none md:text-base"
          placeholder="Plan trips, compare options, or help with everyday work." />
      </div>
      <div className="flex min-h-12 min-w-0 items-center justify-between gap-3 rounded-lg border border-input bg-muted/40 px-3.5 [&>button]:rounded-md [&>button]:text-sm [&>button]:font-medium [&>button]:text-foreground">
        <span className="text-sm">Model</span>
        <ModelPicker catalog={catalog} selection={selected} disabled={saving}
          loading={!catalog && !catalogError} error={catalogError}
          onSelect={(provider, model) => setSelection({ provider_id: provider.provider_id, model: model.id })} />
      </div>
      <details className="group/advanced">
        <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          Advanced options
          <ChevronDown aria-hidden="true" className="size-3.5 transition-transform group-open/advanced:rotate-180 motion-reduce:transition-none" />
        </summary>
        <div className="mt-3 space-y-4 rounded-xl border border-border bg-muted/20 p-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-title`}>Role or title</Label>
            <Input id={`${id}-title`} name="title" defaultValue={agent?.title} maxLength={120} placeholder="Research assistant" />
          </div>
          {([
            ["identity", "Identity", 4000], ["behavior", "Behavior and tone", 4000],
            ["system_prompt", "Instructions and rules", 16000],
          ] as const).map(([key, label, limit]) => (
            <div className="space-y-1.5" key={key}>
              <Label htmlFor={`${id}-${key}`}>{label}</Label>
              <Textarea id={`${id}-${key}`} name={key} defaultValue={agent?.[key]} maxLength={limit} rows={2} />
            </div>
          ))}
          <fieldset className="space-y-3 border-t border-border pt-3">
            <legend className="sr-only">Model settings</legend>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-effort`}>Reasoning effort</Label>
              <NativeSelect id={`${id}-effort`} name="reasoning_effort" className="w-full" defaultValue={agent?.reasoning_effort ?? "low"}>
                {effortLevels.map(effort => <NativeSelectOption key={effort} value={effort}>{effort[0].toUpperCase() + effort.slice(1)}</NativeSelectOption>)}
              </NativeSelect>
            </div>
          </fieldset>
          <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-custom-color`}>Custom avatar color</Label>
              <input id={`${id}-custom-color`} type="color" value={avatar.color}
                onChange={event => setAvatar(current => ({ ...current, color: event.target.value }))}
                className="h-9 w-full cursor-pointer rounded-md border border-input bg-background px-1 outline-ring" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-symbol`}>Avatar style</Label>
              <NativeSelect id={`${id}-symbol`} className="w-full" value={avatar.symbol}
                onChange={event => setAvatar(current => ({ ...current, symbol: event.target.value }))}>
                <optgroup label="Characters">{agentCharacters.map(character =>
                  <NativeSelectOption key={character.id} value={characterSymbol(character)}>{character.name}</NativeSelectOption>)}</optgroup>
                <optgroup label="Symbols">{avatarSymbols.map(([symbol, label]) =>
                  <NativeSelectOption key={symbol} value={symbol}>{label}</NativeSelectOption>)}</optgroup>
              </NativeSelect>
            </div>
          </div>
          <div className="flex items-start gap-2 border-t border-border pt-3">
            <Checkbox id={`${id}-share-workspace`} checked={allowSharedWorkspace}
              onCheckedChange={checked => setAllowSharedWorkspace(checked === true)} />
            <div className="space-y-1">
              <Label htmlFor={`${id}-share-workspace`}>Allow the shared workspace</Label>
              <p className="text-xs text-muted-foreground">Enabled file tools can also use @shared/.</p>
            </div>
          </div>
          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer font-medium focus-visible:outline-ring">Tools <span className="ml-1 text-xs font-normal text-muted-foreground">{tools.length} selected</span></summary>
            {toolCatalog && <Button type="button" size="sm" variant="ghost" className="my-2"
              onClick={() => setCustomTools([...new Set([...tools, ...toolCatalog.map(tool => tool.name)])])}>
              Select all available tools
            </Button>}
            <ul className="max-h-72 divide-y divide-border overflow-y-auto">
              {toolCatalog?.map(tool => (
                <li key={tool.name} className="flex items-start gap-2 py-2.5">
                  <Checkbox id={`${id}-tool-${tool.name}`} className="mt-0.5" checked={tools.includes(tool.name)}
                    onCheckedChange={checked => setCustomTools(checked
                      ? [...tools, tool.name] : tools.filter(name => name !== tool.name))} />
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor={`${id}-tool-${tool.name}`} className="break-all">{tool.name}</Label>
                    <p className="text-xs text-muted-foreground">{tool.description}</p>
                    {tool.requires_approval && <p className="text-xs text-muted-foreground">Requires approval in chat</p>}
                  </div>
                </li>
              ))}
            </ul>
          </details>
        </div>
      </details>
      {catalogError && <p role="alert" className="text-xs text-destructive">{catalogError}</p>}
      {catalog && !selected && <p role="status" className="text-xs text-muted-foreground">Configure a model provider to create an agent.</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-center">
        <Button type="submit" size="lg" className="min-w-36 rounded-lg px-6 text-base" disabled={!canSave}>
          {saving ? "Saving…" : agent ? "Save changes" : "Create agent"}
        </Button>
      </div>
    </form>
  );
}

export function AgentEditorDialog({ open, agent, onOpenChange, onSaved }: {
  open: boolean;
  agent?: Agent;
  onOpenChange: (open: boolean) => void;
  onSaved: (agent: Agent) => void;
}) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={isOpen => {
      const panel = panelRef.current;
      if (isOpen && panel && !panel.contains(document.activeElement)) {
        const target = window.matchMedia("(pointer: coarse)").matches ? panel : nameInputRef.current;
        target?.focus({ preventScroll: true });
      }
    }}>
      <DialogContent ref={panelRef} initialFocus={interaction => interaction === "touch" ? panelRef.current : nameInputRef.current}
        className="flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 shadow-2xl sm:max-h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)] sm:max-w-2xl">
        <header className="shrink-0 border-b border-border px-5 py-4 pr-14 sm:pl-8">
          <DialogTitle className="text-base font-semibold">{agent ? "Edit agent" : "Create agent"}</DialogTitle>
          <DialogDescription className="sr-only">Set the agent’s profile, model, and available tools.</DialogDescription>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain scrollbar-none px-4 py-5 sm:px-8 sm:py-6 [&::-webkit-scrollbar]:hidden">
          {open && <AgentEditorForm agent={agent} nameInputRef={nameInputRef} onSaved={onSaved} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
