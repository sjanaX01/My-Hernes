"use client";

import type { ReactNode } from "react";
import { ConversationSidebar } from "@/components/conversation/conversation-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

export function ConversationLayout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="relative h-full min-h-0 overflow-hidden [&_[data-slot=sidebar-container]]:absolute [&_[data-slot=sidebar-container]]:h-full">
      <ConversationSidebar />
      <SidebarInset className="h-full min-h-0 min-w-0 overflow-hidden">
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
