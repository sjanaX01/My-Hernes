"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Command,
  Home,
  MessagesSquare,
  Moon,
  Plug,
  Settings2,
  Sun,
  Wrench,
} from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";

const THEME_STORAGE_KEY = "myhernes.theme";
const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

type SessionSummary = {
  session_id: string;
  name: string;
  updated_at: string;
  message_count: number;
};

const primaryNavigation = [
  { label: "Home", href: "/", icon: Home },
  { label: "Plugins", href: "/plugins", icon: Plug },
  { label: "Skills", href: "/skills", icon: Wrench },
  { label: "Models", href: "/models", icon: Bot },
];

function PrimaryNavigationItems({ pathname }: { pathname: string | null }) {
  return primaryNavigation.map(({ label, href, icon: Icon }) => (
    <SidebarMenuItem key={label}>
      <SidebarMenuButton
        render={<Link href={href} />}
        isActive={pathname === href}
        tooltip={label}
        className="h-9 rounded-lg px-2.5"
      >
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  ));
}

function PrimaryNavigationLinks() {
  const pathname = usePathname();
  return <PrimaryNavigationItems pathname={pathname} />;
}

function SessionLinks({ sessions }: { sessions: SessionSummary[] }) {
  const searchParams = useSearchParams();
  const activeSessionId = searchParams.get("session_id");

  return sessions.map((session) => (
    <SidebarMenuSubItem key={session.session_id}>
      <SidebarMenuSubButton
        render={<Link href={`/?session_id=${encodeURIComponent(session.session_id)}`} />}
        isActive={activeSessionId === session.session_id}
        title={session.name}
      >
        <span className="text-gray-300">{session.name}</span>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  ));
}

function ThemeToggle() {
  const [isDark, setIsDark] = useState(true);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const shouldUseDarkTheme = savedTheme !== "light";
    setIsDark(shouldUseDarkTheme);
    document.documentElement.classList.toggle("dark", shouldUseDarkTheme);
  }, []);

  const toggleTheme = () => {
    const nextIsDark = !isDark;
    setIsDark(nextIsDark);
    document.documentElement.classList.toggle("dark", nextIsDark);
    window.localStorage.setItem(THEME_STORAGE_KEY, nextIsDark ? "dark" : "light");
  };

  const ThemeIcon = isDark ? Sun : Moon;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton onClick={toggleTheme} tooltip="Toggle theme">
        <ThemeIcon />
        <span>{isDark ? "Light appearance" : "Dark appearance"}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [sessionsError, setSessionsError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSessions() {
      setIsLoadingSessions(true);
      setSessionsError(false);

      try {
        const response = await fetch(`${API_BASE_URL}/v1/sessions`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Session request failed (${response.status}).`);

        const data: { sessions?: SessionSummary[] } = await response.json();
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      } catch {
        if (!controller.signal.aborted) setSessionsError(true);
      } finally {
        if (!controller.signal.aborted) setIsLoadingSessions(false);
      }
    }

    loadSessions();
    return () => controller.abort();
  }, []);

  return (
    <Sidebar collapsible="icon" className="border-sidebar-border">
      {/* <SidebarHeader className="px-3 pb-3 pt-4">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    className="rounded-sm px-2 hover:bg-sidebar-accent/70"
                    tooltip="MyHernes workspace"
                  />
                }
              >
                <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
                  <span className="truncate text-sm font-semibold tracking-tight">
                    MyHernes
                  </span>
                  <span className="truncate text-[11px] text-sidebar-foreground/55">
                    Personal workspace
                  </span>
                </span>
                <ChevronDown className="ml-auto size-4 text-sidebar-foreground/50" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                side="bottom"
                className="w-60"
              >
                <DropdownMenuItem>
                  <Command />
                  MyHernes workspace
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/account" />}>
                  <Settings2 />
                  Workspace settings
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader> */}

      <SidebarSeparator className="mx-0" />

      <SidebarContent className="gap-0 px-2 py-3">
        <SidebarGroup className="p-0">
          <SidebarGroupLabel className="px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/45">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              <Suspense fallback={<PrimaryNavigationItems pathname={null} />}>
                <PrimaryNavigationLinks />
              </Suspense>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator className="my-3 mx-0" />

        <SidebarGroup className="p-0">
          <SidebarMenu>
            <Collapsible defaultOpen className="group/chats">
              <SidebarMenuItem>
                <CollapsibleTrigger
                  render={
                    <SidebarMenuButton
                      tooltip="Chats"
                      className="h-9 rounded-lg px-2.5"
                    />
                  }
                >
                  <MessagesSquare />
                  <span>Chats</span>
                  <ChevronDown className="ml-auto size-4 text-sidebar-foreground/45 transition-transform group-data-[panel-open]/chats:rotate-180" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <SidebarMenuSub className="mt-1 border-sidebar-border/70">
                    {isLoadingSessions ? (
                      <SidebarMenuSubItem>
                        <span className="px-2 py-1.5 text-xs text-sidebar-foreground/50">Loading chats…</span>
                      </SidebarMenuSubItem>
                    ) : sessionsError ? (
                      <SidebarMenuSubItem>
                        <span className="px-2 py-1.5 text-xs text-sidebar-foreground/50">Couldn’t load chats</span>
                      </SidebarMenuSubItem>
                    ) : sessions.length === 0 ? (
                      <SidebarMenuSubItem>
                        <span className="px-2 py-1.5 text-xs text-sidebar-foreground/50">No chats yet</span>
                      </SidebarMenuSubItem>
                    ) : (
                      <Suspense
                        fallback={
                          <SidebarMenuSubItem>
                            <span className="px-2 py-1.5 text-xs text-sidebar-foreground/50">Loading chats…</span>
                          </SidebarMenuSubItem>
                        }
                      >
                        <SessionLinks sessions={sessions} />
                      </Suspense>
                    )}
                  </SidebarMenuSub>
                </CollapsibleContent>
              </SidebarMenuItem>
            </Collapsible>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarSeparator className="mx-0" />

      <SidebarFooter className="gap-1 px-2 py-3">
        <SidebarMenu className="gap-1">
          <ThemeToggle />
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    tooltip="Account settings"
                    className="h-12 rounded-xl px-2"
                  />
                }
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-xs font-semibold text-sidebar-accent-foreground ring-1 ring-sidebar-border">
                  SH
                </span>
                <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
                  <span className="truncate text-sm font-medium">Subha</span>
                  <span className="truncate text-[11px] text-sidebar-foreground/50">
                    Account settings
                  </span>
                </span>
                <ChevronUp className="ml-auto size-4 text-sidebar-foreground/45" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top" className="w-56">
                <DropdownMenuItem render={<Link href="/account" />}>
                  <Settings2 />
                  Account settings
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
