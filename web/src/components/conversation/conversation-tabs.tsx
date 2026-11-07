"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import ConversationChat from "@/components/conversation/conversation-chat";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Plus, X } from "lucide-react";

export default function ConversationTabs() {
  const [tabs, setTabs] = useState<ConversationTabState[]>([
    { id: "tab-1", title: "New Tab" },
  ]);

  const [activeTabId, setActiveTabId] = useState("tab-1");

  const addConversationTab = () => {
    const id = crypto.randomUUID();
    setTabs((prev) => [
      ...prev,
      { id, title: "New Tab " },
    ]);

    setActiveTabId(id);
  };

  const closeConversationTab = (id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const updated = tabs.filter((tab) => tab.id !== id);

    setTabs(updated);

    if (activeTabId === id) {
      const nextTab =
        updated[Math.min(index, updated.length - 1)];

      setActiveTabId(nextTab?.id ?? "");
    }
  };
  return (
    <Tabs className="relative flex h-full min-h-0 w-full flex-col overflow-hidden" value={activeTabId} onValueChange={setActiveTabId}>
      <header className="flex w-full h-16 shrink-0 items-center justify-between gap-3 border-b border-border/60 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <SidebarTrigger className="-ml-1 shrink-0" />
          <div className="flex w-full items-center gap-2 px-2">
            <TabsList className="h-auto min-w-0 flex-1 justify-start gap-1 overflow-x-auto bg-transparent">
              {tabs.map((tab) => (
                <TabsTrigger
                  key={tab.id}
                  value={tab.id}
                  className="group flex shrink-0 items-center gap-2 px-3"
                >
                  <span className="max-w-32 truncate">
                    {tab.title}
                  </span>

                  <span
                    role="button"
                    aria-label={`Close ${tab.title}`}
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeConversationTab(tab.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        closeConversationTab(tab.id);
                      }
                    }}
                    className="rounded-sm p-0.5 hover:bg-muted-foreground/20"
                  >
                    <X className="size-3.5" />
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>

            <Button
              variant="ghost"
              size="icon"
              onClick={addConversationTab}
              aria-label="Add new tab"
              className="shrink-0 rounded-sm p-0.5 hover:bg-muted-foreground/20"
            >
              <Plus className="size-3.5" />
            </Button>
          </div>
        </div>
      </header>

      {tabs.map((tab) => (
        <TabsContent key={tab.id} value={tab.id} className="min-h-0 overflow-hidden">
          <ConversationTab />
        </TabsContent>
      ))}
    </Tabs>
  );
}


type ConversationTabState = {
  id: string;
  title: string;
};


function ConversationTab() {
  const searchParams = useSearchParams();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const reset = () => setRevision(value => value + 1);
    window.addEventListener("myhernes:new-chat", reset);
    return () => window.removeEventListener("myhernes:new-chat", reset);
  }, []);

  return <ConversationChat key={revision} activeSessionId={searchParams.get("session_id")} />;
}
