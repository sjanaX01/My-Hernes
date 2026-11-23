"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PanelRight } from "lucide-react";
import { useConversationAgents } from "@/components/conversation/conversation-workspace";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { fetchSession, type SessionHistory } from "@/lib/api";

function ConversationDetails() {
  const search = useSearchParams();
  const { agents } = useConversationAgents();
  const sessionId = search?.get("session_id");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ id: string; history?: SessionHistory; error?: string } | null>(null);
  const current = sessionId && result?.id === sessionId ? result : null;
  const agent = agents.find(item => item.id === (current?.history?.agent_id ?? search?.get("agent_id")));

  useEffect(() => {
    if (!open || !sessionId) return;
    const controller = new AbortController();
    fetchSession(sessionId, controller.signal).then(history => {
      if (!controller.signal.aborted) setResult({ id: sessionId, history });
    }).catch(reason => {
      if (!controller.signal.aborted) setResult({ id: sessionId, error: reason instanceof Error ? reason.message : "Could not load details." });
    });
    return () => controller.abort();
  }, [open, sessionId]);

  return (
    <Sheet open={open} onOpenChange={next => { setOpen(next); if (!next) setResult(null); }}>
      <SheetTrigger aria-label="Conversation details" title="Conversation details"
        render={<Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" />}>
        <PanelRight aria-hidden="true" />
      </SheetTrigger>
      <SheetContent side="right">
        <SheetHeader><SheetTitle>Conversation details</SheetTitle><SheetDescription>Details for the current chat.</SheetDescription></SheetHeader>
        {current?.error ? <p role="alert" className="px-4 text-sm text-destructive">{current.error}</p> :
          sessionId && !current ? <p role="status" className="px-4 text-sm text-muted-foreground">Loading details…</p> :
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 px-4 text-sm">
              <dt className="text-muted-foreground">Title</dt><dd>{current?.history?.name ?? "New chat"}</dd>
              <dt className="text-muted-foreground">Bot</dt><dd>{agent?.name ?? "MyHernes"}</dd>
              {current?.history?.model && <><dt className="text-muted-foreground">Model</dt><dd className="break-all">{current.history.model}</dd></>}
              {current?.history && <><dt className="text-muted-foreground">Messages</dt><dd>{current.history.messages.length}</dd></>}
            </dl>}
      </SheetContent>
    </Sheet>
  );
}

export function ConversationHeaderActions() {
  return (
    <div className="shrink-0 pr-1 sm:pr-2">
      <ConversationDetails />
    </div>
  );
}
