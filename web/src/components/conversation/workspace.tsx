"use client";

import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { AgentEditorDialog } from "@/components/agents/agent-editor-dialog";
import { fetchAgentRegistry, type Agent } from "@/lib/api";

type ConversationSelection = { agentId: string | null; sessionId: string | null };

type AgentCollection = {
  agents: Agent[];
  activeAgent: Agent | null;
  builtInAgentId: string | null;
  conversation: ConversationSelection;
  setConversation: Dispatch<SetStateAction<ConversationSelection>>;
  loading: boolean;
  error: string;
  reload: () => void;
  edit: (agent?: Agent) => void;
};

const AgentContext = createContext<AgentCollection | null>(null);

export function AgentWorkspace({ children }: { children: ReactNode }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [defaultAgentId, setDefaultAgentId] = useState<string | null>(null);
  const [builtInAgentId, setBuiltInAgentId] = useState<string | null>(null);
  const [conversation, setConversation] = useState<ConversationSelection>({ agentId: null, sessionId: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<{ agent?: Agent } | null>(null);
  const activeAgent = agents.find(agent => agent.id === (conversation.agentId ?? defaultAgentId)) ?? null;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener("myhernes:default-agent-changed", refresh);
    window.addEventListener("myhernes:agent-profile-changed", refresh);
    fetchAgentRegistry(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setAgents(result.agents);
      setDefaultAgentId(result.default_agent_id);
      setBuiltInAgentId(result.built_in_agent_id);
      setError("");
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load agents.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => {
      controller.abort();
      window.removeEventListener("myhernes:default-agent-changed", refresh);
      window.removeEventListener("myhernes:agent-profile-changed", refresh);
    };
  }, [revision]);

  function reload() {
    setLoading(true);
    setError("");
    setRevision(value => value + 1);
  }

  function saved(agent: Agent) {
    setAgents(current => current.some(item => item.id === agent.id)
      ? current.map(item => item.id === agent.id ? agent : item)
      : [...current, agent]);
    setEditor(null);
  }

  return (
    <AgentContext.Provider value={{ agents, activeAgent, builtInAgentId, conversation, setConversation, loading, error, reload, edit: agent => setEditor({ agent }) }}>
      {children}
      {editor &&
        <AgentEditorDialog
          open
          agent={editor.agent}
          onSaved={saved}
          onOpenChange={open => { if (!open) setEditor(null); }}
        />}
    </AgentContext.Provider>
  );
}

export function useConversationAgents() {
  const allAgents = useContext(AgentContext);
  if (!allAgents) throw new Error("ConversationWorkspace is missing.");
  return allAgents;
}
