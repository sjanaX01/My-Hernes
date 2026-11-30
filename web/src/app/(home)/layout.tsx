import type { ReactNode } from "react";
import { AgentsSidebar } from "@/components/conversation/sidebar";
import { SidebarInset } from "@/components/ui/sidebar";

export default function ConversationRouteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-full min-h-0 w-full overflow-hidden **:data-[slot=sidebar-container]:absolute **:data-[slot=sidebar-container]:h-full">
      <AgentsSidebar />
      <SidebarInset className="h-full min-h-0 min-w-0 overflow-hidden">
        {children}
      </SidebarInset>
    </div>
  )
    ;

}
