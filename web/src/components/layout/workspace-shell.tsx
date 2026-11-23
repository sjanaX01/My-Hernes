"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Settings2, Sparkles } from "lucide-react";
import { ConversationHeaderActions } from "@/components/conversation/conversation-header-actions";
import { ConversationWorkspace } from "@/components/conversation/conversation-workspace";
import { SettingsDialogProvider, useOpenSettings } from "@/components/settings/settings-provider";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const navigation = [
  { href: "/", label: "Conversations", icon: Bot },
  { href: "/models", label: "Models", icon: Sparkles },
];

function WorkspaceNavigation() {
  const pathname = usePathname();
  const openSettings = useOpenSettings();

  return (
    <aside aria-label="Workspace navigation" className="flex w-12 shrink-0 flex-col items-center gap-4 py-2 sm:w-13">
      <Link href="/" aria-label="MyHernes" className="flex size-8 items-center justify-center rounded-xl bg-foreground text-background">
        <Bot className="size-5" />
      </Link>
      <nav aria-label="Main navigation" className="flex min-h-0 flex-1 flex-col gap-2">
        {navigation.map(({ href, label, icon: Icon }) => (
          <Tooltip key={href}>
            <TooltipTrigger render={<Link href={href} aria-label={label} aria-current={pathname === href ? "page" : undefined} />}
              className={`flex size-10 items-center justify-center rounded-xl transition-colors ${pathname === href ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
              <Icon className="size-5" strokeWidth={1.6} />
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        ))}
      </nav>
      <div className="flex flex-col gap-1">
        <ThemeToggle />
        <Tooltip>
          <TooltipTrigger aria-label="Settings" onClick={openSettings}
            className={`flex size-10 items-center justify-center rounded-xl transition-colors ${pathname === "/account" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
            <Settings2 className="size-5" strokeWidth={1.6} />
          </TooltipTrigger>
          <TooltipContent side="right">Settings</TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}

function WorkspaceHeader({ isConversation }: { isConversation: boolean }) {
  return (
    <header className="flex min-h-12 w-full shrink-0 items-center justify-between gap-1">
      <div className="flex min-w-0 items-center gap-2 px-1 sm:gap-3 sm:px-4">
        {isConversation && <SidebarTrigger className="shrink-0 text-muted-foreground" />}
        <Link href="/" className={`min-w-0 items-center gap-2 text-sm font-semibold ${isConversation ? "hidden md:flex" : "flex"}`}>
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-emerald-500" />
          <span className="truncate">MyHernes</span>
        </Link>
      </div>
      {isConversation && <ConversationHeaderActions />}
    </header>
  );
}

function WorkspaceContent({ children }: { children: ReactNode }) {
  const isConversation = usePathname() === "/";
  const content = (
    <>
      <WorkspaceHeader isConversation={isConversation} />
      <div data-slot="page-content" className="relative isolate min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-background">
        {children}
      </div>
    </>
  );

  return isConversation ? (
    <SidebarProvider className="min-h-0 flex-1 flex-col">
      <ConversationWorkspace>{content}</ConversationWorkspace>
    </SidebarProvider>
  ) : content;
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <SettingsDialogProvider>
        <div className="flex h-svh min-h-0 overflow-hidden bg-sidebar">
          <Suspense fallback={<aside aria-label="Loading navigation" className="w-10 shrink-0 sm:w-16" />}>
            <WorkspaceNavigation />
          </Suspense>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col pr-1 pb-1 sm:pr-2 sm:pb-2">
            <Suspense fallback={<header className="h-12 shrink-0" />}>
              <WorkspaceContent>{children}</WorkspaceContent>
            </Suspense>
          </div>
        </div>
      </SettingsDialogProvider>
    </TooltipProvider>
  );
}
