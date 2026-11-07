"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, ChevronRight, House, Plug, Settings2, Sparkles, Wrench } from "lucide-react";
import { ConversationHeaderActions } from "@/components/conversation/conversation-header-actions";
import { SettingsDialogProvider, useOpenSettings } from "@/components/settings/settings-provider";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const navigation = [
  { href: "/", label: "Conversations", icon: Bot },
  { href: "/home", label: "Home", icon: House },
  { href: "/plugins", label: "Plugins", icon: Plug },
  { href: "/skills", label: "Skills", icon: Wrench },
  { href: "/models", label: "Models", icon: Sparkles },
];

function WorkspaceNavigation() {
  const pathname = usePathname();
  const openSettings = useOpenSettings();

  return (
    <aside aria-label="Workspace navigation" className="flex w-12 shrink-0 flex-col items-center gap-4 py-2 sm:w-16">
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

function WorkspaceHeader() {
  const pathname = usePathname();
  const title = navigation.find(item => item.href === pathname)?.label ?? (pathname === "/account" ? "Settings" : "Workspace");

  return (
    <header className="flex h-10 shrink-0 w-full justify-between">
      <div className=" flex items-center gap-2 px-2 sm:gap-3 sm:px-4">
        <Link href="/" className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-emerald-500" />
          <span className="truncate">MyHernes</span>
        </Link>
        <ChevronRight aria-hidden="true" className="hidden size-3.5 text-muted-foreground/60 sm:block" />
        <span className="hidden truncate text-sm text-muted-foreground sm:block">{title}</span>
      </div>
      {pathname === "/" && <ConversationHeaderActions />}
    </header>
  );
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <SettingsDialogProvider>
        <div className="flex h-svh min-h-0 overflow-hidden bg-sidebar">
          <Suspense fallback={<aside aria-label="Loading navigation" className="w-12 shrink-0 sm:w-16" />}>
            <WorkspaceNavigation />
          </Suspense>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col pr-1 pb-1 sm:pr-2 sm:pb-2">
            <Suspense fallback={<header className="h-12 shrink-0" />}>
              <WorkspaceHeader />
            </Suspense>
            <div data-slot="page-content" className="relative isolate min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-background">
              {children}
            </div>
          </div>
        </div>
      </SettingsDialogProvider>
    </TooltipProvider>
  );
}
