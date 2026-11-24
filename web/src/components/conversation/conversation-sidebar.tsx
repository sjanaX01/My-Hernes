"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState, type MouseEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bot, ListTree, MoreHorizontal, Pencil, Plus, RefreshCw, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import { useConversationAgents } from "@/components/conversation/conversation-workspace";
import { Sidebar, SidebarContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { conversationUrl, createSession, deleteAgent, deleteSession, fetchSessions, renameSession, type Agent, type SessionSummary } from "@/lib/api";

type DeleteTarget = { kind: "bot"; item: Agent } | { kind: "session"; item: SessionSummary };

function ConversationList() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const activeId = pathname === "/" ? search?.get("session_id") : null;
  const { agents, loading: agentsLoading, error: agentsError, reload: reloadAgents,
    edit: openBotEditor, defaultAgentId, builtInAgentId } = useConversationAgents();
  const pendingAddBot = useRef(false);
  const pendingBotAction = useRef<{ agentId: string; action: () => void } | null>(null);
  const pendingPrimaryClick = useRef<number | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [expandedBots, setExpandedBots] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState("recent");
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
  const [createError, setCreateError] = useState("");
  const sessionOwner = (session: SessionSummary) => session.agent_id ?? builtInAgentId;
  const activeSession = sessions.find(session => session.session_id === activeId);
  const routeAgentId = pathname === "/" ? search?.get("agent_id") : null;
  const selectedAgentId = activeSession ? sessionOwner(activeSession) : routeAgentId ?? (activeId ? null : defaultAgentId);
  const primaryActive = !activeId || activeSession?.is_primary === true;
  const searchText = query.trim().toLowerCase();
  const sessionsByBot = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    const owner = sessionOwner(session);
    if (!owner) continue;
    const group = sessionsByBot.get(owner) ?? [];
    group.push(session);
    sessionsByBot.set(owner, group);
  }
  const matchesSearch = (name: string) => name.toLowerCase().includes(searchText);

  function openPrimary(agentId: string) {
    setCreateError("");
    router.push(conversationUrl(agentId));
    setOpenMobile(false);
  }

  function handleBotClick(event: MouseEvent<HTMLButtonElement>, agentId: string) {
    window.clearTimeout(pendingPrimaryClick.current);
    if (event.detail === 0) openPrimary(agentId);
    if (event.detail === 1) {
      pendingPrimaryClick.current = window.setTimeout(() => openPrimary(agentId), 300);
    }
  }

  function toggleSessions(agentId: string, expanded: boolean) {
    window.clearTimeout(pendingPrimaryClick.current);
    setExpandedBots(current => ({ ...current, [agentId]: !expanded }));
  }

  async function startChat(agentId = selectedAgentId) {
    if (!agentId || creating) return;
    const openedAt = window.location.href;
    setCreating(true);
    setCreateError("");
    try {
      const result = await createSession(agentId);
      setExpandedBots(current => ({ ...current, [result.agent_id]: true }));
      if (window.location.href === openedAt) {
        router.push(conversationUrl(result.agent_id, result.session_id));
        setOpenMobile(false);
      }
      window.dispatchEvent(new Event("myhernes:sessions-changed"));
    } catch (reason) {
      setCreateError(reason instanceof Error ? reason.message : "Could not create a conversation.");
    } finally { setCreating(false); }
  }

  async function confirmDeletion() {
    if (!deleteTarget || deleting) return;
    const openedAt = window.location.href;
    setDeleting(true); setDeleteError("");
    try {
      if (deleteTarget.kind === "bot") {
        const id = deleteTarget.item.id;
        const result = await deleteAgent(id);
        if (pathname === "/" && selectedAgentId === id && window.location.href === openedAt) {
          router.replace(conversationUrl(result.default_agent_id));
          setOpenMobile(false);
        }
        reloadAgents();
      } else {
        const session = deleteTarget.item;
        await deleteSession(session.session_id);
        setSessions(current => current.filter(item => item.session_id !== session.session_id));
        if (activeId === session.session_id && window.location.href === openedAt) {
          router.push(conversationUrl(sessionOwner(session)));
          setOpenMobile(false);
        }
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
  }, [activeId, revision]);

  useEffect(() => () => window.clearTimeout(pendingPrimaryClick.current), []);

  const renderSession = (session: SessionSummary) => (
    <SidebarMenuItem key={session.session_id} className="rounded-lg hover:bg-sidebar-accent">
      {editing === session.session_id ? (
        <form className="space-y-1 p-2" onSubmit={event => { event.preventDefault(); void saveConversationName(session.session_id); }}>
          <Input
            autoFocus
            aria-label="Conversation name"
            maxLength={80}
            value={name}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") { setEditing(null); setRenameError(""); } }}

            className="h-7 rounded border-sidebar-border bg-background px-2 py-1 text-xs text-foreground md:text-xs"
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
        <div className={"flex items-center rounded-lg " + (activeId === session.session_id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "")}>
          <SidebarMenuButton
            isActive={activeId === session.session_id}
            size="sm"
            className="min-w-0 flex-1 px-3 text-xs"
            render={
              <Link
                href={conversationUrl(sessionOwner(session), session.session_id)}
                onClick={() => setOpenMobile(false)} aria-current={activeId === session.session_id ? "page" : undefined}
                title={session.name}
              />
            }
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
    </SidebarMenuItem>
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
              className="h-10 bg-sidebar-accent/50 pl-8 md:h-9"
            />
          </div>
          <Button
            type="button"
            variant={showFilters ? "secondary" : "ghost"}
            size="icon"
            className="size-10 shrink-0 text-muted-foreground md:size-8"
            aria-label="Filter conversations"
            aria-expanded={showFilters}
            aria-controls="conversation-filters"
            title="Filter conversations"
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal aria-hidden="true" />
          </Button>
          <DropdownMenu onOpenChangeComplete={open => {
            if (open || !pendingAddBot.current) return;
            pendingAddBot.current = false;
            setOpenMobile(false);
            openBotEditor();
          }}>
            <DropdownMenuTrigger
              render={<Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground md:size-8" />}
              aria-label="Create new"
              title="Create new"
            >
              <Plus aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              <DropdownMenuItem disabled={!selectedAgentId || creating} onClick={() => void startChat()}>
                <Plus aria-hidden="true" />New Chat
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { pendingAddBot.current = true; }}><Bot aria-hidden="true" />Add bot</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {createError && <p role="alert" className="mt-2 text-xs text-destructive">{createError}</p>}
        <div id="conversation-filters" hidden={!showFilters}>
          <div className="mt-2 rounded-lg border border-sidebar-border p-2">
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              Sort by
              <select className="min-w-0 rounded-md border bg-background p-1.5" value={sort} onChange={event => setSort(event.target.value)}>
                <option value="recent">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name">Title A–Z</option>
              </select>
            </label>
          </div>
        </div>
      </div>
      <section aria-label="Bots and conversations" className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-4">
        <div className="px-2 pb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Bots</div>
        {agentsLoading && !agents.length && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">Loading bots…</p>}
        {agentsError && (
          <Button type="button" variant="ghost" size="sm" onClick={reloadAgents} className="text-xs text-destructive">
            <RefreshCw className="size-3" />Couldn’t load bots. Retry
          </Button>
        )}
        {!agentsLoading && !agentsError && !agents.length && (
          <p className="px-2 py-2 text-xs text-muted-foreground">Your bots will appear here.</p>
        )}
        {failed && (
          <Button type="button" variant="ghost" size="sm" className="text-xs text-destructive"
            onClick={() => { setLoading(true); setFailed(false); setRevision(value => value + 1); }}>
            <RefreshCw className="size-3" />Couldn’t load chats. Retry
          </Button>
        )}
        <ul id="conversation-list" className="space-y-1.5" aria-busy={loading}>
          {agents.map(agent => {
            const botSessions = sessionsByBot.get(agent.id) ?? [];
            const visibleSessions = botSessions.filter(session => !session.is_primary && matchesSearch(session.name));
            if (sort === "name") visibleSessions.sort((left, right) => left.name.localeCompare(right.name));
            if (sort === "oldest") visibleSessions.reverse();
            const selected = agent.id === selectedAgentId;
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
              <li key={agent.id}>
                <ContextMenu onOpenChangeComplete={open => {
                  const pending = pendingBotAction.current;
                  if (open || pending?.agentId !== agent.id) return;
                  pendingBotAction.current = null;
                  pending.action();
                }}>
                  <ContextMenuTrigger
                    className={"flex w-full min-w-0 items-center gap-2 rounded-xl px-2 py-1 text-left hover:bg-sidebar-accent/50 focus-visible:outline-ring" +
                      (selected ? " bg-sidebar-accent" : "")}
                    render={<button type="button"
                      aria-label={"Open primary thread for " + agent.name}
                      aria-describedby={latest ? previewId : undefined}
                      aria-current={selected && primaryActive ? "page" : undefined}
                      onClick={event => handleBotClick(event, agent.id)}
                      onContextMenu={() => window.clearTimeout(pendingPrimaryClick.current)}
                      onDoubleClick={() => toggleSessions(agent.id, expanded)} />}
                  >
                    <AgentAvatar agent={agent} className="size-10 shrink-0" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium" title={agent.name}>{agent.name}</span>
                      {latest && (
                        <span id={previewId} className="block truncate text-xs text-muted-foreground" title={latest.last_reply ?? undefined}>
                          {latest.last_reply}
                        </span>
                      )}
                    </span>
                  </ContextMenuTrigger>
                  <ContextMenuContent aria-label={`Actions for ${agent.name}`}>
                    <ContextMenuItem disabled={creating} onClick={() => void startChat(agent.id)}><Plus />New Chat</ContextMenuItem>
                    <ContextMenuItem onClick={() => toggleSessions(agent.id, expanded)}>
                      <ListTree />{expanded ? "Hide Sessions" : "Show Sessions"}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => {
                      pendingBotAction.current = { agentId: agent.id, action: () => { setOpenMobile(false); openBotEditor(agent); } };
                    }}><Pencil />Edit Bot</ContextMenuItem>
                    {agent.id !== builtInAgentId && builtInAgentId && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem variant="destructive" onClick={() => {
                          pendingBotAction.current = { agentId: agent.id, action: () => {
                            setDeleteError("");
                            setDeleteTarget({ kind: "bot", item: agent });
                          } };
                        }}><Trash2 />Delete Bot</ContextMenuItem>
                      </>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
                <nav id={listId} aria-label={agent.name + " sessions"} hidden={!expanded}
                  className="ml-7 mt-1 border-l border-sidebar-border pl-3">
                  {visibleSessions.length > 0 && (
                    <SidebarMenu className="[&>li]:relative [&>li]:before:absolute [&>li]:before:top-3.5 [&>li]:before:-left-3 [&>li]:before:w-2 [&>li]:before:border-t [&>li]:before:border-sidebar-border">
                      {visibleSessions.map(renderSession)}
                    </SidebarMenu>
                  )}
                  {loading && <p role="status" className="px-3 py-2 text-xs text-muted-foreground">Loading sessions…</p>}
                  {!loading && !failed && !visibleSessions.length && (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      {searchText ? "No matching sessions." : "No separate sessions yet."}
                    </p>
                  )}
                </nav>
              </li>
            );
          })}
        </ul>
      </section>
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

export function ConversationSidebar() {
  return (
    <Sidebar collapsible="offcanvas" className="border-r border-sidebar-border">

      <SidebarContent className="gap-0 overflow-hidden">
        <Suspense
          fallback={<p className="px-5 py-4 text-xs text-muted-foreground">Loading conversations…</p>}>
          <ConversationList />
        </Suspense>
      </SidebarContent>

    </Sidebar>
  );
}
