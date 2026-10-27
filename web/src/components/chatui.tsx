'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import ChatSection from './chat_section';
import ChatInputSection from './chat_input';
import type { ChatInputPayload } from './chat_input';

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');
const SESSION_STORAGE_KEY = 'myhernes.sessionId';

type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string };
type ChatUIProps = { activeSessionId?: string | null };

export default function ChatUI({ activeSessionId = null }: ChatUIProps) {
  const router = useRouter();
  const [sessionId, setSessionId] = useState<string | null>(activeSessionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const [sessionProviderId, setSessionProviderId] = useState<string | null>(null);
  const [sessionModel, setSessionModel] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setIsHistoryLoading(true);
      setError('');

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
        const response = await fetch(`${API_BASE_URL}/v1/sessions/${savedSessionId}`);
        if (!response.ok) {
          throw new Error(`Could not load conversation (${response.status}).`);
        }

        const data = await response.json();
        if (!cancelled) {
          setMessages(Array.isArray(data.messages) ? data.messages : []);
          setSessionProviderId(typeof data.provider_id === 'string' ? data.provider_id : null);
          setSessionModel(typeof data.model === 'string' ? data.model : null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setMessages([]);
          setError(loadError instanceof Error ? loadError.message : 'Could not connect to the chat server.');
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

  const handleSendMessage = async ({ text, provider_id, model }: ChatInputPayload) => {
    const message = text?.trim();
    if (!message || isSending || isHistoryLoading) return;

    const userMsg: ChatMessage = { id: `user-${Date.now()}`, role: 'user', content: message };
    setMessages((previous) => [...previous, userMsg]);
    setIsSending(true);
    setError('');

    try {
      const response = await fetch(`${API_BASE_URL}/v1/completion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: message, session_id: sessionId, provider_id, model_id: model  }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || `Chat request failed (${response.status}).`);
      }
      if (typeof data.content !== 'string' || !data.session_id) {
        throw new Error('The chat server returned an invalid response.');
      }

      setSessionId(data.session_id);
      setSessionProviderId(data.provider_id || provider_id);
      setSessionModel(data.model || model);
      window.localStorage.setItem(SESSION_STORAGE_KEY, data.session_id);
      if (!activeSessionId) {
        router.replace(`/?session_id=${encodeURIComponent(data.session_id)}`);
      }
      setMessages((previous) => [
        ...previous,
        { id: `assistant-${Date.now()}`, role: 'assistant', content: data.content },
      ]);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Could not connect to the chat server.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {error && (
        <div role="alert" className="mx-auto w-full max-w-3xl px-4 pt-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {isHistoryLoading ? (
          <div className="mx-auto max-w-4xl p-4 text-sm text-neutral-400">Loading conversation…</div>
        ) : (
          <ChatSection messages={messages} isSending={isSending} />
        )}
      </div>
      <div className="w-full shrink-0">
        <ChatInputSection onSend={handleSendMessage} disabled={isSending || isHistoryLoading} initialProviderId={sessionProviderId} initialModel={sessionModel} />
      </div>
    </div>
  );
}
