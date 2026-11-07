"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { Sidebar, SidebarContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { deleteSession, fetchAgents, fetchSessions, renameSession, type Agent, type SessionSummary } from "@/lib/api";


// TO Do Update this later
function ConversationList() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const activeId = pathname === "/" ? search.get("session_id") : null;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [query, setQuery] = useState("");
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
    let controller: AbortController | null = null;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      const current = controller;
      setFailed(false);
      fetchSessions(current.signal).then(data => {
        if (!current.signal.aborted) setSessions(data.sessions);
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

  const filtered = sessions.filter(session => session.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <>
      <div className="space-y-3 px-3 pt-3 pb-4">
        <Button type="button" variant="outline" onClick={() => {
          if (pathname === "/" && !activeId) window.dispatchEvent(new Event("myhernes:new-chat"));
          else router.push("/");
          setOpenMobile(false);
        }} className="h-auto w-full justify-start gap-2 rounded-lg border-sidebar-border bg-background/50 px-3 py-2.5 hover:bg-sidebar-accent">
          <Plus className="size-4" />New chat
        </Button>
        <div className="relative">
          <Search className="absolute top-2.5 left-3 size-3.5 text-muted-foreground" />
          <Input aria-label="Search conversations" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Search conversations" className="h-9 rounded-lg border-sidebar-border bg-background/50 pl-9 pr-3 text-xs md:text-xs" />
        </div>
      </div>
      <div className="flex items-center justify-between px-5 pb-2">
        <Button type="button" variant="ghost" size="xs" aria-expanded={expanded} aria-controls="conversation-list" onClick={() => setExpanded(!expanded)} className="h-auto gap-1 p-0 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} Conversations</Button>
        <span className="text-[10px] text-muted-foreground">{sessions.length || ""}</span>
      </div>
      <nav id="conversation-list" aria-label="Conversations" hidden={!expanded} className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {loading && <p className="px-3 py-3 text-xs text-muted-foreground">Loading conversations…</p>}
        {failed && (
          <Button type="button" variant="ghost"
            onClick={() => setRevision(value => value + 1)}
            className="h-auto justify-start gap-2 px-3 py-3 text-xs text-destructive">
            <RefreshCw className="size-3" />Couldn’t load chats. Retry
          </Button>)}

        {!loading && !failed && filtered.length === 0 && (
          <p className="px-3 py-3 text-xs leading-5 text-muted-foreground">
            {query ? "No matching conversations." : "Your conversations will appear here."}
          </p>
        )}

        <SidebarMenu>
          {filtered.map(session => (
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
      </nav>
      <AlertDialog open={deleteTarget !== null} onOpenChange={open => { if (!open && !deleting) { setDeleteTarget(null); setDeleteError(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete conversation?</AlertDialogTitle><AlertDialogDescription>“{deleteTarget?.name}” and its messages will be permanently deleted.</AlertDialogDescription></AlertDialogHeader>
          {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={deleting} onClick={() => void confirmConversationDeletion()}>{deleting ? "Deleting…" : "Delete"}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function AgentList() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let controller: AbortController | undefined;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      const current = controller;
      setFailed(false);
      fetchAgents(current.signal).then(data => {
        if (!current.signal.aborted) setAgents(data);
      }).catch(() => {
        if (!current.signal.aborted) setFailed(true);
      }).finally(() => {
        if (!current.signal.aborted) setLoading(false);
      });
    };
    load();
    window.addEventListener("focus", load);
    window.addEventListener("myhernes:agents-changed", load);
    return () => {
      controller?.abort();
      window.removeEventListener("focus", load);
      window.removeEventListener("myhernes:agents-changed", load);
    };
  }, [revision]);

  return (
    <section aria-label="Agents" className="max-h-[40%] shrink-0 overflow-y-auto px-3 pt-4">
      <div className="px-2 pb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
        Agents
      </div>
      {loading && <p className="px-2 py-2 text-xs text-muted-foreground">Loading agents…</p>}
      {failed && <Button type="button" variant="ghost" size="sm"
        onClick={() => setRevision(value => value + 1)}
        className="text-xs text-destructive">
        <RefreshCw className="size-3" />Couldn’t load agents. Retry
      </Button>}
      {!loading && !failed && agents.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">Your agents will appear here.</p>}
      {!failed && <ul className="space-y-1.5">
        {agents.map(agent => (
          <li key={agent.id} className="flex min-w-0 items-center gap-3 rounded-xl bg-sidebar-accent/60 px-3 py-2.5">
            <Avatar size="lg" aria-hidden="true" className="size-10 rounded-xl after:rounded-xl">
              <AvatarFallback className="rounded-xl bg-primary/15 font-semibold text-primary">
                {agent.name.trim().charAt(0).toUpperCase() || "A"}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-sidebar-foreground" title={agent.name}>{agent.name}</p>
              {(agent.title || agent.description) &&
                <p className="truncate text-xs text-muted-foreground" title={agent.title || agent.description}>
                  {agent.title || agent.description}
                </p>}
            </div>
          </li>
        ))}
      </ul>}
    </section>
  );
}

export function ConversationSidebar() {
  return (
    <Sidebar collapsible="offcanvas" className="border-r border-sidebar-border">

      <SidebarContent className="gap-0 overflow-hidden">
        <AgentList />
        <Suspense
          fallback={<p className="px-5 py-4 text-xs text-muted-foreground">Loading conversations…</p>}>
          <ConversationList />
        </Suspense>
      </SidebarContent>

    </Sidebar>
  );
}
