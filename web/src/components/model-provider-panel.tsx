"use client";

import { useState } from "react";
import { Check, ChevronDown, RefreshCw, Search, X } from "lucide-react";
import type { ModelSelection, ProvidersResponse } from "@/lib/api";

export default function ModelPanel({
  catalog, selection, disabled, loading, error, onSelect, onRefresh, onClose,
}: {
  catalog: ProvidersResponse | null; selection: ModelSelection | null; disabled: boolean;
  loading: boolean; error: string; onSelect: (selection: ModelSelection) => void;
  onRefresh: () => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const provider = catalog?.providers.find(item => item.provider_id === selection?.provider_id);
  const models = provider?.models.filter(model => (model.name + " " + model.id).toLowerCase().includes(query.toLowerCase())) ?? [];
  const currentModel = provider?.models.find(model => model.id === selection?.model);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-border/60 px-4">
        <h2 className="text-sm font-medium">Model & provider</h2>
        <div className="flex gap-2">
          <button onClick={onRefresh} disabled={loading || disabled} aria-label="Refresh models" className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40">
            <RefreshCw className={"size-3.5 " + (loading ? "animate-spin" : "")} />
          </button>
          <button onClick={onClose} aria-label="Close model panel" className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground xl:hidden"><X className="size-4" /></button>
        </div>
      </div>
      <div className="shrink-0 px-4 pt-4 pb-4">
        <label htmlFor="chat-provider" className="mb-2 block text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Provider</label>
        <div className="relative">
          <select id="chat-provider" value={selection?.provider_id ?? ""} disabled={disabled || loading || !catalog}
            onChange={event => {
              const next = catalog?.providers.find(item => item.provider_id === event.target.value);
              if (next?.models[0]) { setQuery(""); onSelect({ provider_id: next.provider_id, model: next.models[0].id }); }
            }} className="w-full appearance-none rounded-lg border border-border bg-background px-3 py-2.5 pr-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            {!selection && <option value="">Select a provider</option>}
            {catalog?.providers.map(item => <option key={item.provider_id} value={item.provider_id}
              disabled={!item.configured || item.models.length === 0}>
              {item.name}{!item.configured ? " · not configured" : item.error ? " · unavailable" : ""}
            </option>)}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" />
        </div>
        <div className="relative mt-4">
          <Search className="absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
          <input aria-label="Search models" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Find a model…" className="w-full rounded-lg border border-border bg-transparent py-2 pr-2 pl-8 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <p className="px-2 pb-2 text-[11px] text-muted-foreground">{loading ? "Loading models…" : models.length + " models"}</p>
        {error && <p role="alert" className="px-2 py-3 text-xs leading-5 text-destructive">{error}</p>}
        {provider?.error && <p className="px-2 py-3 text-xs leading-5 text-destructive">{provider.error}</p>}
        {!loading && selection && !currentModel && <p className="mb-3 rounded-lg bg-muted p-3 text-xs leading-5 text-muted-foreground">
          Saved model: {selection.model}. This model is currently unavailable. Choose another model or refresh.
        </p>}
        {!loading && !error && !selection && <p className="px-2 py-4 text-xs leading-5 text-muted-foreground">No models available. Configure a provider to start chatting.</p>}
        {!loading && provider && models.length === 0 && query && <p className="px-2 py-4 text-xs text-muted-foreground">No models match your search.</p>}
        {models.map(model => {
          const active = model.id === selection?.model;
          return <button key={model.id} disabled={disabled || loading} aria-pressed={active} onClick={() => onSelect({ provider_id: provider!.provider_id, model: model.id })}
            className={"mb-1 flex w-full items-start gap-2 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted disabled:opacity-50 " + (active ? "bg-accent text-accent-foreground" : "")}>
            <span className="min-w-0 flex-1">
              <span className="block wrap-break-word text-xs font-medium">{model.name}</span>
              {model.context_window && <span className="mt-1 block text-[10px] text-muted-foreground">
                {new Intl.NumberFormat("en", { notation: "compact" }).format(model.context_window)} context</span>}
            </span>
            {active && <Check className="mt-0.5 size-3 shrink-0 text-muted-foreground" />}
          </button>;
        })}
      </div>
    </div>
  );
}
