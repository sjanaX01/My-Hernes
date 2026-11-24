"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Layers, LoaderCircle, RotateCcw } from "lucide-react";
import {
  branchSession, compactSession, conversationUrl, createSession, fetchProviders, fetchSession,
  InterruptedTurnError, openPrimarySession, saveSessionModel, streamCompletion,
  type ChatMessage, type ModelSelection, type ProvidersResponse, type SessionPointer, type TerminalApproval,
} from "@/lib/api";
import { applyLiveChatEvent, mergeSavedTurn, type LiveChatTurn } from "@/lib/chat-state";
import ConversationMessages from "@/components/conversation/conversation-messages";
import ConversationComposer from "@/components/conversation/conversation-composer";
import { TerminalApprovalDialog } from "@/components/conversation/terminal-approval-dialog";
import { useConversationAgents } from "@/components/conversation/conversation-workspace";
import ModelPicker from "@/components/models/model-picker";
import { Button } from "@/components/ui/button";
import { prepareUserContent, type AttachmentFile } from "@/lib/user-content";


function legacyModelSelection(catalog: ProvidersResponse | null): ModelSelection | null {
  if (!catalog) return null;
  const providers = catalog.providers.filter(provider => provider.configured && provider.models.length);
  try {
    const saved = JSON.parse(localStorage.getItem("myhernes.default-model") || "null");
    const provider = providers.find(item => item.provider_id === saved?.provider_id);
    if (provider?.models.some(model => model.id === saved.model)) {
      return { provider_id: provider.provider_id, model: saved.model };
    }
  } catch {
    // Fall back to the server's model when browser storage is unavailable.
  }
  const provider = providers.find(item => item.provider_id === catalog.default_provider_id) ?? providers[0];
  if (!provider) return null;
  const model = provider.models.find(item => item.id === catalog.default_model) ?? provider.models[0];
  return { provider_id: provider.provider_id, model: model.id };
}

function getChatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Could not connect to the chat server.";
}
function notifyConversationsChanged() {
  window.dispatchEvent(new Event("myhernes:sessions-changed"));
}

export default function ConversationChat({ activeSessionId = null, draftAgentId = null }: {
  activeSessionId?: string | null;
  draftAgentId?: string | null;
}) {
  const router = useRouter();
  const { agents, defaultAgentId, builtInAgentId, legacyApi, loading: agentsLoading } = useConversationAgents();
  const primaryAgentId = !activeSessionId && !legacyApi ? draftAgentId ?? defaultAgentId : null;
  const [sessionAgentId, setSessionAgentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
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
  const [liveTurn, setLiveTurn] = useState<LiveChatTurn | null>(null);
  const [terminalApprovals, setTerminalApprovals] = useState<(TerminalApproval & { agentName: string })[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sessionAction, setSessionAction] = useState(false);
  const [loadedSessionId, setLoadedSessionId] = useState<string | null>(activeSessionId);
  const sessionId = useRef<string | null>(activeSessionId);
  const skipHistory = useRef<string | null>(null);
  const ongoingTurns = useRef(new Map<string | null, AbortController>());
  const modelAbort = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);
  const busy = useRef(false);
  const pendingSend = useRef<{ id: string; signature: string } | null>(null);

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
    modelAbort.current?.abort();
    requestVersion.current += 1;
    sessionId.current = activeSessionId;
    setLoadedSessionId(null);
    pendingSend.current = null;
    busy.current = false;
    setSessionAgentId(null);
    setIsSending(ongoingTurns.current.has(activeSessionId));
    setSavingModel(false);
    setSessionAction(false);
    setLiveTurn(null);
    setMessages([]);
    setDraft("");
    setFiles([]);
    setSelection(null);
    setError("");
    setNotice("");
    setHistoryFailed(false);
    setHistoryLoading(Boolean(activeSessionId || primaryAgentId));
    const opening = activeSessionId ? fetchSession(activeSessionId, controller.signal)
      : primaryAgentId ? openPrimarySession(primaryAgentId, controller.signal) : null;
    if (opening) {
      const alreadyRunning = new Map(ongoingTurns.current);
      opening.then(async history => {
        if (controller.signal.aborted) return;
        const id = history.session_id;
        sessionId.current = id;
        if (alreadyRunning.has(id) && !ongoingTurns.current.has(id)) {
          history = await fetchSession(id, controller.signal);
        }
        if (controller.signal.aborted) return;
        setMessages(history.messages);
        setLoadedSessionId(id);
        setIsSending(ongoingTurns.current.has(id));
        setSessionAgentId(history.agent_id ?? null);
        setSelection(history.model_override === false ? null : { provider_id: history.provider_id, model: history.model });
      }).catch(error => {
        if (!controller.signal.aborted) { setError(getChatErrorMessage(error)); setHistoryFailed(true); }
      }).finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    }
    return () => controller.abort();
  }, [activeSessionId, primaryAgentId, historyRevision]);

  useEffect(() => {
    const turns = ongoingTurns.current;
    return () => {
      requestVersion.current += 1;
      for (const controller of turns.values()) controller.abort();
      turns.clear();
      modelAbort.current?.abort();
    };
  }, []);

  const requestedAgentId = activeSessionId ? sessionAgentId ?? builtInAgentId : draftAgentId ?? defaultAgentId;
  const agent = agents.find(item => item.id === requestedAgentId);
  const agentModel = agent ? { provider_id: agent.provider, model: agent.model } : null;
  const current = selection ?? agentModel ?? (legacyApi ? legacyModelSelection(catalog) : null);
  const provider = catalog?.providers.find(provider => provider.provider_id === current?.provider_id);
  const model = provider?.models.find(model => model.id === current?.model);
  const agentUnavailable = !historyLoading && !agent && (!legacyApi || Boolean(requestedAgentId));
  const canSend = Boolean(!agentUnavailable && provider?.configured && model && !catalogLoading && !catalogError && !historyFailed);
  const availabilityError = agentUnavailable
    ? (agentsLoading ? "Loading agent…" : "This agent could not be loaded.")
    : !catalogLoading && !catalogError && !historyLoading && !historyFailed && !canSend
      ? "Choose a model from a connected provider to send messages."
      : "";

  async function changeSession(action: () => Promise<SessionPointer>) {
    if (busy.current || savingModel || historyLoading) return;
    busy.current = true;
    const version = requestVersion.current;
    setSessionAction(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      notifyConversationsChanged();
      if (version === requestVersion.current) router.push(conversationUrl(result.agent_id, result.session_id));
    } catch (reason) {
      if (version === requestVersion.current) setError(getChatErrorMessage(reason));
    } finally {
      if (version === requestVersion.current) {
        busy.current = false;
        setSessionAction(false);
      }
    }
  }

  async function compactCurrent() {
    const id = sessionId.current;
    if (!id || ongoingTurns.current.has(id) || busy.current || savingModel || historyLoading || historyFailed) return;
    busy.current = true;
    const version = requestVersion.current;
    setSessionAction(true);
    setError("");
    setNotice("Compacting context…");
    try {
      const result = await compactSession(id);
      if (version === requestVersion.current) {
        setNotice(result.compacted ? "Context compacted." : "No additional history to compact.");
        setDraft(value => value.trim() === "/compact" ? "" : value);
      }
    } catch (reason) {
      if (version === requestVersion.current) { setError(getChatErrorMessage(reason)); setNotice(""); }
    } finally {
      if (version === requestVersion.current) {
        busy.current = false;
        setSessionAction(false);
      }
    }
  }

  const selectModel = async (next: ModelSelection) => {
    if (busy.current || isSending || savingModel || historyLoading || historyFailed) return false;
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
    if (busy.current || isSending || historyLoading || historyFailed || savingModel) return;
    if (!legacyApi && !files.length && text === "/new" && requestedAgentId) {
      await changeSession(() => createSession(requestedAgentId));
      return;
    }
    if (!legacyApi && !files.length && text === "/compact" && sessionId.current) {
      await compactCurrent();
      return;
    }
    if ((!text && !files.length) || !current || !canSend) return;
    busy.current = true;
    const version = requestVersion.current;
    const controller = new AbortController();
    let sendingId = sessionId.current;
    ongoingTurns.current.set(sendingId, controller);
    setIsSending(true);
    setError("");
    setNotice("");
    let completed = false;
    let needsHistory = false;
    const stillHere = () => !controller.signal.aborted && version === requestVersion.current;
    try {
      const content = await prepareUserContent(text, files.map(item => item.file));
      if (!stillHere()) return;
      const agentId = requestedAgentId ?? undefined;
      const override = legacyApi ? current : selection;
      const signature = JSON.stringify([agentId, override, content]);
      const id = pendingSend.current?.signature === signature ? pendingSend.current.id : crypto.randomUUID();
      pendingSend.current = { id, signature };
      const showLive = !messages.some(message => message.id === id);
      let turn: LiveChatTurn = {
        activeMessageId: null,
        messages: [{ id, role: "user", content: text, parts: content.map(part =>
          part.type === "text" ? part : { type: part.type, filename: part.filename, mime_type: part.mime_type }) }],
      };
      if (showLive) setLiveTurn(turn);
      setDraft("");
      setFiles([]);
      await streamCompletion({
        id, content, session_id: sendingId, agent_id: agentId,
        ...(override && { provider_id: override.provider_id, model_id: override.model }),
      }, event => {
        if (event.type === "session" && sendingId !== event.data.session_id) {
          ongoingTurns.current.delete(sendingId);
          sendingId = event.data.session_id;
          ongoingTurns.current.set(sendingId, controller);
        }
        if (controller.signal.aborted) return;
        if (event.type === "terminal_approval") {
          const approval = { ...event.data, agentName: agent?.name ?? "The agent" };
          setTerminalApprovals(current => [...current, approval]);
          return;
        }
        if (event.type === "tool_end" && event.data.name === "terminal") {
          const session = sendingId;
          setTerminalApprovals(current => current.filter(approval => approval.session_id !== session));
        }
        if (!stillHere()) return;
        if (event.type === "session") {
          sessionId.current = event.data.session_id;
          setLoadedSessionId(event.data.session_id);
          setSessionAgentId(event.data.agent_id ?? null);
          setSelection(event.data.model_override === false ? null : {
            provider_id: event.data.provider_id, model: event.data.model,
          });
          if (!activeSessionId && !primaryAgentId) {
            skipHistory.current = event.data.session_id;
            window.history.replaceState(null, "", conversationUrl(event.data.agent_id, event.data.session_id));
          }
          notifyConversationsChanged();
        } else if (event.type === "step_limit") {
          needsHistory = true;
          setError("The agent reached its tool step limit.");
        } else if (event.type === "turn_complete") {
          completed = true;
          pendingSend.current = null;
          const saved = turn.messages;
          setMessages(previous => mergeSavedTurn(previous, saved));
          setLiveTurn(null);
        } else {
          const next = applyLiveChatEvent(turn, event);
          if (showLive && next !== turn) setLiveTurn(next);
          turn = next;
        }
      }, controller.signal);
      // The step-limit notice is written to history outside the provider rounds.
      if (needsHistory && stillHere() && sessionId.current) {
        const history = await fetchSession(sessionId.current, controller.signal);
        if (stillHere()) setMessages(history.messages);
      }
    } catch (error) {
      if (stillHere()) {
        setError(getChatErrorMessage(error));
        setLiveTurn(null);
        if (error instanceof InterruptedTurnError) pendingSend.current = null;
        if (!completed) { setDraft(text); setFiles(files); }
        // The Python turn is transactional; reconcile partial UI with saved history.
        if (sessionId.current) {
          try {
            const history = await fetchSession(sessionId.current, controller.signal);
            if (stillHere()) setMessages(history.messages);
          } catch {
            if (stillHere()) setHistoryFailed(true);
          }
        }
      }
    } finally {
      if (ongoingTurns.current.get(sendingId) === controller) ongoingTurns.current.delete(sendingId);
      if (!controller.signal.aborted) setTerminalApprovals(current => current.filter(approval => approval.session_id !== sendingId));
      if (stillHere()) {
        busy.current = false;
        setIsSending(false);
        setLiveTurn(null);
      } else if (!controller.signal.aborted && sendingId && sessionId.current === sendingId) {
        const currentVersion = requestVersion.current;
        try {
          const history = await fetchSession(sendingId);
          if (currentVersion === requestVersion.current) setMessages(history.messages);
        } catch (reason) {
          if (currentVersion === requestVersion.current) {
            setError(getChatErrorMessage(reason));
            setHistoryFailed(true);
          }
        } finally {
          if (currentVersion === requestVersion.current) setIsSending(false);
        }
      }
      notifyConversationsChanged();
    }
  };

  const commandAvailable = !legacyApi && !files.length && (
    draft.trim() === "/new" && Boolean(requestedAgentId) || draft.trim() === "/compact" && Boolean(loadedSessionId)
  );
  const controllingSession = Boolean(loadedSessionId && !legacyApi);
  const terminalApproval = terminalApprovals[0];

  return (
    <div className="relative flex h-full min-h-0 w-full overflow-hidden">
      {terminalApproval && (
        <TerminalApprovalDialog key={terminalApproval.approval_id} approval={terminalApproval} agentName={terminalApproval.agentName}
          onResolved={() => setTerminalApprovals(current => current.filter(item => item.approval_id !== terminalApproval.approval_id))} />
      )}
      <div className="flex min-w-0 flex-1 flex-col">

        {historyLoading ?
          <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            Loading conversation…
          </div>
          : messages.length || liveTurn ?
            <div className="min-h-0 flex-1">
              <ConversationMessages messages={messages} liveTurn={liveTurn} isSending={isSending} assistant={agent}
                branchDisabled={isSending || sessionAction || savingModel || historyFailed}
                onBranch={controllingSession ? messageId => {
                  const id = sessionId.current;
                  if (id) void changeSession(() => branchSession(id, messageId));
                } : undefined} />
            </div>
            :
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-6 sm:px-6">
                Start Conversation
              </div>
            </div>}
        {error &&
          <div
            role="alert"
            className="mx-auto flex w-full items-start gap-2 px-6 py-2 text-xs leading-5 text-destructive"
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
        {(notice || availabilityError) && <p role="status" className="mx-auto w-full max-w-4xl px-4 pt-2 text-xs text-muted-foreground sm:px-6">{notice || availabilityError}</p>}
        <ConversationComposer
          files={files}
          onFilesChange={setFiles}
          value={draft}
          onChange={setDraft}
          onSend={() => void sendMessage()}
          disabled={historyLoading || historyFailed || sessionAction}
          sendDisabled={savingModel || (!canSend && !commandAvailable)}
          isSending={isSending}
          modelSelector={<ModelPicker
            catalog={catalog} selection={current}
            disabled={isSending || historyLoading || historyFailed || savingModel || sessionAction}
            loading={catalogLoading} error={catalogError} onSelect={selectModel}
            onRefresh={() => { setCatalogLoading(true); setCatalogError(""); setCatalogRevision(value => value + 1); }}
          />}
          contextAction={controllingSession && messages.length > 0 && <Button type="button" variant="ghost" size="icon-sm"
            aria-label="Compact context" title="Compact context (/compact)"
            disabled={isSending || sessionAction || savingModel || historyFailed} onClick={() => void compactCurrent()}>
            <Layers className="size-4" />
          </Button>} />
      </div>
    </div>
  );
}
