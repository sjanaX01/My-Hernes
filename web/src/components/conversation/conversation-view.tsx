"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import ConversationChat from "@/components/conversation/conversation-chat";

export function ConversationView() {
  const searchParams = useSearchParams();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const reset = () => setRevision(value => value + 1);
    window.addEventListener("myhernes:new-chat", reset);
    return () => window.removeEventListener("myhernes:new-chat", reset);
  }, []);

  return <ConversationChat key={revision} activeSessionId={searchParams?.get("session_id") ?? null} draftAgentId={searchParams?.get("agent_id") ?? null} />;
}
