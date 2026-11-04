"use client";

import Link from "next/link";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Moon, Plus, RefreshCw, Search, Sun } from "lucide-react";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { fetchSessions, type SessionSummary } from "@/lib/api";


// TO Do Update this later
function Sessions() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const activeId = pathname === "/" ? search.get("session_id") : null;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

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
        <button onClick={() => {
          if (pathname === "/" && !activeId) window.dispatchEvent(new Event("myhernes:new-chat"));
          else router.push("/");
          setOpenMobile(false);
        }} className="flex w-full items-center gap-2 rounded-lg border border-sidebar-border bg-background/50 px-3 py-2.5 text-sm transition-colors hover:bg-sidebar-accent">
          <Plus className="size-4" />New chat
        </button>
        <div className="relative">
          <Search className="absolute top-2.5 left-3 size-3.5 text-muted-foreground" />
          <input aria-label="Search conversations" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Search conversations" className="w-full rounded-lg border border-sidebar-border bg-background/50 py-2 pl-9 pr-3 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring" />
        </div>
      </div>
      <div className="flex items-center justify-between px-5 pb-2">
        <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Conversations</h2>
        <span className="text-[10px] text-muted-foreground">{sessions.length || ""}</span>
      </div>
      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {loading && <p className="px-3 py-3 text-xs text-muted-foreground">Loading conversations…</p>}
        {failed && (
          <button
            onClick={() => setRevision(value => value + 1)}
            className="flex items-center gap-2 px-3 py-3 text-xs text-destructive">
            <RefreshCw className="size-3" />Couldn’t load chats. Retry
          </button>)}

        {!loading && !failed && filtered.length === 0 && (
          <p className="px-3 py-3 text-xs leading-5 text-muted-foreground">
            {query ? "No matching conversations." : "Your conversations will appear here."}
          </p>
        )}

        {filtered.map(session => (
          <Link
            key={session.session_id}
            href={"/?session_id=" + encodeURIComponent(session.session_id)}
            onClick={() => setOpenMobile(false)} aria-current={activeId === session.session_id ? "page" : undefined}
            title={session.name}
            className={"mb-1 flex items-start gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-sidebar-accent " + (activeId === session.session_id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "")}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs leading-5">{session.name}</span>
            </span>
          </Link>
        ))}
      </nav>
    </>
  );
}
function subscribeAppearance(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("myhernes:appearance", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("myhernes:appearance", callback);
  };
}
function Appearance() {
  const dark = useSyncExternalStore(subscribeAppearance,
    () => window.localStorage.getItem("myhernes.theme") !== "light", () => true);
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);

  return <button onClick={() => {
    const next = !dark;
    window.localStorage.setItem("myhernes.theme", next ? "dark" : "light");
    window.dispatchEvent(new Event("myhernes:appearance"));
  }}
    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-sidebar-accent">
    {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
    {dark ? "Light appearance" : "Dark appearance"}
  </button>;
}
export function AppSidebar() {
  return <Sidebar collapsible="offcanvas" className="border-r border-sidebar-border/60 ">

    <SidebarHeader className="flex h-16 shrink-0 flex-row items-center gap-2.5 px-5">
      <div>
        <span className="text-xl font-semibold tracking-tight">MyHernes</span>
      </div>
    </SidebarHeader>

    <SidebarContent className="gap-0 overflow-hidden">
      <Suspense
        fallback={<p className="px-5 py-4 text-xs text-muted-foreground">Loading conversations…</p>}>
        <Sessions />
      </Suspense>
    </SidebarContent>

    <SidebarFooter className="gap-2 border-t border-sidebar-border/60 px-2 py-3">
      <Appearance />
    </SidebarFooter>

  </Sidebar>;
}
