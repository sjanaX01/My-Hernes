"use client";

import React, { useEffect, useState } from "react";
import { Markdown } from "@tanstack/markdown/react";
import {
  Check,
  Copy,
  MoreHorizontal,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  CircleCheckIcon,
  LoaderCircleIcon,
  CircleAlertIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Bubble, BubbleContent } from "./ui/bubble";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import {
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { CodeBlock, CodeBlockContent } from "./ui/code-block";

export type ToolStep = {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  output?: string;
  status: "running" | "done" | "error";
};

export type ChatMessageData = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  tools?: ToolStep[];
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

  const visibleMessages = messages.filter(
    (message) => !hiddenIds.has(message.id),
  );
  const lastId = visibleMessages[visibleMessages.length - 1]?.id;

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScrollerViewport className="mx-auto h-full w-full max-w-4xl overflow-y-auto bg-background px-4 text-foreground scrollbar-none sm:px-6 [&::-webkit-scrollbar]:hidden">
        <MessageScrollerContent className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-end gap-7 py-8 sm:py-10">
          {visibleMessages.map((message) => {
            const isUser = message.role === "user";
            // The assistant message currently being streamed in.
            const isStreaming = !isUser && isSending && message.id === lastId;
            const hasTools = !!message.tools?.length;
            const isWaiting = isStreaming && !message.content && !hasTools;

            return (
              <MessageScrollerItem key={message.id} scrollAnchor={isUser}>
                <Message
                  align={isUser ? "end" : "start"}
                  className={!isUser ? "group/assistant-message" : undefined}
                >
                  <MessageContent className="gap-1.5">
                    {!isUser && hasTools && (
                      <Trace>
                        {message.tools!.map((tool) => (
                          <Step
                            key={tool.id}
                            status={tool.status === "done" ? undefined : tool.status}
                            title={`${
                              tool.status === "running"
                                ? "Running"
                                : tool.status === "error"
                                  ? "Failed"
                                  : "Ran"
                            } ${tool.name}`}
                          >
                            {tool.output ? (
                              <CodeBlock
                                size="sm"
                                variant={
                                  tool.status === "error" ? "destructive" : undefined
                                }
                              >
                                <CodeBlockContent wrap className="max-h-64">
                                  {tool.output}
                                </CodeBlockContent>
                              </CodeBlock>
                            ) : null}
                          </Step>
                        ))}
                      </Trace>
                    )}

                    {/* Waiting for the first token */}
                    {isWaiting && (
                      <div
                        className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground"
                        role="status"
                        aria-live="polite"
                      >
                        <LoaderCircleIcon className="size-4 animate-spin" />
                        Thinking…
                      </div>
                    )}

                    {/* Message text (skipped while empty) */}
                    {(isUser || message.content) && (
                      <Bubble variant={isUser ? "muted" : "ghost"}>
                        <BubbleContent>
                          <Markdown>{message.content}</Markdown>
                        </BubbleContent>
                      </Bubble>
                    )}

                    {!isUser && !isSending && message.content && (
                      <MessageFooter className="flex items-center gap-0.5 pl-1 text-muted-foreground opacity-100 transition-opacity sm:group-hover/assistant-message:opacity-100 sm:group-focus-within/assistant-message:opacity-100">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() =>
                            void copyText(message.id, message.content)
                          }
                          className="rounded-md text-muted-foreground hover:text-foreground"
                          aria-label={
                            copiedId === message.id
                              ? "Copied response"
                              : "Copy response"
                          }
                          title={
                            copiedId === message.id ? "Copied" : "Copy response"
                          }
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
                          className={
                            feedback[message.id] === "liked"
                              ? "text-emerald-500"
                              : "text-muted-foreground hover:text-foreground"
                          }
                          aria-label={
                            feedback[message.id] === "liked"
                              ? "Remove positive feedback"
                              : "Give positive feedback"
                          }
                          title="Helpful"
                        >
                          <ThumbsUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => toggleFeedback(message.id, "disliked")}
                          className={
                            feedback[message.id] === "disliked"
                              ? "text-destructive"
                              : "text-muted-foreground hover:text-foreground"
                          }
                          aria-label="Give negative feedback"
                          title="Not helpful"
                        >
                          <ThumbsDown className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() =>
                            handleSpeak(message.id, message.content)
                          }
                          className={
                            speakingId === message.id
                              ? "text-primary"
                              : "text-muted-foreground hover:text-foreground"
                          }
                          aria-label={
                            speakingId === message.id
                              ? "Stop reading response"
                              : "Read response aloud"
                          }
                          title={
                            speakingId === message.id
                              ? "Stop reading"
                              : "Read aloud"
                          }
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
                          <DropdownMenuContent
                            align="start"
                            className="border-border bg-popover text-popover-foreground"
                          >
                            <DropdownMenuItem
                              onClick={() =>
                                setHiddenIds((previous) =>
                                  new Set(previous).add(message.id),
                                )
                              }
                              className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                            >
                              Hide response
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </MessageFooter>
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

function Step({
  title,
  status,
  defaultOpen,
  children,
}: {
  title: string;
  status?: "running" | "error";
  defaultOpen?: boolean;
  children?: React.ReactNode;
}) {
  const line = (
    <TraceLine status={status}>
      <TraceIcon>
        <StatusIcon status={status} />
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
    </TraceLine>
  );

  if (!children) {
    return line;
  }

  return (
    <TraceCollapsible defaultOpen={defaultOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>{children}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function StatusIcon({ status }: { status?: "running" | "error" }) {
  if (status === "running") {
    return <LoaderCircleIcon className="animate-spin" />;
  }

  return status === "error" ? <CircleAlertIcon /> : <CircleCheckIcon />;
}