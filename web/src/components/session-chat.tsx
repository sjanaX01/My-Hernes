"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import ChatUI from "@/components/chatui";

export default function SessionChat() {
  const searchParams = useSearchParams();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const reset = () => setRevision(value => value + 1);
    window.addEventListener("myhernes:new-chat", reset);
    return () => window.removeEventListener("myhernes:new-chat", reset);
  }, []);
  return <ChatUI key={revision} activeSessionId={searchParams.get("session_id")} />;
}
