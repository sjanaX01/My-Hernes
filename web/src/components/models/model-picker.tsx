"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, Layers2, Search } from "lucide-react";
import { ProviderLogo } from "@/components/models/provider-logo";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fetchProviders, type ModelSelection, type ProvidersResponse } from "@/lib/api";

export type Model = {
  id: string;
  name: string;
  context_window?: number | null;
};

export type Provider = {
  provider_id: string;
  name: string;
  configured: boolean;
  models: Model[];
  error?: string | null;
};

type CatalogResult = { catalog: ProvidersResponse; error?: never } | { catalog?: never; error: string };
type ModelChoice = {
  pending: { provider: Provider; model: Model };
  error?: never
} | { pending?: never; error: string };

const contextSize = new Intl.NumberFormat("en", { notation: "compact" });

export default function ModelPicker({
  selection,
  onSelect,
  disabled = false,
  loading = false,
  error = "",
}: {
  selection: ModelSelection | null;
  onSelect: (provider: Provider, model: Model) => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
}) {
  const [browsingProvider, setBrowsingProvider] = useState<Provider | null>(null);
  const [query, setQuery] = useState("");
  const [catalogResult, setCatalogResult] = useState<CatalogResult | null>(null);
  const [choosedModel, setChoosedModel] = useState<ModelChoice | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchProviders(controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setCatalogResult({ catalog: data });
      })
      .catch(reason => {
        if (!controller.signal.aborted) {
          setCatalogResult({ error: reason instanceof Error ? reason.message : "Could not load models." });
        }
      });

    return () => controller.abort();
  },[]);

  const providers =  catalogResult?.catalog ?.providers.filter(provider => provider.configured) ?? [];
  const isLoading =  catalogResult ? null : loading;
  const isSaving = Boolean(choosedModel?.pending);

  const selectedProvider = choosedModel?.pending?.provider ?? providers.find(provider => provider.provider_id === selection?.provider_id);
  const selectedModel = choosedModel?.pending?.model ?? selectedProvider?.models.find(model => model.id === selection?.model);
  const chosenProvider = providers.find(provider => provider.provider_id === browsingProvider?.provider_id)
    ?? selectedProvider
    ?? providers[0];

  const searchTerm = query.trim().toLowerCase();
  const models = chosenProvider?.models.filter(model =>
    `${model.name} ${model.id}`.toLowerCase().includes(searchTerm)
  ) ?? [];
  const loadError =  catalogResult?.error ? error : chosenProvider?.error;
  const label = selectedModel?.name || selectedModel?.id || selection?.model || (isLoading ? "Loading models…" : "Choose model");

  async function chooseModel(provider: Provider, model: Model) {
    setChoosedModel({ pending: { provider, model } });
    try {
      const saved = await onSelect(provider, model);
      setChoosedModel(saved === false ? { error: "Could not change the model. Please try again." } : null);
    } catch (reason) {
      setChoosedModel({ error: reason instanceof Error ? reason.message : "Could not change the model." });
    }
  }

  return (
    <Popover onOpenChange={open => {
      if (open) {
        setQuery("");
        if (choosedModel?.error) setChoosedModel(null);
      }
    }}>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="max-w-[min(100%,19rem)] min-w-0 gap-2 rounded-full bg-background/65 text-xs shadow-none" />}
        aria-label="Choose model"
        title={label}
        disabled={disabled || isSaving}
      >
        {isLoading || isSaving ? (
          <Spinner aria-hidden="true" className="size-3.5 motion-reduce:animate-none" />
        ) : selectedProvider ? (
          <ProviderLogo id={selectedProvider.provider_id} className="size-4 shrink-0" />
        ) : (
          <Layers2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={10}
        className="grid h-[min(22rem,var(--available-height,22rem))] w-96 max-w-[calc(100dvw-1.5rem)] grid-cols-[3.375rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl border border-border p-0 shadow-xl ring-0"
      >
        <PopoverTitle className="sr-only">Model picker</PopoverTitle>
        <nav aria-label="Model providers" className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto bg-muted/10 border-r p-2 scrollbar-none">
          {providers.map(provider => (
            <Tooltip key={provider.provider_id}>
              <TooltipTrigger
                render={<Button variant="ghost" size="icon" className="shrink-0 aria-pressed:bg-accent" />}
                aria-label={provider.name}
                aria-pressed={provider.provider_id === chosenProvider?.provider_id}
                onClick={() => {
                  setBrowsingProvider(provider);
                  if (provider !== chosenProvider) setQuery("");
                }}
              >
                <ProviderLogo id={provider.provider_id} className="size-4" />
              </TooltipTrigger>
              <TooltipContent side="left">{provider.name}</TooltipContent>
            </Tooltip>
          ))}
        </nav>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="shrink-0 px-3 py-2.5">
            <h3 className="truncate text-sm font-semibold">{chosenProvider?.name ?? "Models"}</h3>
            {chosenProvider && (
              <InputGroup className="mt-2 h-8 ">
                <InputGroupAddon>
                  <Search aria-hidden="true" className="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search models"
                  placeholder="Search models…"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  className="text-xs"
                />
              </InputGroup>
            )}
          </div>
          <div key={chosenProvider?.provider_id} className="min-h-0 flex-1 overflow-y-auto p-2 scrollbar-none">
            {choosedModel?.error && <Alert variant="destructive" className="mb-2">{choosedModel.error}</Alert>}
            {loadError && <Alert variant="destructive" className="mb-2">{loadError}</Alert>}
            {isLoading ? (
              <p role="status" className="px-2 py-2 text-xs text-muted-foreground">Loading models…</p>
            ) : chosenProvider && models.length > 0 ? (
              <ul aria-label="Available models" className="space-y-0.5">
                {models.map(model => {
                  const selected = selectedProvider?.provider_id === chosenProvider.provider_id
                    && selectedModel?.id === model.id;
                  const name = model.name || model.id;
                  return (
                    <li key={model.id}>
                      <Button
                        type="button"
                        variant="ghost"
                        aria-pressed={selected}
                        disabled={disabled || isSaving}
                        onClick={() => void chooseModel(chosenProvider, model)}
                        className="w-full min-w-0 justify-start gap-2 rounded-lg px-2 text-left aria-pressed:bg-accent"
                      >
                        <span
                          aria-hidden="true"
                          className={selected
                            ? "flex size-4 shrink-0 items-center justify-center rounded-full border "
                            : "size-4 shrink-0 rounded-full border border-muted-foreground/45"}
                        >
                          {selected && <Check className="size-3" strokeWidth={2.5} />}
                        </span>
                        <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                        {model.context_window != null && (
                          <Badge variant="outline" className="shrink-0 rounded-md font-mono text-[10px] font-normal"
                            title={`${model.context_window.toLocaleString("en")} token context`}>
                            {contextSize.format(model.context_window)}
                          </Badge>
                        )}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : !loadError && (
              <p className="px-2 py-2 text-xs text-muted-foreground">
                {searchTerm ? "No models match your search."
                  : chosenProvider ? "This provider has no available models." : "Connect a provider to see its models."}
              </p>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
