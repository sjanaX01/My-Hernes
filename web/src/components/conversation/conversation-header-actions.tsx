"use client";

import { Network, PanelRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export function ConversationHeaderActions() {
  return (
    <div role="group" aria-label="Conversation actions" className="mr-1 flex shrink-0 items-center gap-1 border-r border-border/60 pr-2">
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Graph" title="Graph" className="text-muted-foreground">
        <Network className="size-4" />
      </Button>
      <Sheet>
        <SheetTrigger
          aria-label="Open right sidebar"
          title="Open right sidebar"
          render={<Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" />}
        >
          <PanelRight className="size-4" />
        </SheetTrigger>
        <SheetContent side="right" className="gap-0">
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle>Conversation</SheetTitle>
            <SheetDescription className="sr-only">Additional conversation details.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-4" />
        </SheetContent>
      </Sheet>
    </div>
  );
}
