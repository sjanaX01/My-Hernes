"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ChatSection from "./chat_section";
import ChatInputSection from "./chat_input";
import type { ChatInputPayload } from "./chat_input";

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/$/, "");
const SESSION_STORAGE_KEY = "myhernes.sessionId";

type ChatMessage = { id: string; role: "user" | "assistant"; content: string };
type ChatUIProps = { activeSessionId?: string | null };

export default function ChatUI({ activeSessionId = null }: ChatUIProps) {
  const router = useRouter();
  const [sessionId, setSessionId] = useState<string | null>(activeSessionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");
  const [sessionProviderId, setSessionProviderId] = useState<string | null>(
    null,
  );
  const [sessionModel, setSessionModel] = useState<string | null>(null);
  const skipLoadRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setIsHistoryLoading(true);
      setError("");

      const savedSessionId = activeSessionId;
      if (!savedSessionId) {
        setSessionId(null);
        setMessages([]);
        setSessionProviderId(null);
        setSessionModel(null);
        setIsHistoryLoading(false);
        return;
      }

      setSessionId(savedSessionId);
      try {
        const response = await fetch(
          `${API_BASE_URL}/v1/sessions/${savedSessionId}`,
        );
        if (!response.ok) {
          throw new Error(`Could not load conversation (${response.status}).`);
        }

        const data = await response.json();
        if (!cancelled) {
          setMessages(Array.isArray(data.messages) ? data.messages : []);
          setSessionProviderId(
            typeof data.provider_id === "string" ? data.provider_id : null,
          );
          setSessionModel(typeof data.model === "string" ? data.model : null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setMessages([]);
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not connect to the chat server.",
          );
        }
      } finally {
        if (!cancelled) setIsHistoryLoading(false);
      }
    }

    loadHistory();
    return () => {
      cancelled = true;
    };
  }, [activeSessionId]);

  const handleSendMessage = async ({
    text,
    provider_id,
    model,
  }: ChatInputPayload) => {
    const message = text?.trim();
    if (!message || isSending || isHistoryLoading) return;

    const aiId = `assistant-${crypto.randomUUID()}`;
    setMessages((prev) => [
      ...prev,
      { id: `user-${crypto.randomUUID()}`, role: "user", content: message },
      { id: aiId, role: "assistant", content: "" }, // empty bubble we will fill
    ]);
    setIsSending(true);
    setError("");

    try {
      const response = await fetch(`${API_BASE_URL}/v1/completion/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: message,
          session_id: sessionId,
          provider_id,
          model_id: model,
        }),
      });

      // errors come back as normal JSON; success is a stream
      if (!response.ok || !response.body) {
        const err = await response.json().catch(() => ({}));
        throw new Error(
          err.detail || `Chat request failed (${response.status}).`,
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const event of events) {
          const line = event.trim();
          if (!line.startsWith("data:")) continue;

          const payload = line.slice(5).trim();
          if (payload === "[DONE]") {
            finished = true;
            break;
          }

          const evt = JSON.parse(payload);

          if (evt.type === "session") {
            skipLoadRef.current = evt.session_id; // must be set BEFORE router.replace
            setSessionId(evt.session_id);
            setSessionProviderId(evt.provider_id || provider_id);
            setSessionModel(evt.model || model);
            window.localStorage.setItem(SESSION_STORAGE_KEY, evt.session_id);
            if (!activeSessionId) {
              router.replace(
                `/?session_id=${encodeURIComponent(evt.session_id)}`,
              );
            }
          } else if (evt.type === "text") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aiId ? { ...m, content: m.content + evt.text } : m,
              ),
            );
          } else if (evt.type === "error") {
            throw new Error(evt.message);
          }
        }
      }
    } catch (sendError) {
      // drop the empty assistant bubble if nothing arrived
      setMessages((prev) =>
        prev.filter((m) => !(m.id === aiId && m.content === "")),
      );
      setError(
        sendError instanceof Error
          ? sendError.message
          : "Could not connect to the chat server.",
      );
    } finally {
      setIsSending(false);
    }
  };


  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {error && (
        <div
          role="alert"
          className="mx-auto w-full max-w-3xl px-4 pt-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {isHistoryLoading ? (
          <div className="mx-auto max-w-4xl p-4 text-sm text-neutral-400">
            Loading conversation…
          </div>
        ) : (
          <ChatSection messages={messages} isSending={isSending} />
        )}
      </div>
      <div className="w-full shrink-0">
        <ChatInputSection
          onSend={handleSendMessage}
          disabled={isSending || isHistoryLoading}
          initialProviderId={sessionProviderId}
          initialModel={sessionModel}
        />
      </div>
    </div>
  );
}
