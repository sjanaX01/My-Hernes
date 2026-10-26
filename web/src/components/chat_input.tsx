"use client";

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ArrowUp, Mic, Paperclip, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type ChatInputPayload = {
  text: string;
  provider_id: string;
  model: string;
  mode: string;
  attachment: string | null;
};

type ChatInputProps = {
  onSend: (payload: ChatInputPayload) => void;
  disabled?: boolean;
  initialProviderId?: string | null;
  initialModel?: string | null;
};

type Provider = { provider_id: string; name: string; configured: boolean };
type Model = { id: string; name: string };
const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

export default function ChatInputSection({
  onSend,
  disabled = false,
  initialProviderId = null,
  initialModel = null,
}: ChatInputProps) {
  const [message, setMessage] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [defaultProviderId, setDefaultProviderId] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [providerError, setProviderError] = useState("");
  const [mode, setMode] = useState("default");
  const [attachment, setAttachment] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE_URL}/v1/providers`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load providers.");
        return response.json();
      })
      .then((data) => {
        if (cancelled) return;
        const available = Array.isArray(data.providers) ? data.providers as Provider[] : [];
        setProviders(available);
        setDefaultProviderId(data.default_provider_id || "");
        setDefaultModel(data.default_model || "");
        setProviderId(initialProviderId || data.default_provider_id || available.find((item) => item.configured)?.provider_id || "");
      })
      .catch((error) => { if (!cancelled) setProviderError(error instanceof Error ? error.message : "Could not load providers."); });
    return () => { cancelled = true; };
  }, [initialProviderId]);

  useEffect(() => {
    if (initialProviderId) setProviderId(initialProviderId);
  }, [initialProviderId]);

  useEffect(() => {
    if (!providerId) return;
    let cancelled = false;
    setModels([]);
    setProviderError("");
    fetch(`${API_BASE_URL}/v1/providers/${encodeURIComponent(providerId)}/models`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || "Could not load models.");
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        const available = Array.isArray(data.models) ? data.models as Model[] : [];
        setModels(available);
        const selected = initialProviderId === providerId ? initialModel : providerId === defaultProviderId ? defaultModel : null;
        setModel(selected && (available.some((item) => item.id === selected) || available.length === 0) ? selected : available[0]?.id || selected || "");
      })
      .catch((error) => { if (!cancelled) setProviderError(error instanceof Error ? error.message : "Could not load models."); });
    return () => { cancelled = true; };
  }, [providerId, initialProviderId, initialModel, defaultProviderId, defaultModel]);

  const canSend = message.trim().length > 0 && Boolean(providerId && model);

  const handleSend = () => {
    const text = message.trim();
    if (disabled || !text) return;

    if (!providerId || !model) return;
    onSend({ text, provider_id: providerId, model, mode, attachment });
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
            <Select value={providerId} onValueChange={(value) => value && setProviderId(value)}>
              <SelectTrigger aria-label="Select provider" size="sm" disabled={disabled || providers.length === 0} className="max-w-32 border-transparent bg-transparent text-muted-foreground shadow-none hover:bg-muted hover:text-foreground sm:max-w-40">
                <SelectValue className="truncate" placeholder="Provider" />
              </SelectTrigger>
              <SelectContent className="border-border bg-popover text-popover-foreground">
                {providers.map((provider) => <SelectItem key={provider.provider_id} value={provider.provider_id} disabled={!provider.configured}>{provider.name}{provider.configured ? "" : " · Not configured"}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={model} onValueChange={(value) => value && setModel(value)}>
              <SelectTrigger
                aria-label="Select model"
                size="sm"
                disabled={disabled || models.length === 0}
                className="max-w-36 border-transparent bg-transparent text-muted-foreground shadow-none hover:bg-muted hover:text-foreground sm:max-w-44"
              >
                <SelectValue className="truncate" placeholder="Model" />
              </SelectTrigger>
              <SelectContent className="border-border bg-popover text-popover-foreground">
                {models.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                {model && !models.some((item) => item.id === model) && <SelectItem value={model}>{model}</SelectItem>}
              </SelectContent>
            </Select>

            <Select value={mode} onValueChange={(value) => value && setMode(value)}>
              <SelectTrigger
                aria-label="Select response mode"
                size="sm"
                disabled={disabled}
                className="max-w-28 border-transparent bg-transparent text-muted-foreground shadow-none hover:bg-muted hover:text-foreground sm:max-w-32"
              >
                <SelectValue placeholder="Default" />
              </SelectTrigger>
              <SelectContent className="border-border bg-popover text-popover-foreground">
                <SelectItem value="default">Default</SelectItem>
                <SelectItem value="reasoning">Reasoning</SelectItem>
                <SelectItem value="concise">Concise</SelectItem>
              </SelectContent>
            </Select>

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
        {providerError || <>Enter to send <span className="px-1">·</span> Shift + Enter for a new line</>}
      </p>
    </div>
  );
}
