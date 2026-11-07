import { Suspense } from "react";
import ConversationTabs from "@/components/conversation/conversation-tabs";

export default function ConversationPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl p-4 text-sm text-muted-foreground">
          Loading conversation…
        </div>
      }
    >
      <ConversationTabs />
    </Suspense>
  );
}
