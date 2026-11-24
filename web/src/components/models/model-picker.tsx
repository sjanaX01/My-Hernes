"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, LoaderCircle, RefreshCw, Search, Star } from "lucide-react";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { ProviderLogo } from "@/components/models/provider-logo";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ModelSelection, ProvidersResponse } from "@/lib/api";

const FAVORITES_STORAGE = "myhernes.starred-models";
const FAVORITES_EVENT = "myhernes:starred-models";
const emptyFavorites = () => "[]";
const subscribeNoFavorites = () => () => {};

function favoritesSnapshot() {
  try { return localStorage.getItem(FAVORITES_STORAGE) || "[]"; }
  catch { return "[]"; }
}

function parseFavorites(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

function modelKey(selection: ModelSelection) {
  return JSON.stringify([selection.provider_id, selection.model]);
}

function subscribeFavorites(callback: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === FAVORITES_STORAGE || event.key === null) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(FAVORITES_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(FAVORITES_EVENT, callback);
  };
}

export default function ModelPicker({ catalog, selection, disabled = false, loading = false, error = "", onSelect, onRefresh, triggerLabel, preview = false }: {
  catalog: ProvidersResponse | null;
  selection: ModelSelection | null;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
  onSelect: (selection: ModelSelection) => void | boolean | Promise<void | boolean>;
  onRefresh?: () => void;
  triggerLabel?: string;
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [browsingProvider, setBrowsingProvider] = useState<string | null>(null);
  const [starredView, setStarredView] = useState(false);
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [actionError, setActionError] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const choosingRef = useRef(false);
  const rawFavorites = useSyncExternalStore(
    preview ? subscribeNoFavorites : subscribeFavorites,
    preview ? emptyFavorites : favoritesSnapshot,
    emptyFavorites,
  );
  const favorites = useMemo(() => new Set(parseFavorites(rawFavorites)), [rawFavorites]);
  const providers = catalog?.providers.filter(item => item.configured) ?? [];
  const selectedProvider = catalog?.providers.find(item => item.provider_id === selection?.provider_id);
  const selectedModel = selectedProvider?.models.find(item => item.id === selection?.model);
  const provider = providers.find(item => item.provider_id === browsingProvider)
    ?? providers.find(item => item.provider_id === selection?.provider_id)
    ?? providers[0];
  const availableModels = (starredView ? providers : provider ? [provider] : []).flatMap(group => group.models.map(model => ({ ...model, provider: group })));
  const models = availableModels.filter(model => (!starredView || favorites.has(modelKey({ provider_id: model.provider.provider_id, model: model.id })))
    && `${model.name} ${model.id} ${model.provider.name}`.toLowerCase().includes(query.trim().toLowerCase()));

  function toggleFavorite(next: ModelSelection) {
    const updated = new Set(parseFavorites(favoritesSnapshot()));
    const key = modelKey(next);
    if (updated.has(key)) updated.delete(key);
    else updated.add(key);
    try {
      localStorage.setItem(FAVORITES_STORAGE, JSON.stringify([...updated]));
      window.dispatchEvent(new Event(FAVORITES_EVENT));
      setActionError("");
    } catch { setActionError("Starred models could not be saved in this browser."); }
  }

  async function choose(next: ModelSelection) {
    if (disabled || loading || choosingRef.current) return;
    choosingRef.current = true;
    setChoosing(true); setActionError("");
    try {
      if (await onSelect(next) === false) setActionError("Could not change the model. Please try again.");
      else setOpen(false);
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "Could not change the model."); }
    finally { choosingRef.current = false; setChoosing(false); }
  }

  return (
    <Popover open={open} onOpenChange={next => {
      setOpen(next);
      if (next) { setBrowsingProvider(selection?.provider_id ?? null); setStarredView(false); setQuery(""); setActionError(""); }
    }}>
      <PopoverTrigger type="button" aria-label="Choose model" disabled={disabled || choosing}
        className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
        {choosing ? <LoaderCircle className="size-3.5 shrink-0 animate-spin" /> : selectedProvider ? <ProviderLogo id={selectedProvider.provider_id} /> : <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />}
        <span className="min-w-0 truncate">{triggerLabel ?? selectedModel?.name ?? selection?.model ?? (loading ? "Loading models…" : "Choose model")}</span>
        <ChevronDown className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={10} initialFocus={interaction => interaction === "touch" ? false : searchRef.current}
        aria-label="Model picker" className="grid h-[min(25rem,calc(100dvh-8rem))] w-105 max-w-[calc(100vw-1.5rem)] grid-cols-[3.25rem_minmax(0,1fr)] gap-0 overflow-hidden rounded-xl border border-border bg-popover p-0 shadow-xl ring-0">
        <nav aria-label="Configured providers" className="flex min-h-0 flex-col items-center gap-1.5 overflow-y-auto scrollbar-none  [&::-webkit-scrollbar]:hidden border-r border-border/60 bg-muted/30 px-1.5 py-2">
          <Tooltip>
            <TooltipTrigger
              type="button"
              aria-label="Starred models"
              aria-pressed={starredView}
              onClick={() => { setStarredView(true); setQuery(""); }}
              className={`flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors ${starredView ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent"}`}>
              <Star className={`size-4 ${starredView ? "fill-current" : ""}`} />
            </TooltipTrigger>
            <TooltipContent side="left">Starred models</TooltipContent>
          </Tooltip>
          <div className="my-1 h-px w-5 shrink-0 bg-border" />
          {providers.map(item => (
            <Tooltip key={item.provider_id}>
              <TooltipTrigger type="button" aria-label={item.name} aria-pressed={!starredView && provider?.provider_id === item.provider_id}
                onClick={() => { setBrowsingProvider(item.provider_id); setStarredView(false); setQuery(""); }}
                className={`flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors ${!starredView && provider?.provider_id === item.provider_id ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}><ProviderLogo id={item.provider_id} /></TooltipTrigger>
              <TooltipContent side="left">{item.name}</TooltipContent>
            </Tooltip>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-2 px-3.5">
            <PopoverTitle className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{starredView ? "Starred models" : provider?.name ?? "Models"}</PopoverTitle>
            <span className="text-[11px] text-muted-foreground">{models.length}</span>
            <button type="button" aria-label="Refresh models" disabled={!onRefresh || loading || disabled || choosing} onClick={onRefresh} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent disabled:opacity-40"><RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /></button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-none px-2 pb-2 [&::-webkit-scrollbar]:hidden">
            {loading && <p role="status" className="px-2 py-5 text-xs text-muted-foreground">Loading models…</p>}
            {error && <p role="alert" className="px-2 py-3 text-xs leading-5 text-destructive">{error}</p>}
            {!starredView && provider?.error && <p role="alert" className="px-2 py-3 text-xs leading-5 text-destructive">{provider.error}</p>}
            {!loading && !error && providers.length === 0 && <p className="px-2 py-5 text-xs leading-5 text-muted-foreground">Configure a provider to see its models.</p>}
            {!loading && !error && providers.length > 0 && models.length === 0 && <p className="px-2 py-5 text-xs leading-5 text-muted-foreground">{query ? "No models match your search." : starredView ? "Star models to keep your favorites here." : "No models are available for this provider."}</p>}
            {!loading && <ul aria-label="Available models" className="space-y-0.5">
              {models.map(model => {
                const next = { provider_id: model.provider.provider_id, model: model.id };
                const key = modelKey(next);
                const starred = favorites.has(key);
                const selected = selection?.provider_id === next.provider_id && selection?.model === next.model;
                return <li
                  key={key}
                  className={`group flex items-center rounded-lg pr-1 transition-colors hover:bg-accent/60 ${selected ? "bg-accent/60" : ""}`}
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    disabled={disabled || choosing}
                    onClick={() => void choose(next)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left disabled:opacity-50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium" title={model.name}>{model.name}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground" title={model.id}>
                        {starredView ? `${model.provider.name} · ` : ""}
                        {model.id}
                      </span>
                    </span>
                    {selected && <Check aria-hidden="true" className="size-3 shrink-0 text-emerald-500" />}
                    {Boolean(model.context_window) && <span className="shrink-0 text-[10px] text-muted-foreground" title={`${model.context_window?.toLocaleString()} token context`}>{new Intl.NumberFormat("en", { notation: "compact" }).format(model.context_window!)}</span>}
                  </button>
                  <button
                    type="button"
                    aria-label={`${starred ? "Unstar" : "Star"} ${model.name}`}
                    aria-pressed={starred} disabled={preview} onClick={preview ? undefined : () => toggleFavorite(next)}
                    className={`shrink-0 rounded-md p-1.5 transition-opacity hover:bg-muted focus-visible:opacity-100 ${starred ? "text-amber-400" : "text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"}`}>
                    <Star className={`size-3.5 ${starred ? "fill-current" : ""}`} />
                  </button>
                </li>;
              })}
            </ul>}
          </div>
          <footer className="shrink-0 border-t border-border/60 p-2.5">
            {actionError && <p role="alert" className="mb-2 px-1 text-xs text-destructive">{actionError}</p>}
            <div className="relative"><Search aria-hidden="true" className="absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" /><input ref={searchRef} aria-label="Search models" placeholder="Search a model…" value={query} onChange={event => setQuery(event.target.value)} className="h-9 w-full rounded-lg bg-muted/50 pr-3 pl-8 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>
          </footer>
        </div>
      </PopoverContent>
    </Popover>
  );
}
