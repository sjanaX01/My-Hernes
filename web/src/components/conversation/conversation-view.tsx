"use client";

import { useSearchParams } from "next/navigation";
import ConversationChat from "@/components/conversation/conversation-chat-interface";

export function ConversationView() {
  const searchParams = useSearchParams();

  return (
    <ConversationChat
      activeSessionId={searchParams?.get("session_id") ?? null}
      draftAgentId={searchParams?.get("agent_id") ?? null}
    />
  )
}
