"use client";

import React, {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ErrorInfo,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Mic,
  Paperclip,
  RotateCcw,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fetchProviders } from "@/lib/api";

// ============================================================================
// Types & Constants
// ============================================================================

export type EffortLevel = "low" | "medium" | "high";

export type ChatInputPayload = {
  text: string;
  provider_id: string;
  model: string;
  effort?: EffortLevel;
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

const EFFORT_LEVELS: { id: EffortLevel; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

const formatContextWindow = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  return `${Math.round(tokens / 1000)}k`;
};

// ============================================================================
// Error Boundary
// ============================================================================

type ErrorBoundaryProps = {
  children: ReactNode;
};

type ErrorBoundaryState = {
  hasError: boolean;
  error: Error | null;
};

class ChatInputErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ChatInputSection crashed:", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto w-full max-w-3xl px-4 pb-5 pt-2">
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive">
            <div className="flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" />
              <span>
                Something went wrong loading the chat input.
                {this.state.error?.message ? ` (${this.state.error.message})` : ""}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={this.handleReset}
              className="h-7 gap-1.5 border-destructive/30 bg-background/80 text-xs hover:bg-background"
            >
              <RotateCcw className="size-3" />
              Retry
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// ============================================================================
// Main Chat Input Component (Internal)
// ============================================================================

function ChatInputContent({
  onSend,
  disabled = false,
  initialProviderId = "openai",
  initialModel = "gpt-4o",
}: ChatInputProps) {
  // Text value lives in a ref (uncontrolled) so keystrokes don't re-render the
  // whole tree — only the empty <-> non-empty transition updates `hasText`.
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const [hasText, setHasText] = useState(false);
  const [attachment, setAttachment] = useState<string | null>(null);

  const [providerGroups, setProviderGroups] = useState<ProviderGroup[]>([]);
  const [providerId, setProviderId] = useState<string | null>(initialProviderId);
  const [modelId, setModelId] = useState<string | null>(initialModel);
  const [effort, setEffort] = useState<EffortLevel>("medium");
  const [providerError, setProviderError] = useState<string | null>(null);

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(
    initialProviderId,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const activeGroup = useMemo(
    () => providerGroups.find((g) => g.provider_id === providerId),
    [providerGroups, providerId],
  );

  const activeModel = useMemo(
    () => activeGroup?.models.find((m) => m.id === modelId),
    [activeGroup, modelId],
  );

  const selectedModelName = activeModel?.name ?? modelId ?? "Select Model";

  const supportedEfforts: EffortLevel[] = useMemo(
    () =>
      activeModel?.supported_efforts?.length
        ? activeModel.supported_efforts
        : ["low", "medium", "high"],
    [activeModel],
  );

  const effortIndex = Math.max(
    0,
    EFFORT_LEVELS.findIndex((item) => item.id === effort),
  );

  // 1. Fetch Providers on Mount
  useEffect(() => {
    const controller = new AbortController();

    async function loadProviders() {
      try {
        setProviderError(null);
        const data = await fetchProviders(controller.signal);
        if (controller.signal.aborted) return;

        const configuredProviders = data.providers.filter((p) => p.configured);
        setProviderGroups(configuredProviders);

        if (configuredProviders.length === 0) {
          setProviderError("No configured AI providers available.");
          return;
        }

        const preferredProvider = configuredProviders.find(
          (p) => p.provider_id === initialProviderId,
        );
        const defaultProvider = configuredProviders.find(
          (p) => p.provider_id === data.default_provider_id,
        );
        const resolvedProvider =
          preferredProvider ?? defaultProvider ?? configuredProviders[0];

        const preferredModel = resolvedProvider.models.find(
          (m) => m.id === initialModel,
        );
        const defaultModel = resolvedProvider.models.find(
          (m) => m.id === data.default_model,
        );
        const resolvedModel =
          preferredModel ?? defaultModel ?? resolvedProvider.models[0];

        setProviderId(resolvedProvider.provider_id);
        setExpandedProviderId(resolvedProvider.provider_id);
        if (resolvedModel) {
          setModelId(resolvedModel.id);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("Failed to fetch providers:", err);
        setProviderError("Unable to load models. Please check your connection.");
      }
    }

    void loadProviders();
    return () => controller.abort();
  }, [initialModel, initialProviderId]);

  // 2. Close Dropdown on Click Outside or Escape Key
  useEffect(() => {
    if (!isMenuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };

    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isMenuOpen]);

  const handleSend = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const text = (messageRef.current?.value ?? "").trim();
    if (disabled || !text || !providerId || !modelId) return;

    onSend({
      text,
      provider_id: providerId,
      model: modelId,
      effort,
      attachment,
    });

    if (messageRef.current) messageRef.current.value = "";
    setHasText(false);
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
    if (file) {
      setAttachment(file.name);
    }
    event.target.value = "";
  };

  const handleSliderChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextIndex = Number(event.target.value);
    const nextLevel = EFFORT_LEVELS[nextIndex];
    if (nextLevel && supportedEfforts.includes(nextLevel.id)) {
      setEffort(nextLevel.id);
    }
  };

  const toggleProviderGroup = (targetProviderId: string) => {
    setExpandedProviderId((current) =>
      current === targetProviderId ? null : targetProviderId,
    );
  };

  const canSend = !disabled && hasText && Boolean(providerId && modelId);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-5 pt-2">
      <form
        onSubmit={handleSend}
        className="rounded-2xl border border-border/80 bg-card text-card-foreground shadow-[0_12px_40px_-24px_oklch(0_0_0/0.65)] transition-all duration-200 focus-within:border-ring/70"
      >
        {/* Smoothly Animated Attachment Container */}
        <div
          className={`grid transition-all duration-200 ease-out ${
            attachment
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className="overflow-hidden">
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
          </div>
        </div>

        {/* Message Textarea */}
        <Textarea
          ref={messageRef}
          onChange={(e) => setHasText(e.target.value.trim().length > 0)}
          onKeyDown={handleKeyDown}
          placeholder="Message MyHernes…"
          aria-label="Message MyHernes"
          rows={1}
          disabled={disabled}
          className="min-h-14 max-h-48 resize-none rounded-2xl border-0 bg-transparent px-4 py-3 text-[15px] leading-6 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
        />

        {/* Bottom Action Bar */}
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
              className="rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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

          {/* Right Actions: Model Selector & Submit */}
          <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
            <div ref={menuRef} className="relative">
              {/* Popover with Smooth Open AND Close Animation */}
              <div
                aria-hidden={!isMenuOpen}
                className={`absolute bottom-full right-0 z-50 mb-2 w-72 origin-bottom-right overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl transition-all duration-200 ease-out ${
                  isMenuOpen
                    ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
                    : "pointer-events-none translate-y-1.5 scale-95 opacity-0"
                }`}
              >
                {/* 1. Effort Level Slider */}
                <div className="px-3.5 pb-2.5 pt-3">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Effort Level
                    </span>
                    <span className="text-[11px] font-medium capitalize text-foreground transition-all">
                      {effort}
                    </span>
                  </div>

                  {/* Draggable Slider Bar */}
                  <div className="relative flex items-center px-1">
                    <div className="relative h-1 w-full rounded-full bg-muted">
                      <div
                        className="absolute left-0 top-0 h-full rounded-full bg-primary transition-all duration-200 ease-out"
                        style={{
                          width: `${(effortIndex / (EFFORT_LEVELS.length - 1)) * 100}%`,
                        }}
                      />
                      {EFFORT_LEVELS.map((level, idx) => {
                        const isSupported = supportedEfforts.includes(level.id);
                        const isActive = idx === effortIndex;
                        const isPassed = idx <= effortIndex;
                        const leftPercent =
                          (idx / (EFFORT_LEVELS.length - 1)) * 100;

                        return (
                          <div
                            key={level.id}
                            style={{ left: `${leftPercent}%` }}
                            className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-200 ease-out ${
                              isActive
                                ? "size-3.5 scale-110 border-2 border-primary bg-background shadow-sm"
                                : isPassed
                                  ? "size-2 scale-100 bg-primary"
                                  : "size-2 scale-100 bg-muted-foreground/30"
                            } ${!isSupported ? "opacity-25" : ""}`}
                          />
                        );
                      })}
                    </div>

                    <input
                      type="range"
                      min={0}
                      max={EFFORT_LEVELS.length - 1}
                      step={1}
                      value={effortIndex}
                      onChange={handleSliderChange}
                      tabIndex={isMenuOpen ? 0 : -1}
                      aria-label="Adjust effort level"
                      className="absolute inset-0 h-5 w-full -translate-y-1.5 cursor-pointer opacity-0"
                    />
                  </div>

                  {/* Effort Labels */}
                  <div className="mt-2 flex justify-between px-0.5">
                    {EFFORT_LEVELS.map((level) => {
                      const isSupported = supportedEfforts.includes(level.id);
                      const isSelected = effort === level.id;
                      return (
                        <button
                          key={level.id}
                          type="button"
                          tabIndex={isMenuOpen ? 0 : -1}
                          disabled={!isSupported}
                          onClick={() => isSupported && setEffort(level.id)}
                          className={`text-[11px] transition-colors duration-150 ${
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

                <div className="h-px w-full bg-border/80" />

                {/* 2. Collapsible Provider & Model List with Smooth Accordion */}
                <div className="max-h-60 overflow-y-auto p-1.5 scheme-dark [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-700 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-500">
                  {providerGroups.map((group) => {
                    const isExpanded = expandedProviderId === group.provider_id;
                    return (
                      <div key={group.provider_id} className="mb-1 last:mb-0">
                        <button
                          type="button"
                          tabIndex={isMenuOpen ? 0 : -1}
                          onClick={() => toggleProviderGroup(group.provider_id)}
                          className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                        >
                          <span>{group.name}</span>
                          <ChevronRight
                            className={`size-3.5 opacity-70 transition-transform duration-200 ease-out ${
                              isExpanded ? "rotate-90" : "rotate-0"
                            }`}
                          />
                        </button>

                        {/* Smooth Grid Height Transition */}
                        <div
                          className={`grid transition-all duration-200 ease-out ${
                            isExpanded
                              ? "grid-rows-[1fr] opacity-100"
                              : "grid-rows-[0fr] opacity-0"
                          }`}
                        >
                          <div className="overflow-hidden">
                            <div className="mt-0.5 space-y-0.5 pl-2">
                              {group.models.map((item) => {
                                const isSelected =
                                  modelId === item.id &&
                                  providerId === group.provider_id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    tabIndex={
                                      isMenuOpen && isExpanded ? 0 : -1
                                    }
                                    onClick={() => {
                                      setProviderId(group.provider_id);
                                      setModelId(item.id);
                                      setIsMenuOpen(false);
                                    }}
                                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ${
                                      isSelected
                                        ? "bg-accent font-medium text-accent-foreground"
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
                                    <Check
                                      className={`size-3.5 shrink-0 text-primary transition-all duration-150 ${
                                        isSelected
                                          ? "scale-100 opacity-100"
                                          : "scale-75 opacity-0"
                                      }`}
                                    />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Trigger Button */}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => setIsMenuOpen((prev) => !prev)}
                aria-expanded={isMenuOpen}
                className="h-8 max-w-44 gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 text-xs font-normal text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground sm:max-w-56"
                aria-label="Select model"
              >
                <span className="truncate">{selectedModelName}</span>
                <span className="rounded bg-muted px-1 py-0.5 text-[10px] font-medium uppercase text-muted-foreground transition-colors">
                  {effort[0]}
                </span>
                <ChevronDown
                  className={`size-3.5 shrink-0 opacity-60 transition-transform duration-200 ease-out ${
                    isMenuOpen ? "rotate-180" : "rotate-0"
                  }`}
                />
              </Button>
            </div>

            <Button
              type="submit"
              size="icon"
              disabled={!canSend}
              className="size-9 shrink-0 rounded-xl bg-primary text-primary-foreground shadow-sm transition-all duration-150 hover:bg-primary/90 active:scale-95 disabled:scale-100 disabled:opacity-40"
              aria-label="Send message"
              title="Send message"
            >
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </div>
      </form>

      {/* Helper / Error Footer */}
      <p
        className={`mt-2 text-center text-[11px] transition-colors duration-200 ${
          providerError ? "text-destructive" : "text-muted-foreground/70"
        }`}
      >
        {providerError ? (
          providerError
        ) : (
          <>
            Enter to send <span className="px-1">·</span> Shift + Enter for a new
            line
          </>
        )}
      </p>
    </div>
  );
}

// ============================================================================
// Exported Wrapper with Error Boundary
// ============================================================================

export default function ChatInputSection(props: ChatInputProps) {
  return (
    <ChatInputErrorBoundary>
      <ChatInputContent {...props} />
    </ChatInputErrorBoundary>
  );
}