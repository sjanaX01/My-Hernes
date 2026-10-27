"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Mic,
  Paperclip,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fetchProviders } from "@/lib/api";

export type EffortLevel = "low" | "medium" | "high";

export type ChatInputPayload = {
  text: string;
  provider_id: string;
  model: string;
  effort?: EffortLevel;
  // mode: string;
  attachment: string | null;
};

type ChatInputProps = {
  onSend: (payload: ChatInputPayload) => void;
  disabled?: boolean;
  initialProviderId?: string | null;
  initialModel?: string | null;
};

type Model = {
  id: string;
  name: string;
  context_window?: number | null;
  supported_efforts?: EffortLevel[];
};

type ProviderGroup = {
  provider_id: string;
  name: string;
  configured: boolean;
  models: Model[];
};

const formatContextWindow = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  return `${Math.round(tokens / 1000)}k`;
};

export default function ChatInputSection({
  onSend,
  disabled = false,
  initialProviderId = "openai",
  initialModel = "gpt-4o",
}: ChatInputProps) {
  const [message, setMessage] = useState("");
  const [providerGroups, setProvidersGroups] = useState<ProviderGroup[]>([]);
  const [providerId, setProviderId] = useState(initialProviderId);
  const [modelId, setModelId] = useState(initialModel);
  const [effort] = useState<EffortLevel>("medium");
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [attachment, setAttachment] = useState<string | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<ProviderGroup>();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedModelName =
    providerGroups
      ?.find((group) => group.provider_id === providerId)
      ?.models.find((m) => m.id === modelId)?.name ??
    modelId ??
    "Select Model";

  useEffect(() => {
    const controller = new AbortController();

    void fetchProviders(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        const configuredProvider = data.providers.filter(
          (provider) => provider.configured,
        );
        setProvidersGroups(configuredProvider);
        const preferredProvider = configuredProvider.find(
          (provider) => provider.provider_id === initialProviderId,
        );
        const fallbackProvider = configuredProvider.find(
          (provider) => provider.provider_id === data.default_provider_id,
        ) ?? configuredProvider[0];
        const provider = preferredProvider ?? fallbackProvider;
        if (!provider) return;

        const preferredModel = provider.models.find((model) => model.id === initialModel);
        const defaultModel = provider.models.find(
          (model) => model.id === data.default_model,
        );
        const model = preferredModel ?? defaultModel ?? provider.models[0];
        if (!model) return;

        setProviderId(provider.provider_id);
        setModelId(model.id);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error(err);
      });

    return () => controller.abort();
  }, [initialModel, initialProviderId]);

  const handleSend = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const text = message.trim();
    if (disabled || !text || !providerId || !modelId) return;
    onSend({ text, provider_id: providerId, model: modelId, effort, attachment });
    setMessage("");
    setAttachment(null);
  };
  const toggleProviderGroup = (provider: ProviderGroup) => {
    setSelectedProvider((current) =>
      current?.provider_id === provider.provider_id ? undefined : provider,
    );
  };
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key == "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setAttachment(file.name);
    }
    e.target.value = "";
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-5 pt-2">
      <form
        onSubmit={handleSend}
        className="rounded-2xl border border-border/80 bg-card text-card-foreground shadow-[0_12px_40px_-24px_oklch(0_0_0/0.65)] transition-colors focus-within:border-ring/70"
      >
        {attachment && (
          <div className="px-4 pt-3">
            <div className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border/70 bg-muted/70 px-2.5 py-1.5 text-xs text-muted-foreground">
              <Paperclip className="size-3.5 shrink-0" />
              <span className="max-w-56 truncate">{attachment}</span>
              <button
                type="button"
                onClick={() => setAttachment(null)}
                className="rounded p-0.5 transition-colors hover:bg-background hover:text-foreground"
                aria-label="Remove attachment"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        <Textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message MyHernes…"
          aria-label="Message MyHernes"
          rows={1}
          disabled={disabled}
          className="min-h-14 max-h-48 resize-none rounded-2xl border-0 bg-transparent px-4 py-3 text-[15px] leading-6 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3">
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileChange}
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose an attachment"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              className="rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Attach a file"
              title="Attach a file"
            >
              <Paperclip className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled
              className="rounded-lg text-muted-foreground"
              aria-label="Voice input is not available yet"
              title="Voice input is not available yet"
            >
              <Mic className="size-4" />
            </Button>
          </div>

          <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
            <div ref={menuRef} className="relative">
              {isMenuOpen && (
                <div className="absolute bottom-full right-0 z-50 mb-2 w-72 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-150">
                  {/* 1. Effort Level Slider (Bar on top, text labels below) */}
                  <div className="px-3.5 pb-2.5 pt-3">
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                        Effort Level
                      </span>
                      <span className="text-[11px] font-medium text-foreground capitalize">
                        {effort}
                      </span>
                    </div>

                    {/* Draggable Slider Bar */}
                    <div className="relative flex items-center px-1">
                      <div className="relative h-1 w-full rounded-full bg-muted">
                        {/* Active Fill Bar */}
                        {/* <div
                          className="absolute left-0 top-0 h-full rounded-full bg-blue-100 transition-all duration-150"
                          style={{ width: `${(effortIndex / (EFFORT_LEVELS.length - 1)) * 100}%` }}
                        /> */}
                        {/* Step Dots + Thumb */}
                        {/* {EFFORT_LEVELS.map((level, idx) => {
                          const isSupported = supportedEfforts.includes(level.id);
                          const isActive = idx === effortIndex;
                          const isPassed = idx <= effortIndex;
                          const leftPercent = (idx / (EFFORT_LEVELS.length - 1)) * 100;
                          return (
                            <div
                              key={level.id}
                              style={{ left: `${leftPercent}%` }}
                              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-150 ${
                                isActive
                                  ? "size-3.5 border-2 border-primary bg-background shadow-sm"
                                  : isPassed
                                  ? "size-2 bg-primary"
                                  : "size-2 bg-muted-foreground/30"
                              } ${!isSupported ? "opacity-25" : ""}`}
                            />
                          );
                        })} */}
                      </div>

                      {/* Invisible Native Range Input for Smooth Dragging */}
                      {/* <input
                        type="range"
                        min={0}
                        max={EFFORT_LEVELS.length - 1}
                        step={1}
                        value={effortIndex}
                        onChange={handleSliderChange}
                        aria-label="Adjust effort level"
                        className="absolute inset-0 h-5 w-full -translate-y-1.5 cursor-pointer opacity-0"
                      /> */}
                    </div>

                    {/* Bottom Text Labels */}
                    <div className="mt-2 flex justify-between px-0.5">
                      {/* {EFFORT_LEVELS.map((level) => {
                        const isSupported = supportedEfforts.includes(level.id);
                        const isSelected = effort === level.id;
                        return (
                          <button
                            key={level.id}
                            type="button"
                            disabled={!isSupported}
                            onClick={() => isSupported && setEffort(level.id)}
                            className={`text-[11px] transition-colors ${
                              isSelected
                                ? "font-semibold text-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            } ${!isSupported ? "cursor-not-allowed opacity-30" : ""}`}
                          >
                            {level.label}
                          </button>
                        );
                      })} */}
                    </div>
                  </div>

                  {/* 2. Thin Divider Line */}
                  <div className="h-px w-full bg-border/80" />

                  {/* 3. Collapsible Provider & Model List with Ultra-Thin Scrollbar */}
                  <div className="max-h-60 overflow-y-auto p-1.5 scheme-dark [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-700 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-500">
                    {providerGroups.map((group) => {
                      const isExpanded =  selectedProvider?.provider_id === group.provider_id;
                      return (
                        <div key={group.provider_id} className="mb-1 last:mb-0">
                          <button
                            type="button"
                            onClick={() => toggleProviderGroup(group)}
                            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                          >
                            <span>{group.name}</span>
                            {isExpanded ? (
                              <ChevronDown className="size-3.5 opacity-70" />
                            ) : (
                              <ChevronRight className="size-3.5 opacity-70" />
                            )}
                          </button>

                          {isExpanded && (
                            <div className="mt-0.5 space-y-0.5 pl-2">
                              {group.models.map((item) => {
                                const isSelected =
                                  modelId === item.id &&
                                  providerId === group.provider_id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      setProviderId(group.provider_id);
                                      setModelId(item.id);
                                      setIsMenuOpen(false);
                                    }}
                                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                      isSelected
                                        ? "bg-accent text-accent-foreground font-medium"
                                        : "text-foreground/80 hover:bg-muted"
                                    }`}
                                  >
                                    <div className="truncate pr-2">
                                      <span>{item.name}</span>
                                      {item.context_window ? (
                                        <span className="text-muted-foreground/60">
                                          {" "}
                                          ·{" "}
                                          {formatContextWindow(
                                            item.context_window,
                                          )}
                                        </span>
                                      ) : null}
                                    </div>
                                    {isSelected && (
                                      <Check className="size-3.5 shrink-0 text-primary" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Trigger Button */}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => setIsMenuOpen((prev) => !prev)}
                className="h-8 max-w-44 gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 text-xs font-normal text-muted-foreground shadow-none hover:bg-muted hover:text-foreground sm:max-w-56"
                aria-label="Select model"
              >
                {/* <span className="truncate">{activeModelObj?.name || "Select Model"}</span> */}
                <span className="truncate">{selectedModelName}</span>
                <span className="rounded bg-muted px-1 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                  {effort[0]}
                </span>
                <ChevronDown
                  className={`size-3.5 shrink-0 opacity-60 transition-transform duration-150 ${
                    isMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </Button>
            </div>

            <Button
              type="submit"
              size="icon"
              disabled={disabled || !message.trim() || !providerId || !modelId}
              className="size-9 shrink-0 rounded-xl bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-40"
              aria-label="Send message"
              title="Send message"
            >
              {}
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </div>
      </form>
      <p className="mt-2 text-center text-[11px] text-muted-foreground/70">
        {/* {providerError || (
          <>
            Enter to send <span className="px-1">·</span> Shift + Enter for a new line
          </>
        )} */}
      </p>
    </div>
  );
}
