"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AgentEditorDialog } from "@/components/agents/agent-editor-dialog";
import { useSidebar } from "@/components/ui/sidebar";
import { fetchAgents, type Agent } from "@/lib/api";

type AgentCollection = {
  agents: Agent[];
  loading: boolean;
  error: string;
  reload: () => void;
  editAgent: (agent?: Agent) => void;
};

const AgentContext = createContext<AgentCollection | null>(null);

export function ConversationWorkspace({ children }: { children: ReactNode }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<{ agent?: Agent } | null>(null);

  useEffect(() => {
    let controller: AbortController | undefined;
    const load = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      setLoading(true);
      setError("");
      fetchAgents(current.signal).then(result => {
        if (!current.signal.aborted) setAgents(result);
      }).catch(reason => {
        if (!current.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load bots.");
      }).finally(() => {
        if (!current.signal.aborted) setLoading(false);
      });
    };

    load();
    window.addEventListener("myhernes:agents-changed", load);
    return () => {
      controller?.abort();
      window.removeEventListener("myhernes:agents-changed", load);
    };
  }, [revision]);

  return (
    <AgentContext.Provider value={{
      agents, loading, error, reload: () => setRevision(value => value + 1),
      editAgent: agent => setEditor({ agent }),
    }}>
      {children}
      {editor && (
        <AgentEditorDialog
          open
          agent={editor.agent}
          onOpenChange={open => { if (!open) setEditor(null); }}
          onSaved={agent => {
            setAgents(current => current.some(item => item.id === agent.id)
              ? current.map(item => item.id === agent.id ? agent : item)
              : [...current, agent]);
            window.dispatchEvent(new Event("myhernes:agents-changed"));
            setEditor(null);
          }}
        />
      )}
    </AgentContext.Provider>
  );
}

export function useConversationAgents() {
  const agents = useContext(AgentContext);
  if (!agents) throw new Error("ConversationWorkspace is missing.");
  return agents;
}

export function useNewConversation() {
  const router = useRouter();
  const search = useSearchParams();
  const { setOpenMobile } = useSidebar();

  return (agentId?: string) => {
    if (!search?.get("session_id") && search?.get("agent_id") === (agentId ?? null)) {
      window.dispatchEvent(new Event("myhernes:new-chat"));
    } else {
      const href = agentId ? "/?agent_id=" + encodeURIComponent(agentId) : "/";
      router.push(href);
    }
    setOpenMobile(false);
  };
}
