"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, Layers, LoaderCircle, RotateCcw } from "lucide-react";
import {
  branchSession,
  createSession,
  fetchSession,
  openPrimarySession,
  saveSessionModel,
  streamCompletion,
  type ChatMessage, type ModelSelection, type SessionPointer, type TerminalApproval,
} from "@/lib/api";
import { applyLiveChatEvent, mergeSavedTurn, type LiveChatTurn } from "@/lib/chat-state";
import ConversationMessages from "@/components/conversation/messages";
import { TerminalApprovalDialog } from "@/components/conversation/approval-dialog";
import { useConversationAgents } from "@/components/conversation/workspace";
import ModelPicker from "@/components/models/model-picker";
import { Button } from "@/components/ui/button";
import { prepareUserContent, type AttachmentFile } from "@/lib/user-content";
import ChatComposer from "@/components/conversation/chat-composer";



function notifyConversationsChanged() {
  window.dispatchEvent(new Event("myhernes:sessions-changed"));
}


export default function ChatInterface() {
  const { activeAgent, conversation, setConversation, loading: agentsLoading } = useConversationAgents();
  const activeSessionId = conversation.sessionId;
  const primaryAgentId = activeSessionId ? null : activeAgent?.id ?? null;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<AttachmentFile[]>([]);
  const [activeModel, setActiveModel] = useState<ModelSelection | null>(null);

  const [historyLoading, setHistoryLoading] = useState(Boolean(activeSessionId || primaryAgentId));
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [isSending, setIsSending] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [liveTurn, setLiveTurn] = useState<LiveChatTurn | null>(null);
  const [terminalApprovals, setTerminalApprovals] = useState<(TerminalApproval & { agentName: string })[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sessionAction, setSessionAction] = useState(false);
  const [loadedSessionId, setLoadedSessionId] = useState<string | null>(null);
  const sessionId = useRef<string | null>(activeSessionId);
  const ongoingTurns = useRef(new Map<string | null, AbortController>());
  const modelAbort = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const pendingSend = useRef<{ id: string; signature: string } | null>(null);

  const historyKey = JSON.stringify([activeSessionId, primaryAgentId, historyRevision]);
  const [previousHistoryKey, setPreviousHistoryKey] = useState(historyKey);
  if (historyKey !== previousHistoryKey) {
    setPreviousHistoryKey(historyKey);
    setLoadedSessionId(null);
    setIsSending(false);
    setSavingModel(false);
    setSessionAction(false);
    setLiveTurn(null);
    setMessages([]);
    setDraft("");
    setFiles([]);
    setActiveModel(null);
    setError("");
    setNotice("");
    setHistoryFailed(false);
    setHistoryLoading(Boolean(activeSessionId || primaryAgentId));
  }


  // Fetch old messages
  useEffect(() => {
    const controller = new AbortController();
    modelAbort.current?.abort();
    sessionId.current = activeSessionId;
    pendingSend.current = null;
    busy.current = false;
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
        setActiveModel(history.model_override === false ? null : {
          provider_id: history.provider_id,
          model: history.model,
        });
      }).catch(error => {
        if (!controller.signal.aborted) {
          setHistoryFailed(true);
        }
      }).finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    }
    return () => controller.abort();
  }, [activeSessionId, primaryAgentId, historyRevision]);

  useEffect(() => {
    const turns = ongoingTurns.current;
    return () => {
      for (const controller of turns.values()) controller.abort();
      turns.clear();
      modelAbort.current?.abort();
    };
  }, []);

  const agentModel = activeAgent ? { provider_id: activeAgent.provider, model: activeAgent.model } : null;
  const currentModel = activeModel ?? agentModel;
  const agentUnavailable = !historyLoading && !activeAgent;


  async function changeSession(action: () => Promise<SessionPointer>) {
    if (busy.current || savingModel || historyLoading) return;
    busy.current = true;
    setSessionAction(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      notifyConversationsChanged();
    } catch (reason) {
    }
  }


  const selectModel = async (next: ModelSelection) => {
    if (busy.current || isSending || savingModel || historyLoading || historyFailed) return false;
    const controller = new AbortController();
    modelAbort.current = controller;
    setSavingModel(true);
    setError("");
    try {
      if (sessionId.current) await saveSessionModel(sessionId.current, next, controller.signal);
      if (controller.signal.aborted) return false;
      setActiveModel(next);
      notifyConversationsChanged();
      return true;
    } catch {
      return false;
    } finally {
      if (!controller.signal.aborted) setSavingModel(false);
    }
  };

  const sendMessage = async () => {
    const text = draft.trim();
    if (busy.current || isSending || historyLoading || historyFailed || savingModel) return;
    if (!files.length && text === "/new" && activeAgent) {
      await changeSession(() => createSession(activeAgent.id));
      return;
    }
    if (!files.length && text === "/compact" && sessionId.current) {
      return;
    }
    if ((!text && !files.length) || !currentModel) return;
    busy.current = true;
    const controller = new AbortController();
    let sendingId = sessionId.current;
    ongoingTurns.current.set(sendingId, controller);
    setIsSending(true);
    setError("");
    setNotice("");
    let completed = false;
    let needsHistory = false;
    try {
      const content = await prepareUserContent(text, files.map(item => item.file));
      const agentId = activeAgent?.id;
      const override = activeModel;
      const signature = JSON.stringify([agentId, override, content]);
      const id = pendingSend.current?.signature === signature ? pendingSend.current.id : crypto.randomUUID();
      pendingSend.current = { id, signature };
      const showLive = !messages.some(message => message.id === id);
      let turn: LiveChatTurn = {
        activeMessageId: null,
        messages: [{
          id, role: "user", content: text, parts: content.map(part =>
            part.type === "text" ? part : { type: part.type, filename: part.filename, mime_type: part.mime_type })
        }],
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
          const approval = { ...event.data, agentName: activeAgent?.name ?? "The agent" };
          setTerminalApprovals(current => [...current, approval]);
          return;
        }
        if (event.type === "tool_end" && event.data.name === "terminal") {
          const session = sendingId;
          setTerminalApprovals(current => current.filter(approval => approval.session_id !== session));
        }
        if (event.type === "session") {
          sessionId.current = event.data.session_id;
          setLoadedSessionId(event.data.session_id);
          setActiveModel(event.data.model_override === false ? null : {
            provider_id: event.data.provider_id, model: event.data.model,
          });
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

    } catch (error) {

    } finally {
      if (ongoingTurns.current.get(sendingId) === controller) ongoingTurns.current.delete(sendingId);
      if (!controller.signal.aborted) setTerminalApprovals(current => current.filter(approval => approval.session_id !== sendingId));

      notifyConversationsChanged();
    }
  };


  const commandAvailable = !files.length && (
    draft.trim() === "/new" && Boolean(activeAgent) || draft.trim() === "/compact" && Boolean(loadedSessionId)
  );
  const controllingSession = Boolean(loadedSessionId);
  const terminalApproval = terminalApprovals[0];

  return (
    <div className="relative flex h-full min-h-0 w-full overflow-hidden">
      {terminalApproval &&
        <TerminalApprovalDialog
          key={terminalApproval.approval_id}
          approval={terminalApproval}
          agentName={terminalApproval.agentName}
          onResolved={() =>
            setTerminalApprovals(items =>
              items.filter(
                item => item.approval_id !== terminalApproval.approval_id
              )
            )
          }
        />
      }
      <div className="flex min-w-0 flex-1 flex-col">
        {historyLoading ?
          <div
            role="status"
            className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
          >
            <LoaderCircle className="size-4 animate-spin" />
            Loading conversation…
          </div>
          : messages.length || liveTurn ?
            <div className="min-h-0 flex-1">
              <ConversationMessages
                messages={messages}
                liveTurn={liveTurn}
                isSending={isSending}
                assistant={activeAgent ?? undefined}
                branchDisabled={isSending || sessionAction || savingModel || historyFailed}
                onBranch={controllingSession ? messageId => {
                  const id = sessionId.current;
                  if (id) void changeSession(() => branchSession(id, messageId));
                } : undefined}
              />
            </div>
            :
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-6 sm:px-6">
                <h1 className="text-2xl font-semibold tracking-tight">{activeAgent ? `Chat with ${activeAgent.name}` : "New conversation"}</h1>
                {activeAgent?.description && <p className="mt-2 text-sm text-muted-foreground">{activeAgent.description}</p>}
              </div>
            </div>
        }
        <ChatComposer
          files={files}
          onFilesChange={setFiles}
          value={draft}
          onChange={setDraft}
          onSend={() => void sendMessage()}
          onNewConversation={activeAgent && !savingModel
            ? () => void changeSession(() => createSession(activeAgent.id))
            : undefined}
          disabled={agentsLoading || historyLoading || historyFailed || sessionAction || Boolean(primaryAgentId && !loadedSessionId)}
          sendDisabled={savingModel || (!commandAvailable)}
          isSending={isSending}
          modelSelector={
            <ModelPicker
              selection={currentModel}
              disabled={isSending || historyLoading || historyFailed || savingModel || sessionAction}
              onSelect={(provider, model) => selectModel({ provider_id: provider.provider_id, model: model.id })}
            />
          }
        />
      </div>
    </div>
  );
}
