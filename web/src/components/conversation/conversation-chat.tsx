"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, ChevronRight, LoaderCircle, RotateCcw } from "lucide-react";
import {
  fetchProviders, fetchSession, saveSessionModel, streamCompletion, InterruptedTurnError,
  type ChatMessage, type ModelSelection, type ProvidersResponse,
} from "@/lib/api";
import { applyChatEvent } from "@/lib/chat-state";
import ConversationMessages from "@/components/conversation/conversation-messages";
import ConversationComposer from "@/components/conversation/conversation-composer";
import ModelPicker from "@/components/models/model-picker";
import { Button } from "@/components/ui/button";
import { prepareUserContent, type AttachmentFile } from "@/lib/user-content";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import { useConversationAgents } from "@/components/conversation/conversation-workspace";
import { readModelPreference, useDefaultModelPreference, useProfileName } from "@/components/settings/preferences";


function getDefaultModelSelection(catalog: ProvidersResponse | null, preference: string): ModelSelection | null {
  const saved = readModelPreference(preference);
  const available = catalog?.providers.find(item => item.provider_id === saved?.provider_id && item.configured);
  if (saved && available?.models.some(item => item.id === saved.model)) return saved;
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

export default function ConversationChat({ activeSessionId = null, draftAgentId = null }: {
  activeSessionId?: string | null; draftAgentId?: string | null;
}) {
  const { agents, loading: agentsLoading, error: agentsError } = useConversationAgents();
  const defaultModelPreference = useDefaultModelPreference();
  const profileName = useProfileName();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionAgentId, setSessionAgentId] = useState<string | null>(null);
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
  const pendingTurn = useRef<{ signature: string; id: string } | null>(null);

  useEffect(() => {
    const refresh = () => {
      setCatalogLoading(true);
      setCatalogError("");
      setCatalogRevision(value => value + 1);
    };
    window.addEventListener("myhernes:providers-changed", refresh);
    return () => window.removeEventListener("myhernes:providers-changed", refresh);
  }, []);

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
    pendingTurn.current = null;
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
    setSessionAgentId(null);
    setHistoryLoading(Boolean(activeSessionId));
    if (activeSessionId) {
      fetchSession(activeSessionId, controller.signal).then(history => {
        if (controller.signal.aborted) return;
        setMessages(history.messages);
        setSelection({ provider_id: history.provider_id, model: history.model });
        setSessionAgentId(history.agent_id ?? null);
      }).catch(error => {
        if (!controller.signal.aborted) { setError(getChatErrorMessage(error)); setHistoryFailed(true); }
      }).finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    }
    return () => controller.abort();
  }, [activeSessionId, draftAgentId, historyRevision]);

  useEffect(() => () => {
    requestVersion.current += 1;
    abort.current?.abort();
    modelAbort.current?.abort();
  }, []);

  const agentId = activeSessionId ? sessionAgentId : draftAgentId;
  const agent = agents.find(item => item.id === agentId);
  const agentUnavailable = Boolean(agentId && !agent);
  const current = selection ?? (agent
    ? { provider_id: agent.provider, model: agent.model }
    : getDefaultModelSelection(catalog, defaultModelPreference));
  const provider = catalog?.providers.find(provider => provider.provider_id === current?.provider_id);
  const model = provider?.models.find(model => model.id === current?.model);
  const savedAgentModel = agent && current?.provider_id === agent.provider && current.model === agent.model;
  const canSend = Boolean(provider?.configured && (model || savedAgentModel) && !catalogLoading && !catalogError && !historyFailed && !agentUnavailable);
  const availabilityError = agentUnavailable && !agentsLoading
    ? agentsError || "This bot could not be found. Start a new chat or choose another bot."
    : !catalogLoading && !catalogError && !historyLoading && !historyFailed && !canSend && !agentUnavailable
      ? "Choose a model from a connected provider to send messages."
      : "";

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
    const signature = JSON.stringify([text, files.map(item => item.id), current.provider_id, current.model, agentId]);
    const id = pendingTurn.current?.signature === signature ? pendingTurn.current.id : crypto.randomUUID();
    pendingTurn.current = { signature, id };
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
        id, content, session_id: sessionId.current, agent_id: agentId, provider_id: current.provider_id, model_id: current.model,
      }, event => {
        if (!stillHere()) return;
        if (event.type === "session") {
          sessionId.current = event.data.session_id;
          setSessionAgentId(event.data.agent_id ?? agentId);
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
          pendingTurn.current = null;
        }
        setMessages(previous => applyChatEvent(previous, event));
      }, controller.signal);
      if (stillHere() && sessionId.current) {
        const history = await fetchSession(sessionId.current, controller.signal);
        if (stillHere()) setMessages(history.messages);
      }
    } catch (error) {
      if (stillHere()) {
        setError(getChatErrorMessage(error));
        if (error instanceof InterruptedTurnError) pendingTurn.current = null;
        if (!completed) { setDraft(text); setFiles(files); }
        // The Python turn is transactional; reconcile partial UI with saved history.
        if (sessionId.current) {
          try {
            const history = await fetchSession(sessionId.current, controller.signal);
            if (stillHere()) {
              setMessages(history.messages);
              if (history.messages.some(message => message.id === id)) {
                setDraft("");
                setFiles([]);
                pendingTurn.current = null;
              }
            }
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
              <ConversationMessages messages={messages} isSending={isSending} activeMessageId={activeMessageId} agent={agent} />
            </div>
            :
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-6 sm:px-6">
                {agent && <AgentAvatar agent={agent} className="mb-4 size-12" />}
                {profileName && !agent && <p className="mb-3 text-sm text-muted-foreground">Hi, {profileName}</p>}
                <h1 className="max-w-md text-3xl leading-tight font-medium tracking-tight sm:text-4xl">
                  {agent ? "Chat with " + agent.name : "What are we working on?"}
                </h1>
                {agent?.description && <p className="mt-3 max-w-md wrap-break-word text-sm leading-6 text-muted-foreground">{agent.description}</p>}
                <div className="mt-6 flex flex-wrap gap-2">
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
        {availabilityError && <p role="status" className="mx-auto w-full max-w-3xl px-4 pt-2 text-xs text-muted-foreground sm:px-6">{availabilityError}</p>}
        <ConversationComposer
          files={files}
          onFilesChange={setFiles}
          value={draft}
          recipient={agent?.name}
          onChange={setDraft}
          onSend={() => void sendMessage()}
          disabled={historyLoading || historyFailed}
          sendDisabled={savingModel || !canSend}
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
