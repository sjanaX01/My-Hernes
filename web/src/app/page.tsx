import { Suspense } from "react";
import SessionChat from "@/components/session-chat";

export default function Home() {
  return (
    <div className="h-full min-h-0 w-full bg-background text-foreground">
      <main className="h-full min-h-0">
        <Suspense
          fallback={
            <div className="mx-auto max-w-4xl p-4 text-sm text-muted-foreground">
              Loading conversation…
            </div>
          }
        >
          <SessionChat />
        </Suspense>
      </main>
    </div>
  );
}
