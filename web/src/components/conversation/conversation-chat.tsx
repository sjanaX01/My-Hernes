"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, ChevronRight, LoaderCircle, RotateCcw } from "lucide-react";
import {
  fetchProviders, fetchSession, saveSessionModel, streamCompletion,
  type ChatMessage, type ModelSelection, type ProvidersResponse,
} from "@/lib/api";
import { applyChatEvent } from "@/lib/chat-state";
import ConversationMessages from "@/components/conversation/conversation-messages";
import ConversationComposer from "@/components/conversation/conversation-composer";
import ModelPicker from "@/components/models/model-picker";
import { Button } from "@/components/ui/button";
import { prepareUserContent, type AttachmentFile } from "@/lib/user-content";


function getDefaultModelSelection(catalog: ProvidersResponse | null): ModelSelection | null {
  if (typeof window !== "undefined") {
    try {
      const saved = JSON.parse(localStorage.getItem("myhernes.default-model") || "null");
      const available = catalog?.providers.find(item => item.provider_id === saved?.provider_id && item.configured);
      if (available?.models.some(item => item.id === saved?.model)) return { provider_id: available.provider_id, model: saved.model };
    } catch { /* Fall back to server defaults when storage is unavailable. */ }
  }
  const configured = catalog?.providers.filter(provider => provider.configured && provider.models.length);
  const provider = configured?.find(provider => provider.provider_id === catalog?.default_provider_id) ?? configured?.[0];
  if (!provider) return null;
  const model = provider.models.find(model => model.id === catalog?.default_model) ?? provider.models[0];
  return { provider_id: provider.provider_id, model: model.id };
}
function getChatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Could not connect to the chat server.";
}
function notifyConversationsChanged() {
  window.dispatchEvent(new Event("myhernes:sessions-changed"));
}

export default function ConversationChat({ activeSessionId = null }: { activeSessionId?: string | null }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [title, setTitle] = useState("New chat");
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<AttachmentFile[]>([]);
  const [catalog, setCatalog] = useState<ProvidersResponse | null>(null);
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(Boolean(activeSessionId));
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [isSending, setIsSending] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const sessionId = useRef<string | null>(activeSessionId);
  const skipHistory = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const modelAbort = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchProviders(controller.signal, catalogRevision > 0).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(error => {
      if (!controller.signal.aborted) setCatalogError(getChatErrorMessage(error));
    }).finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [catalogRevision]);

  useEffect(() => {
    // The first session event updates the URL while the current stream continues.
    if (activeSessionId && skipHistory.current === activeSessionId) {
      skipHistory.current = null;
      return;
    }
    const controller = new AbortController();
    abort.current?.abort();
    modelAbort.current?.abort();
    requestVersion.current += 1;
    sessionId.current = activeSessionId;
    busy.current = false;
    setIsSending(false);
    setSavingModel(false);
    setActiveMessageId(null);
    setMessages([]);
    setDraft("");
    setFiles([]);
    setSelection(null);
    setError("");
    setHistoryFailed(false);
    setTitle("New chat");
    setHistoryLoading(Boolean(activeSessionId));
    if (activeSessionId) {
      fetchSession(activeSessionId, controller.signal).then(history => {
        if (controller.signal.aborted) return;
        setMessages(history.messages);
        setSelection({ provider_id: history.provider_id, model: history.model });
        setTitle(history.name || "Untitled conversation");
      }).catch(error => {
        if (!controller.signal.aborted) { setError(getChatErrorMessage(error)); setHistoryFailed(true); }
      }).finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    }
    return () => controller.abort();
  }, [activeSessionId, historyRevision]);

  useEffect(() => () => {
    requestVersion.current += 1;
    abort.current?.abort();
    modelAbort.current?.abort();
  }, []);

  const current = selection ?? getDefaultModelSelection(catalog);
  const provider = catalog?.providers.find(provider => provider.provider_id === current?.provider_id);
  const model = provider?.models.find(model => model.id === current?.model);
  const canSend = Boolean(provider?.configured && model && !catalogLoading && !catalogError && !historyFailed);

  const selectModel = async (next: ModelSelection) => {
    if (busy.current || savingModel || historyLoading || historyFailed) return false;
    const version = requestVersion.current;
    const controller = new AbortController();
    modelAbort.current = controller;
    setSavingModel(true);
    setError("");
    try {
      if (sessionId.current) await saveSessionModel(sessionId.current, next, controller.signal);
      if (version !== requestVersion.current || controller.signal.aborted) return false;
      setSelection(next);
      notifyConversationsChanged();
      return true;
    } catch (error) {
      if (version === requestVersion.current && !controller.signal.aborted) setError(getChatErrorMessage(error));
      return false;
    } finally {
      if (version === requestVersion.current) setSavingModel(false);
    }
  };

  const sendMessage = async () => {
    const text = draft.trim();
    if ((!text && !files.length) || busy.current || historyLoading || savingModel || !current || !canSend) return;
    busy.current = true;
    const version = requestVersion.current;
    const controller = new AbortController();
    abort.current = controller;
    const id = crypto.randomUUID();
    const before = messages;
    setIsSending(true);
    setError("");
    let completed = false;
    const stillHere = () => !controller.signal.aborted && version === requestVersion.current;
    try {
      const content = await prepareUserContent(text, files.map(item => item.file));
      if (!stillHere()) return;
      setMessages(previous => [...previous, { id, role: "user", content: text, parts: content.map(part =>
        part.type === "text" ? part : { type: part.type, filename: part.filename, mime_type: part.mime_type }) }]);
      setDraft("");
      setFiles([]);
      await streamCompletion({
        id, content, session_id: sessionId.current, provider_id: current.provider_id, model_id: current.model,
      }, event => {
        if (!stillHere()) return;
        if (event.type === "session") {
          sessionId.current = event.data.session_id;
          setSelection({ provider_id: event.data.provider_id, model: event.data.model });
          if (!activeSessionId) {
            skipHistory.current = event.data.session_id;
            window.history.replaceState(null, "", "/?session_id=" + encodeURIComponent(event.data.session_id));
          }
          notifyConversationsChanged();
        } else if (event.type === "message_start") {
          setActiveMessageId(event.data.message_id);
        } else if (event.type === "message_complete") {
          setActiveMessageId(null);
        } else if (event.type === "step_limit") {
          setError("The agent reached its tool step limit.");
        } else if (event.type === "turn_complete") {
          completed = true;
        }
        setMessages(previous => applyChatEvent(previous, event));
      }, controller.signal);
      if (stillHere() && sessionId.current) {
        const history = await fetchSession(sessionId.current, controller.signal);
        if (stillHere()) { setMessages(history.messages); setTitle(history.name || "Untitled conversation"); }
      }
    } catch (error) {
      if (stillHere()) {
        setError(getChatErrorMessage(error));
        if (!completed) { setDraft(text); setFiles(files); }
        // The Python turn is transactional; reconcile partial UI with saved history.
        if (sessionId.current) {
          try {
            const history = await fetchSession(sessionId.current, controller.signal);
            if (stillHere()) { setMessages(history.messages); setTitle(history.name || "Untitled conversation"); }
          } catch {
            if (stillHere()) { setMessages(before); setHistoryFailed(true); }
          }
        } else setMessages(before);
      }
    } finally {
      if (stillHere()) {
        busy.current = false;
        setIsSending(false);
        setActiveMessageId(null);
        notifyConversationsChanged();
      }
    }
  };

  return (
    <div className="relative flex h-full min-h-0 w-full overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">

        {historyLoading ?
          <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            Loading conversation…
          </div>
          : messages.length ?
            <div className="min-h-0 flex-1">
              <ConversationMessages messages={messages} isSending={isSending} activeMessageId={activeMessageId} />
            </div>
            :
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-10 sm:px-6">
              <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">A little room to think</p>
              <h1 className="max-w-md text-3xl leading-tight font-medium tracking-tight sm:text-4xl">What are we<br />working on?</h1>
              <p className="mt-4 max-w-sm text-sm leading-6 text-muted-foreground">An idea to explore, a problem to untangle,<br className="hidden sm:block" /> or something you want to make.</p>
              <div className="mt-8 flex flex-wrap gap-2">
                {["Explain a concept", "Help me write", "Think through an idea"].map(prompt =>
                  <Button key={prompt} variant="outline" disabled={historyFailed}
                    onClick={() => { setDraft(prompt + ": "); document.getElementById("chat-message")?.focus(); }}
                    className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                  >
                    {prompt}
                    <ChevronRight className="size-3" />
                  </Button>
                )}
              </div>
            </div>}
        {error &&
          <div
            role="alert"
            className="mx-auto flex w-full max-w-3xl items-start gap-2 px-6 py-2 text-xs leading-5 text-destructive"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="flex-1">{error}</span>
            {historyFailed &&
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setHistoryRevision(value => value + 1)}
                aria-label="Retry loading conversation"
                className="shrink-0 p-1">
                <RotateCcw className="size-3.5" />
              </Button>
            }
          </div>
        }
        <ConversationComposer
          files={files}
          onFilesChange={setFiles}
          value={draft}
          onChange={setDraft}
          onSend={() => void sendMessage()}
          disabled={isSending || historyLoading || historyFailed || savingModel || !canSend}
          isSending={isSending}
          modelSelector={<ModelPicker
            catalog={catalog} selection={current}
            disabled={isSending || historyLoading || historyFailed || savingModel}
            loading={catalogLoading} error={catalogError} onSelect={selectModel}
            onRefresh={() => { setCatalogLoading(true); setCatalogError(""); setCatalogRevision(value => value + 1); }}
          />} />
      </div>

    </div>
  );
}
