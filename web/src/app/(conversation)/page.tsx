import { Suspense } from "react";
import { ConversationView } from "@/components/conversation/conversation-view";

export default function ConversationPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl p-4 text-sm text-muted-foreground">
          Loading conversation…
        </div>
      }
    >
      <ConversationView />
    </Suspense>
  );
}
