"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bot, ChevronDown, ChevronRight, MoreHorizontal, Pencil, Plus, RefreshCw, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import { useConversationAgents, useNewConversation } from "@/components/conversation/conversation-workspace";
import { Sidebar, SidebarContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { deleteSession, fetchSessions, renameSession, type SessionSummary } from "@/lib/api";

const PAGE_SIZE = 30;


function ConversationList() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const activeId = pathname === "/" ? search?.get("session_id") : null;
  const startChat = useNewConversation();
  const { agents, editAgent } = useConversationAgents();
  const pendingAddBot = useRef(false);
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [agentFilter, setAgentFilter] = useState("");
  const [sort, setSort] = useState<"recent" | "oldest" | "name">("recent");
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const moreRequestRef = useRef<AbortController | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [renameError, setRenameError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);

  async function confirmConversationDeletion() {
    if (!deleteTarget || deleting) return;
    setDeleting(true); setDeleteError("");
    try {
      await deleteSession(deleteTarget.session_id);
      setSessions(current => current.filter(item => item.session_id !== deleteTarget.session_id));
      if (activeId === deleteTarget.session_id) { router.push("/"); setOpenMobile(false); }
      setDeleteTarget(null);
      window.dispatchEvent(new Event("myhernes:sessions-changed"));
    } catch (error) { setDeleteError(error instanceof Error ? error.message : "Could not delete conversation."); }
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
    const controller = new AbortController();
    requestRef.current = controller;
    moreRequestRef.current?.abort();
    moreRequestRef.current = null;
    const options = {
      limit: PAGE_SIZE,
      offset: 0,
      q: query.trim(),
      agent_id: agentFilter === "default" ? "default" : agentFilter.replace(/^bot:/, ""),
      sort,
    };
    fetchSessions(controller.signal, options).then(data => {
      if (controller.signal.aborted) return;
      setSessions(data.sessions);
      setTotal(data.total);
      setFailed(false);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => {
      controller.abort();
      moreRequestRef.current?.abort();
      moreRequestRef.current = null;
    };
  }, [query, agentFilter, sort, revision]);

  useEffect(() => {
    const reload = () => {
      requestRef.current?.abort();
      moreRequestRef.current?.abort();
      moreRequestRef.current = null;
      setLoading(true);
      setLoadingMore(false);
      setMoreFailed(false);
      setRevision(value => value + 1);
    };
    window.addEventListener("myhernes:sessions-changed", reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener("myhernes:sessions-changed", reload);
      window.removeEventListener("focus", reload);
    };
  }, []);

  function changeFilters(update: () => void) {
    requestRef.current?.abort();
    moreRequestRef.current?.abort();
    moreRequestRef.current = null;
    setLoading(true);
    setLoadingMore(false);
    setFailed(false);
    setMoreFailed(false);
    setExpanded(true);
    update();
  }

  async function loadMore() {
    if (loading || moreRequestRef.current || sessions.length >= total) return;
    const controller = new AbortController();
    moreRequestRef.current = controller;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const data = await fetchSessions(controller.signal, {
        limit: PAGE_SIZE,
        offset: sessions.length,
        q: query.trim(),
        agent_id: agentFilter === "default" ? "default" : agentFilter.replace(/^bot:/, ""),
        sort,
      });
      if (controller.signal.aborted) return;
      setSessions(current => [...current, ...data.sessions.filter(item => !current.some(existing => existing.session_id === item.session_id))]);
      setTotal(data.total);
    } catch {
      if (!controller.signal.aborted) setMoreFailed(true);
    } finally {
      if (!controller.signal.aborted) {
        moreRequestRef.current = null;
        setLoadingMore(false);
      }
    }
  }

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
              onChange={event => { const value = event.target.value; if (value !== query) changeFilters(() => setQuery(value)); }}
              className="h-10 bg-sidebar-accent/50 pl-8 md:h-9"
            />
          </div>
          <Button
            type="button"
            variant={showFilters || agentFilter || sort !== "recent" ? "secondary" : "ghost"}
            size="icon"
            className="size-10 shrink-0 text-muted-foreground md:size-8"
            aria-label="Filter conversations"
            aria-expanded={showFilters}
            aria-controls="conversation-filters"
            title="Filter conversations"
            onClick={() => { setShowFilters(!showFilters); setExpanded(true); }}
          >
            <SlidersHorizontal aria-hidden="true" />
          </Button>
          <DropdownMenu onOpenChangeComplete={open => {
            if (open || !pendingAddBot.current) return;
            pendingAddBot.current = false;
            setOpenMobile(false);
            editAgent();
          }}>
            <DropdownMenuTrigger
              render={<Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground md:size-8" />}
              aria-label="Create new"
              title="Create new"
            >
              <Plus aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              <DropdownMenuItem onClick={() => startChat()}><Plus aria-hidden="true" />New chat</DropdownMenuItem>
              <DropdownMenuItem onClick={() => { pendingAddBot.current = true; }}><Bot aria-hidden="true" />Add bot</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div id="conversation-filters" hidden={!showFilters}>
          <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-sidebar-border p-2">
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              Bot
              <select className="min-w-0 rounded-md border bg-background p-1.5" value={agentFilter}
                onChange={event => { const value = event.target.value; if (value !== agentFilter) changeFilters(() => setAgentFilter(value)); }}>
                <option value="">All bots</option>
                <option value="default">MyHernes</option>
                {agents.map(agent => <option key={agent.id} value={"bot:" + agent.id}>{agent.name}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              Sort by
              <select className="min-w-0 rounded-md border bg-background p-1.5" value={sort}
                onChange={event => { const value = event.target.value as "recent" | "oldest" | "name"; if (value !== sort) changeFilters(() => setSort(value)); }}>
                <option value="recent">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name">Title A–Z</option>
              </select>
            </label>
          </div>
        </div>
      </div>
      <AgentList />
      <div className="mt-4 flex items-center justify-between px-5 pb-2">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={expanded}
          aria-controls="conversation-list"
          onClick={() => setExpanded(!expanded)}
          className="h-auto gap-1 p-0 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          Conversations
        </Button>
        <span className="text-[10px] text-muted-foreground">{!loading && !failed ? total || "" : ""}</span>
      </div>
      <nav id="conversation-list" aria-label="Conversations" hidden={!expanded} className="min-h-0 flex-1 overflow-y-auto px-2 pb-4" aria-busy={loading}>
        {loading && <p className="px-3 py-3 text-xs text-muted-foreground">Loading conversations…</p>}
        {failed && (
          <Button type="button" variant="ghost"
            onClick={() => { setLoading(true); setFailed(false); setRevision(value => value + 1); }}
            className="h-auto justify-start gap-2 px-3 py-3 text-xs text-destructive">
            <RefreshCw className="size-3" />Couldn’t load chats. Retry
          </Button>)}

        {!loading && !failed && sessions.length === 0 && (
          <p role="status" className="px-3 py-3 text-xs leading-5 text-muted-foreground">
            {query.trim() || agentFilter ? "No matching conversations." : "Your conversations will appear here."}
          </p>
        )}

        <SidebarMenu>
          {(!loading && !failed ? sessions : []).map(session => (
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
                        href={"/?session_id=" + encodeURIComponent(session.session_id)}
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
                      <DropdownMenuItem variant="destructive" onClick={() => { setDeleteError(""); setDeleteTarget(session); }}><Trash2 /> Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
        {!loading && !failed && sessions.length < total && (
          <Button type="button" variant="ghost" size="sm" disabled={loadingMore}
            onClick={() => void loadMore()} className="mt-2 w-full text-xs">
            {loadingMore ? "Loading…" : moreFailed ? "Couldn’t load more. Retry" : "Load more"}
          </Button>
        )}
      </nav>
      <AlertDialog open={deleteTarget !== null} onOpenChange={open => { if (!open && !deleting) { setDeleteTarget(null); setDeleteError(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete conversation?</AlertDialogTitle><AlertDialogDescription>“{deleteTarget?.name}” and its messages will be permanently deleted.</AlertDialogDescription></AlertDialogHeader>
          {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={deleting} onClick={() => void confirmConversationDeletion()}>{deleting ? "Deleting…" : "Delete"}</Button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function AgentList() {
  const { agents, loading, error, reload } = useConversationAgents();
  // const { setOpenMobile } = useSidebar();
  const startChat = useNewConversation();
  const activeAgentId = useSearchParams()?.get("agent_id");

  return (
    <section aria-label="Agents" className="max-h-[40%] shrink-0 overflow-y-auto px-3 pt-4">
      <div className="px-2 pb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
        Agents
      </div>
      {loading && !agents.length && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">Loading agents…</p>}
      {error && <Button type="button" variant="ghost" size="sm"
        onClick={reload}
        className="text-xs text-destructive">
        <RefreshCw className="size-3" />Couldn’t load agents. Retry
      </Button>}
      {!loading && !error && agents.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">Use Add bot to create your first agent.</p>}
      <ul className="space-y-1.5">
        {agents.map(agent => (
          <li key={agent.id} className={"flex min-w-0 items-center gap-1 rounded-xl pr-1 " + (activeAgentId === agent.id ? "bg-sidebar-accent" : "bg-none")}>
            <button type="button" aria-label={"Chat with " + agent.name} onClick={() => startChat(agent.id)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1 text-left hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-sidebar-ring">
              <AgentAvatar agent={agent} className="size-11" />
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate text-sm font-medium" title={agent.name}>{agent.name}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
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
