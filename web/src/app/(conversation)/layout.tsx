import type { ReactNode } from "react";
import { ConversationLayout } from "@/components/conversation/conversation-layout";

export default function ConversationRouteLayout({ children }: { children: ReactNode }) {
  return <ConversationLayout>{children}</ConversationLayout>;
}
