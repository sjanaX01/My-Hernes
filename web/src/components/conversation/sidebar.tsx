"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import {
  BellDot,
  Bot,
  Copy,
  FolderPlus,
  ListTree,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
  Trash2
} from "lucide-react";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import { useConversationAgents } from "@/components/conversation/workspace";
import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenuSub,
  SidebarMenuSubItem
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from "@/components/ui/context-menu";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel
} from "@/components/ui/alert-dialog";
import {
  createSession,
  deleteAgent,
  deleteSession,
  fetchSessions,
  renameSession,
  type Agent,
  type SessionSummary
} from "@/lib/api";
import { Collapsible, CollapsibleContent } from "../ui/collapsible";

type DeleteTarget = { kind: "bot"; item: Agent } | { kind: "session"; item: SessionSummary };

const botMenuItemClass = "min-h-10 gap-2.5 rounded-lg  text-sm font-medium data-disabled:text-muted-foreground data-disabled:opacity-100 [&_svg]:text-muted-foreground";



function BotLists() {
  const { setOpenMobile } = useSidebar();

  const {
    agents,
    activeAgent,
    builtInAgentId,
    conversation,
    setConversation,
    loading: agentsLoading,
    reload: reloadAgents,
    edit: openBotEditor
  } = useConversationAgents();
  const activeId = conversation.sessionId;

  const pendingAddBot = useRef(false);
  const pendingBotAction = useRef<{ agentId: string; action: () => void } | null>(null);
  const pendingPrimaryClick = useRef<number | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [expandedBots, setExpandedBots] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [renameError, setRenameError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [creating, setCreating] = useState(false);
  const activeSession = sessions.find(session => session.session_id === activeId);
  const primaryActive = !activeId || activeSession?.is_primary === true;
  const searchText = query.trim().toLowerCase();
  const sessionsByBot = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    const agentId = session.agent_id ?? builtInAgentId;
    if (!agentId) continue;
    const botSessions = sessionsByBot.get(agentId) ?? [];
    botSessions.push(session);
    sessionsByBot.set(agentId, botSessions);
  }


  const matchesSearch = (name: string) => name.toLowerCase().includes(searchText);

  function toggleSessions(agentId: string, expanded: boolean) {
    window.clearTimeout(pendingPrimaryClick.current);
    setExpandedBots(current => ({ ...current, [agentId]: !expanded }));
  }

  async function startChat(agent = activeAgent) {
    if (!agent?.id || creating) return;
    setCreating(true);
    setOpenMobile(false);
    try {
      const result = await createSession(agent.id);
      setExpandedBots(current => ({ ...current, [result.agent_id]: true }));
      setConversation(current => current === conversation
        ? { agentId: result.agent_id, sessionId: result.session_id }
        : current);
      window.dispatchEvent(new Event("myhernes:sessions-changed"));
    } catch {
    } finally { setCreating(false); }
  }

  async function confirmDeletion() {
    if (!deleteTarget || deleting) return;
    setDeleting(true); setDeleteError("");
    try {
      if (deleteTarget.kind === "bot") {
        const id = deleteTarget.item.id;
        const result = await deleteAgent(id);
        setConversation(current => (current.agentId ?? activeAgent?.id) === id
          ? { agentId: result.default_agent_id, sessionId: null }
          : current);
        reloadAgents();
      } else {
        const session = deleteTarget.item;
        await deleteSession(session.session_id);
        setSessions(current => current.filter(item => item.session_id !== session.session_id));
        setConversation(current => current.sessionId === session.session_id
          ? { ...current, sessionId: null }
          : current);
        window.dispatchEvent(new Event("myhernes:sessions-changed"));
      }
      setDeleteTarget(null);
    } catch (error) { setDeleteError(error instanceof Error ? error.message : "Could not delete this item."); }
    finally { setDeleting(false); }
  }

  async function saveConversationName(id: string) {
    if (!name.trim()) { setRenameError("Enter a conversation name."); return; }
    setSaving(true); setRenameError("");
    try {
      const result = await renameSession(id, name);
      setSessions(current => current.map(item => item.session_id === id ? { ...item, name: result.name } : item));
      setEditing(null);
      window.dispatchEvent(new Event("myhernes:sessions-changed"));
    } catch (error) { setRenameError(error instanceof Error ? error.message : "Could not rename conversation."); }
    finally { setSaving(false); }
  }


  useEffect(() => {
    let controller: AbortController | undefined;
    const load = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      setFailed(false);
      fetchSessions(current.signal).then(data => {
        if (current.signal.aborted) return;
        setSessions(data.sessions);
      }).catch(() => {
        if (!current.signal.aborted) setFailed(true);
      }).finally(() => { if (!current.signal.aborted) setLoading(false); });
    };
    load();
    window.addEventListener("myhernes:sessions-changed", load);
    window.addEventListener("focus", load);
    return () => {
      controller?.abort();
      window.removeEventListener("myhernes:sessions-changed", load);
      window.removeEventListener("focus", load);
    };
  }, [revision]);

  useEffect(() => () => window.clearTimeout(pendingPrimaryClick.current), []);

  const indivisualSessions = (session: SessionSummary, agentId: string) => (
    <SidebarMenuSubItem key={session.session_id} className="rounded-lg hover:bg-sidebar-accent">
      {editing === session.session_id ? (
        <form className="space-y-1 p-2" onSubmit={event => { event.preventDefault(); void saveConversationName(session.session_id); }}>
          <Input
            autoFocus
            aria-label="Conversation name"
            maxLength={80}
            value={name}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") { setEditing(null); setRenameError(""); } }}

            className="h-7 rounded bg-background px-2 py-1 text-xs text-foreground md:text-xs"
          />
          {renameError && <p role="alert" className="text-xs text-red-700">{renameError}</p>}
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="xs"
              disabled={saving}
              type="submit"
            >
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              type="button"
              onClick={() => { setEditing(null); setRenameError(""); }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className={"flex items-center rounded-lg px-2 " + (activeId === session.session_id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "")}>
          <SidebarMenuButton
            isActive={activeId === session.session_id}
            size="sm"
            className="min-w-0 flex-1 px-3 text-xs"
            aria-current={activeId === session.session_id ? "page" : undefined}
            title={session.name}
            onClick={() => {
              setConversation({ agentId, sessionId: session.session_id });
              setOpenMobile(false);
            }}
          >
            <span className="truncate">{session.name}</span>
          </SidebarMenuButton>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Actions for ${session.name}`}
              className="rounded p-2 hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-sidebar-ring"
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => { setEditing(session.session_id); setName(session.name); setRenameError(""); }}>
                <Pencil />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => { setDeleteError(""); setDeleteTarget({ kind: "session", item: session }); }}><Trash2 /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </SidebarMenuSubItem>
  );

  return (
    <>
      <div className="shrink-0 px-3 pt-3">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search conversations"
              aria-controls="conversation-list"
              placeholder="Search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              className="h-8 bg-sidebar-accent/50 pl-8 md:h-8 rounded-full border-none "
            />
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className=" shrink-0 text-black md:size-8 rounded-full p-2 bg-[#dadada] "
                />}
              aria-label="Create new"
              title="Create new"
            >
              <Plus aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              <DropdownMenuItem disabled={!activeAgent || creating} onClick={() => void startChat()}>
                <Plus aria-hidden="true" />
                New Chat
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { pendingAddBot.current = true; }}>
                <Bot aria-hidden="true" />
                Add bot
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <SidebarGroup aria-label="Bots and conversations" className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-4 scrollbar-none">
        <SidebarGroupLabel className="px-2 pb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          Bots
        </SidebarGroupLabel>
        {agentsLoading && !agents.length &&
          <SidebarGroupContent role="status" className="px-2 py-2 text-xs text-muted-foreground">
            Loading bots…
          </SidebarGroupContent>
        }
        {failed && (
          <Button type="button" variant="ghost" size="sm" className="text-xs text-destructive"
            onClick={() => { setLoading(true); setFailed(false); setRevision(value => value + 1); }}>
            <RefreshCw className="size-3" />Couldn’t load chats. Retry
          </Button>
        )}
        <SidebarGroupContent>
          <SidebarMenu id="conversation-list" aria-busy={loading}>
            {agents.map(agent => {
              const botSessions = sessionsByBot.get(agent.id) ?? [];
              const visibleSessions = botSessions.filter(session => !session.is_primary && matchesSearch(session.name));
              const selected = agent.id === activeAgent?.id;
              const expanded = expandedBots[agent.id] ?? (searchText
                ? visibleSessions.length > 0
                : selected && !primaryActive);
              let latest: SessionSummary | undefined;
              for (const session of botSessions) {
                if (session.last_reply && (!latest || Date.parse(session.last_reply_at ?? session.updated_at)
                  > Date.parse(latest.last_reply_at ?? latest.updated_at))) latest = session;
              }
              const listId = "bot-sessions-" + agent.id;
              const previewId = "bot-preview-" + agent.id;

              return (
                <SidebarMenuItem key={agent.id}>
                  <ContextMenu onOpenChangeComplete={open => {
                    const pending = pendingBotAction.current;
                    if (open || pending?.agentId !== agent.id) return;
                    pendingBotAction.current = null;
                    pending.action();
                  }}>
                    <ContextMenuTrigger
                      className={"flex w-full min-w-0 items-center gap-2 rounded-xl p-2 text-left hover:bg-sidebar-accent/50 focus-visible:outline-ring cursor-pointer" +
                        (selected ? " bg-sidebar-accent" : "")}
                      render={
                        <button
                          type="button"
                          aria-label={"Open primary thread for " + agent.name}
                          aria-describedby={latest ? previewId : undefined}
                          aria-current={selected && primaryActive ? "page" : undefined}
                          onClick={() => setConversation({ agentId: agent.id, sessionId: null })}
                          onContextMenu={() => window.clearTimeout(pendingPrimaryClick.current)}
                          onDoubleClick={() => toggleSessions(agent.id, expanded)}
                        />}
                    >
                      <AgentAvatar agent={agent} className="size-10 shrink-0" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium" title={agent.name}>
                          {agent.name}
                        </span>
                        {latest && (
                          <span id={previewId} className="block truncate text-xs text-muted-foreground" title={latest.last_reply ?? undefined}>
                            {latest.last_reply}
                          </span>
                        )}
                      </span>
                    </ContextMenuTrigger>
                    <ContextMenuContent
                      aria-label={`Actions for ${agent.name}`}
                      className="w-52 min-w-0 rounded-xl p-2 shadow-xl "
                    >
                      <ContextMenuItem className={botMenuItemClass} disabled>
                        <Pin aria-hidden="true" />Pin
                      </ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} disabled>
                        <FolderPlus aria-hidden="true" />Move to new section
                      </ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} disabled>
                        <BellDot aria-hidden="true" />Mark as unread
                      </ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} disabled>
                        <SquarePen aria-hidden="true" />Rename bot
                      </ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} disabled>
                        <Copy aria-hidden="true" />Copy conversation ID
                      </ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} onClick={() => {
                        pendingBotAction.current = { agentId: agent.id, action: () => { setOpenMobile(false); openBotEditor(agent); } };
                      }}><Settings aria-hidden="true" />Bot settings</ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} disabled={creating} onClick={() => void startChat(agent)}>
                        <Plus aria-hidden="true" />New Chat
                      </ContextMenuItem>
                      <ContextMenuItem className={botMenuItemClass} onClick={() => toggleSessions(agent.id, expanded)}>
                        <ListTree aria-hidden="true" />{expanded ? "Hide Sessions" : "Show Sessions"}
                      </ContextMenuItem>

                      {selected && (
                        <ContextMenuItem className={botMenuItemClass} variant="destructive" onClick={() => {
                          pendingBotAction.current = {
                            agentId: agent.id, action: () => {
                              setDeleteError("");
                              setDeleteTarget({ kind: "bot", item: agent });
                            }
                          };
                        }}>
                          <Trash2 aria-hidden="true" />
                          Delete
                        </ContextMenuItem>
                      )}
                    </ContextMenuContent>
                  </ContextMenu>
                  <Collapsible open={expanded}>
                    <CollapsibleContent
                      className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-starting-style:h-0 data-ending-style:h-0 motion-reduce:transition-none"
                    >
                      <SidebarMenuSub
                        id={listId}
                        aria-label={agent.name + " sessions"}
                        className="w-full mx-0 px-0  gap-0 translate-x-0 border-l-0"
                      >
                        {visibleSessions.map(session => indivisualSessions(session, agent.id))}
                        {loading && <p role="status" className="px-3 py-2 text-xs text-muted-foreground">Loading sessions…</p>}
                        {!loading && !failed && !visibleSessions.length && (
                          <p className="px-3 py-2 text-xs text-muted-foreground">
                            {searchText ? "No matching sessions." : "No separate sessions yet."}
                          </p>
                        )}
                      </SidebarMenuSub>
                    </CollapsibleContent>
                  </Collapsible>

                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <AlertDialog open={deleteTarget !== null} onOpenChange={open => { if (!open && !deleting) { setDeleteTarget(null); setDeleteError(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteTarget?.kind === "bot" ? "Delete bot?" : "Delete conversation?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.kind === "bot"
                ? `Delete the profile for “${deleteTarget.item.name}”? Its saved chats and files are kept on disk.`
                : `“${deleteTarget?.item.name ?? ""}” and its messages will be permanently deleted.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={deleting} onClick={() => void confirmDeletion()}>{deleting ? "Deleting…" : "Delete"}</Button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}



export function AgentsSidebar() {
  return (
    <Sidebar collapsible="offcanvas" className="">
      <SidebarContent className="gap-0 overflow-hidden">
        <Suspense
          fallback={<p className="px-5 py-4 text-xs text-muted-foreground">Loading conversations…</p>}>
          <BotLists />
        </Suspense>
      </SidebarContent>
    </Sidebar>
  );
}
