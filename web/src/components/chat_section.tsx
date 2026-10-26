"use client";

import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import {
  Check,
  Copy,
  MoreHorizontal,
  Share2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from "lucide-react";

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

type ChatSectionProps = {
  messages?: ChatMessageData[];
  isSending?: boolean;
};

type Feedback = "liked" | "disliked" | null;

export default function ChatSection({
  messages = [],
  isSending = false,
}: ChatSectionProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());

  useEffect(
    () => () => {
      window.speechSynthesis?.cancel();
    },
    [],
  );

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const fallback = document.createElement("textarea");
      fallback.value = text;
      fallback.setAttribute("readonly", "");
      fallback.style.position = "absolute";
      fallback.style.left = "-9999px";
      document.body.appendChild(fallback);
      fallback.select();
      document.execCommand("copy");
      fallback.remove();
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSpeak = (id: string, text: string) => {
    const speech = window.speechSynthesis;
    if (!speech) return;

    if (speakingId === id) {
      speech.cancel();
      setSpeakingId(null);
      return;
    }

    speech.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(id);
    speech.speak(utterance);
  };

  const handleShare = async (text: string) => {
    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch {
        return;
      }
    }
    await copyText("shared", text);
  };

  const toggleFeedback = (id: string, value: Exclude<Feedback, null>) => {
    setFeedback((previous) => ({
      ...previous,
      [id]: previous[id] === value ? null : value,
    }));
  };

  const visibleMessages = messages.filter((message) => !hiddenIds.has(message.id));

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScrollerViewport className="mx-auto h-full w-full max-w-4xl overflow-y-auto bg-background px-4 text-foreground scrollbar-none sm:px-6 [&::-webkit-scrollbar]:hidden">
        <MessageScrollerContent className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-end gap-7 py-8 sm:py-10">
          {visibleMessages.length === 0 && !isSending && (
            <div className="my-auto flex flex-col items-center justify-center px-4 py-12 text-center">
              <span className="flex size-12 items-center justify-center rounded-2xl border border-border bg-card text-foreground shadow-sm">
                <Sparkles className="size-5" />
              </span>
              <h1 className="mt-5 text-xl font-semibold tracking-tight sm:text-2xl">
                What can I help you with?
              </h1>
              <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                Ask a question, work through an idea, or start drafting something new.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2 text-xs text-muted-foreground">
                <span className="rounded-full border border-border bg-card/70 px-3 py-1.5">Explain a concept</span>
                <span className="rounded-full border border-border bg-card/70 px-3 py-1.5">Help me write</span>
                <span className="rounded-full border border-border bg-card/70 px-3 py-1.5">Explore an idea</span>
              </div>
            </div>
          )}

          {visibleMessages.map((message) => {
            const isUser = message.role === "user";

            return (
              <MessageScrollerItem key={message.id} scrollAnchor={isUser}>
                <Message
                  align={isUser ? "end" : "start"}
                  className={!isUser ? "group/assistant-message" : undefined}
                >
                  <MessageContent className="gap-1.5">
                    <Bubble variant={isUser ? "muted" : "ghost"}>
                      <BubbleContent className="px-4 py-3 text-[15px] leading-7">
                        <div className="[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_li]:my-1 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
                          <Markdown>{message.content}</Markdown>
                        </div>
                      </BubbleContent>
                    </Bubble>

                    {!isUser && (
                      <div className="flex items-center gap-0.5 pl-1 text-muted-foreground opacity-100 transition-opacity sm:opacity-0 sm:group-hover/assistant-message:opacity-100 sm:group-focus-within/assistant-message:opacity-100">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => void copyText(message.id, message.content)}
                          className="rounded-md text-muted-foreground hover:text-foreground"
                          aria-label={copiedId === message.id ? "Copied response" : "Copy response"}
                          title={copiedId === message.id ? "Copied" : "Copy response"}
                        >
                          {copiedId === message.id ? (
                            <Check className="size-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => toggleFeedback(message.id, "liked")}
                          className={feedback[message.id] === "liked" ? "text-emerald-500" : "text-muted-foreground hover:text-foreground"}
                          aria-label={feedback[message.id] === "liked" ? "Remove positive feedback" : "Give positive feedback"}
                          title="Helpful"
                        >
                          <ThumbsUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => toggleFeedback(message.id, "disliked")}
                          className={feedback[message.id] === "disliked" ? "text-destructive" : "text-muted-foreground hover:text-foreground"}
                          aria-label="Give negative feedback"
                          title="Not helpful"
                        >
                          <ThumbsDown className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => handleSpeak(message.id, message.content)}
                          className={speakingId === message.id ? "text-primary" : "text-muted-foreground hover:text-foreground"}
                          aria-label={speakingId === message.id ? "Stop reading response" : "Read response aloud"}
                          title={speakingId === message.id ? "Stop reading" : "Read aloud"}
                        >
                          {speakingId === message.id ? (
                            <VolumeX className="size-3.5" />
                          ) : (
                            <Volume2 className="size-3.5" />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => void handleShare(message.content)}
                          className="text-muted-foreground hover:text-foreground"
                          aria-label="Share response"
                          title="Share response"
                        >
                          <Share2 className="size-3.5" />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="text-muted-foreground hover:text-foreground"
                                aria-label="More response actions"
                                title="More actions"
                              />
                            }
                          >
                            <MoreHorizontal className="size-3.5" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="border-border bg-popover text-popover-foreground">
                            <DropdownMenuItem
                              onClick={() => setHiddenIds((previous) => new Set(previous).add(message.id))}
                              className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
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

          {isSending && (
            <MessageScrollerItem key="assistant-pending">
              <Message align="start">
                <MessageContent>
                  <Bubble variant="ghost">
                    <BubbleContent className="flex items-center gap-1.5 py-2 text-muted-foreground">
                      <span className="size-1.5 animate-pulse rounded-full bg-current" />
                      <span className="size-1.5 animate-pulse rounded-full bg-current [animation-delay:120ms]" />
                      <span className="size-1.5 animate-pulse rounded-full bg-current [animation-delay:240ms]" />
                      <span className="sr-only">MyHernes is responding</span>
                    </BubbleContent>
                  </Bubble>
                </MessageContent>
              </Message>
            </MessageScrollerItem>
          )}
        </MessageScrollerContent>
      </MessageScrollerViewport>
    </MessageScrollerProvider>
  );
}
