"use client";

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ArrowUp, Check, ChevronDown, ChevronRight, Mic, Paperclip, Sparkles, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export type EffortLevel = "low" | "medium" | "high";

export type ChatInputPayload = {
  text: string;
  provider_id: string;
  model: string;
  effort?: EffortLevel;
  mode: string;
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

const EFFORT_LEVELS: { id: EffortLevel; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

const MOCK_PROVIDER_GROUPS: ProviderGroup[] = [
  {
    provider_id: "openai",
    name: "OpenAI",
    configured: true,
    models: [
      { id: "gpt-4o", name: "GPT-4o", context_window: 128000, supported_efforts: ["low", "medium", "high"] },
      { id: "gpt-4o-mini", name: "GPT-4o Mini", context_window: 128000, supported_efforts: ["low", "medium"] },
      { id: "o3-mini", name: "o3-mini", context_window: 200000, supported_efforts: ["low", "medium", "high"] },
    ],
  },
  {
    provider_id: "anthropic",
    name: "Anthropic",
    configured: true,
    models: [
      { id: "claude-3-7-sonnet", name: "Claude 3.7 Sonnet", context_window: 200000, supported_efforts: ["low", "medium", "high"] },
      { id: "claude-3-5-haiku", name: "Claude 3.5 Haiku", context_window: 200000, supported_efforts: ["low"] },
    ],
  },
  {
    provider_id: "gemini",
    name: "Google Gemini",
    configured: true,
    models: [
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", context_window: 1000000, supported_efforts: ["low", "medium", "high"] },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", context_window: 1000000, supported_efforts: ["low", "medium"] },
    ],
  },
];

export default function ChatInputSection({
  onSend,
  disabled = false,
  initialProviderId = "openai",
  initialModel = "gpt-4o",
}: ChatInputProps) {
  const [message, setMessage] = useState("");
  const [providerGroups] = useState<ProviderGroup[]>(MOCK_PROVIDER_GROUPS);

  const [providerId, setProviderId] = useState(initialProviderId || MOCK_PROVIDER_GROUPS[0].provider_id);
  const [model, setModel] = useState(initialModel || MOCK_PROVIDER_GROUPS[0].models[0].id);
  const [effort, setEffort] = useState<EffortLevel>("medium");

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(MOCK_PROVIDER_GROUPS.map((group) => [group.provider_id, true]))
  );

  const [providerError] = useState("");
  const [mode] = useState("default");
  const [attachment, setAttachment] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    if (isMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isMenuOpen]);

  const activeModelObj =
    providerGroups
      .flatMap((g) => g.models.map((m) => ({ ...m, provider_id: g.provider_id })))
      .find((m) => m.id === model && m.provider_id === providerId) || providerGroups[0]?.models[0];

  const supportedEfforts = activeModelObj?.supported_efforts || ["low", "medium", "high"];

  useEffect(() => {
    if (!supportedEfforts.includes(effort)) {
      setEffort(supportedEfforts[supportedEfforts.length - 1] || "low");
    }
  }, [model, providerId, supportedEfforts, effort]);

  const effortIndex = Math.max(0, EFFORT_LEVELS.findIndex((e) => e.id === effort));

  const handleSliderChange = (e: ChangeEvent<HTMLInputElement>) => {
    const nextLevel = EFFORT_LEVELS[Number(e.target.value)]?.id;
    if (nextLevel && supportedEfforts.includes(nextLevel)) {
      setEffort(nextLevel);
    }
  };

  const toggleProviderGroup = (id: string) => {
    setExpandedProviders((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const canSend = message.trim().length > 0 && Boolean(providerId && model);

  const handleSend = () => {
    const text = message.trim();
    if (disabled || !text || !providerId || !model) return;

    onSend({ text, provider_id: providerId, model, effort, mode, attachment });
    setMessage("");
    setAttachment(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) setAttachment(file.name);
    event.target.value = "";
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-5 pt-2">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSend();
        }}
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
            {/* ==================== MODEL SELECTION MENU ==================== */}
            <div ref={menuContainerRef} className="relative">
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
                        <div
                          className="absolute left-0 top-0 h-full rounded-full bg-blue-100 transition-all duration-150"
                          style={{ width: `${(effortIndex / (EFFORT_LEVELS.length - 1)) * 100}%` }}
                        />
                        {/* Step Dots + Thumb */}
                        {EFFORT_LEVELS.map((level, idx) => {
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
                        })}
                      </div>

                      {/* Invisible Native Range Input for Smooth Dragging */}
                      <input
                        type="range"
                        min={0}
                        max={EFFORT_LEVELS.length - 1}
                        step={1}
                        value={effortIndex}
                        onChange={handleSliderChange}
                        aria-label="Adjust effort level"
                        className="absolute inset-0 h-5 w-full -translate-y-1.5 cursor-pointer opacity-0"
                      />
                    </div>

                    {/* Bottom Text Labels */}
                    <div className="mt-2 flex justify-between px-0.5">
                      {EFFORT_LEVELS.map((level) => {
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
                      })}
                    </div>
                  </div>

                  {/* 2. Thin Divider Line */}
                  <div className="h-px w-full bg-border/80" />

                  {/* 3. Collapsible Provider & Model List with Ultra-Thin Scrollbar */}
                  <div className="max-h-60 overflow-y-auto p-1.5 scheme-dark [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-700 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-500">
                    {providerGroups.map((group) => {
                      const isExpanded = expandedProviders[group.provider_id];
                      return (
                        <div key={group.provider_id} className="mb-1 last:mb-0">
                          <button
                            type="button"
                            onClick={() => toggleProviderGroup(group.provider_id)}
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
                                  model === item.id && providerId === group.provider_id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      setProviderId(group.provider_id);
                                      setModel(item.id);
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
                                          · {formatContextWindow(item.context_window)}
                                        </span>
                                      ) : null}
                                    </div>
                                    {isSelected && <Check className="size-3.5 shrink-0 text-primary" />}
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
                <span className="truncate">{activeModelObj?.name || "Select Model"}</span>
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
              disabled={disabled || !canSend}
              className="size-9 shrink-0 rounded-xl bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-40"
              aria-label="Send message"
              title="Send message"
            >
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </div>
      </form>
      <p className="mt-2 text-center text-[11px] text-muted-foreground/70">
        {providerError || (
          <>
            Enter to send <span className="px-1">·</span> Shift + Enter for a new line
          </>
        )}
      </p>
    </div>
  );
}