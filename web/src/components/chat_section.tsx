"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  MoreHorizontal,
  ThumbsDown,
  ThumbsUp,
  Upload,
  Volume2,
} from "lucide-react";
import { defineExtension } from "lexical";
import { LinkExtension } from "@lexical/link";
import { ListExtension } from "@lexical/list";
import { RichTextExtension } from "@lexical/rich-text";

import { ChatMessage } from "@/components/editor/plugins/chat-message-plugin";
import { chatMessageTheme } from "@/components/editor/theme";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Bubble, BubbleContent } from "./ui/bubble";
import { Message, MessageContent } from "./ui/message";
import {
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "./ui/message-scroller";

type ChatMessageData = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
};

const INITIAL_MESSAGES: ChatMessageData[] = [
  { id: "msg-1", role: "user", content: "hi" },
  {
    id: "msg-2",
    role: "assistant",
    content: "Hi! What would you like to learn or work on today?",
  },
  { id: "msg-3", role: "user", content: "how are you" },
  {
    id: "msg-4",
    role: "assistant",
    content: "I'm doing well, thanks for asking! How are you doing today?",
  },
];

type ChatSectionProps = {
  messages?: ChatMessageData[];
};

type Feedback = "liked" | "disliked" | null;

export default function ChatSection({
  messages: propMessages,
}: ChatSectionProps) {
  const [messages, setMessages] = useState<ChatMessageData[]>(
    propMessages ?? INITIAL_MESSAGES,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);

  useEffect(() => {
    setMessages(propMessages ?? INITIAL_MESSAGES);
  }, [propMessages]);

  const messageExtension = useMemo(
    () =>
      defineExtension({
        name: "@shadcn-editor/chat-message",
        dependencies: [RichTextExtension, ListExtension, LinkExtension],
        theme: chatMessageTheme,
      }),
    [],
  );

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "absolute";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }

    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const toggleFeedback = (id: string) => {
    setFeedback((previous) => ({
      ...previous,
      [id]: previous[id] === "liked" ? "disliked" : previous[id] === "disliked" ? null : "liked",
    }));
  };

  const handleShare = (id: string, text: string) => {
    void copyText(id, text);
    setSharedId(id);
    window.setTimeout(() => setSharedId(null), 1800);
  };

  const handleDeleteMessage = (id: string) => {
    setMessages((previous) => previous.filter((message) => message.id !== id));
  };

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScrollerViewport className="mx-auto h-full max-w-4xl overflow-y-auto bg-[#0d0d0d] p-4 text-neutral-100 scrollbar-none [&::-webkit-scrollbar]:hidden">
        <MessageScrollerContent className="p-(--card-spacing)">
          {messages.map((message) => {
            const isUser = message.role === "user";

            return (
              <MessageScrollerItem key={message.id} scrollAnchor={isUser}>
                <Message align={isUser ? "end" : "start"}>
                  <MessageContent>
                    <Bubble variant={isUser ? "muted" : "ghost"}>
                      <BubbleContent>
                        <ChatMessage
                          extension={messageExtension}
                          content={message.content}
                          isStreaming={false}
                          className={isUser ? "text-neutral-900" : "text-neutral-100"}
                        />
                      </BubbleContent>
                    </Bubble>

                    {!isUser && (
                      <div className="flex items-center gap-0.5 text-neutral-400">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => void copyText(message.id, message.content)}
                          className="rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
                          aria-label="Copy response"
                        >
                          {copiedId === message.id ? (
                            <Check className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => toggleFeedback(message.id)}
                          className={`rounded-lg hover:bg-neutral-800 ${
                            feedback[message.id] === "liked"
                              ? "text-emerald-400"
                              : feedback[message.id] === "disliked"
                                ? "text-red-400"
                                : "text-neutral-400 hover:text-neutral-200"
                          }`}
                          aria-label="Rate response"
                        >
                          {feedback[message.id] === "disliked" ? (
                            <ThumbsDown className="h-4 w-4" />
                          ) : (
                            <ThumbsUp className="h-4 w-4" />
                          )}
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() =>
                            setSpeakingId((previous) =>
                              previous === message.id ? null : message.id,
                            )
                          }
                          className={`rounded-lg hover:bg-neutral-800 ${
                            speakingId === message.id
                              ? "text-sky-400"
                              : "text-neutral-400 hover:text-neutral-200"
                          }`}
                          aria-label="Read aloud"
                        >
                          <Volume2 className="h-4 w-4" />
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => handleShare(message.id, message.content)}
                          className={`rounded-lg hover:bg-neutral-800 ${
                            sharedId === message.id
                              ? "text-emerald-400"
                              : "text-neutral-400 hover:text-neutral-200"
                          }`}
                          aria-label="Share response"
                        >
                          <Upload className="h-4 w-4" />
                        </Button>

                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
                                aria-label="More options"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            }
                          />
                          <DropdownMenuContent
                            align="start"
                            className="border-neutral-800 bg-[#1f1f1f] text-neutral-200"
                          >
                            <DropdownMenuItem
                              onClick={() => void copyText(message.id, message.content)}
                              className="cursor-pointer focus:bg-neutral-800 focus:text-white"
                            >
                              Copy text
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleDeleteMessage(message.id)}
                              className="cursor-pointer text-red-400 focus:bg-neutral-800 focus:text-red-300"
                            >
                              Hide response
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}
                  </MessageContent>
                </Message>
              </MessageScrollerItem>
            );
          })}
        </MessageScrollerContent>
      </MessageScrollerViewport>
    </MessageScrollerProvider>
  );
}
