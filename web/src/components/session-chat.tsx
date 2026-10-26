"use client";

import { useSearchParams } from "next/navigation";
import ChatUI from "@/components/chatui";

export default function SessionChat() {
  const searchParams = useSearchParams();

  return <ChatUI activeSessionId={searchParams.get("session_id")} />;
}
