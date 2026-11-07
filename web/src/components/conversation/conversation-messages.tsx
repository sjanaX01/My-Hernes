"use client";

import React, { useState } from "react";
import { Check, Copy, FileTextIcon, LoaderCircle, CircleAlertIcon, CircleCheckIcon, LoaderCircleIcon, TerminalIcon } from "lucide-react";
import { MarkdownContent, StreamingMarkdown } from "@/components/markdown-content";
import type { ChatMessage, MessagePart, ToolPart } from "@/lib/api";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle
} from "@/components/ui/trace";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { MessageScroller, MessageScrollerProvider, MessageScrollerButton, MessageScrollerContent, MessageScrollerViewport, MessageScrollerItem } from "@/components/ui/message-scroller";
import { Button } from "@/components/ui/button";
import { Message, MessageFooter } from "@/components/ui/message";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Attachment, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";

export type ChatMessageData = ChatMessage;


function ToolRow({ part, streaming }: { part: ToolPart; streaming: boolean }) {
  const command = typeof part.args?.command === "string" ? part.args.command : ""
  if (part.output !== null) {
    const failed = part.status === "error"
    return (
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={failed ? "error" : undefined}>
            <TraceIcon>
              <TerminalIcon />
            </TraceIcon>
            <TraceTitle>
              {failed ? "Failed to run" : "Ran"} {command}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <CodeBlock size="sm">
            <CodeBlockContent wrap className="max-h-64">
              {failed ? part.error : part.output}
            </CodeBlockContent>
          </CodeBlock>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    )
  }
  return (
    <TraceLine status={streaming ? "running" : "error"}>
      <TraceIcon>
        <TerminalIcon />
      </TraceIcon>
      <TraceTitle>
        {streaming ? "Running" : "Failed to run"} {command}
      </TraceTitle>
    </TraceLine>
  )
}

function StatusIcon({ status }: { status?: "running" | "error" }) {
  if (status === "running") {
    return <LoaderCircleIcon className="animate-spin" />
  }
  return status === "error" ? <CircleAlertIcon /> : <CircleCheckIcon />
}

function Step({
  title,
  status,
  defaultOpen,
  children,
  setOpen,
}: {
  title: string
  status?: "running" | "error"
  defaultOpen?: boolean
  children?: React.ReactNode,
  setOpen: React.Dispatch<React.SetStateAction<boolean | undefined>>
}) {
  const line = (
    <TraceLine status={status}>
      <TraceIcon>
        <StatusIcon status={status} />
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
    </TraceLine>
  )
  if (!children) {
    return line
  }
  return (
    <TraceCollapsible defaultOpen={defaultOpen} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>{children}</TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

function ReasoningRow({ text, running }: { text: string; running: boolean }) {
  const [open, setOpen] = React.useState<boolean>()
  return (
    Step({
      title: running ? "Thinking" : "Thought", status: running ? "running" : undefined, defaultOpen: open ?? running,
      children: <div className="whitespace-pre-wrap">{text}</div>, setOpen
    })
  )
}


function StepRow({ part, active }: { part: MessagePart; active: boolean }) {
  if (part.type === "tool") return <ToolRow part={part} streaming={active} />;
  if (part.type === "reasoning") return (
    <ReasoningRow text={part.text} running={active} />
  );
  if (part.type !== "text") return null;
  return active ? <StreamingMarkdown content={part.text} /> : <MarkdownContent>{part.text}</MarkdownContent>;
}

export default function ConversationMessages({
  messages, isSending, activeMessageId,
}: { messages: ChatMessage[]; isSending: boolean; activeMessageId: string | null }) {

  const [copied, setCopied] = useState<string | null>(null);

  const copyMessage = async (message: ChatMessage) => {
    try { await navigator.clipboard.writeText(message.content); setCopied(message.id); }
    catch { setCopied(null); }
  };


  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="relative h-full min-h-0">
        <MessageScrollerViewport
          className="h-full overflow-y-auto overscroll-contain"
          aria-label="Conversation"
          aria-busy={isSending}>
          <MessageScrollerContent className="mx-auto flex w-full max-w-3xl flex-col gap-0 px-4 py-8 sm:px-6">
            {messages.map((message, messageIndex) => {
              const isUser = message.role === "user";
              const continuesAssistant = !isUser && messages[messageIndex - 1]?.role === "assistant";
              const active = activeMessageId === message.id;
              return (
                <MessageScrollerItem
                  key={message.id}
                  messageId={message.id}
                  scrollAnchor={isUser}
                  aria-label={isUser ? "Your message" : "Assistant message"}
                  className={"min-w-0 w-full"
                    + (messageIndex === 0 ? "" : continuesAssistant ? " mt-2" : " mt-8")}>
                  <Message
                    align={isUser ? "end" : "start"}
                    className={!isUser ? "group/assistant-message" : undefined}
                  >
                    {isUser ?
                      <Bubble align="end" variant="muted">
                        <BubbleContent className="flex flex-col gap-2 whitespace-pre-wrap px-4 py-2.5 text-[15px] leading-6">
                          {message.parts.map((part, index) => part.type === "text" ? <span key={index}>{part.text}</span>
                            : part.type === "file" || part.type === "image" ? <Attachment key={index} size="sm">
                              <AttachmentMedia><FileTextIcon /></AttachmentMedia>
                              <AttachmentContent><AttachmentTitle>{part.filename}</AttachmentTitle></AttachmentContent>
                            </Attachment> : null)}
                        </BubbleContent>
                      </Bubble>

                      : <>
                        <div className="flex min-w-0 flex-col gap-2">
                          {message.parts.map((part, index) =>
                            <StepRow key={index} part={part}
                              active={active && (part.type === "text" || index === message.parts.length - 1)}
                            />)}
                          {active && message.parts.length === 0 &&
                            (<span className="flex items-center gap-2 text-sm text-muted-foreground">
                              <LoaderCircle className="size-3.5 animate-spin" />
                              Sending...
                            </span>)}
                        </div>


                      </>
                    }
                  </Message>

                  {!isUser && !active && message.content &&
                    <MessageFooter className="mt-2 flex items-center gap-0.5 px-0 text-muted-foreground">

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => void copyMessage(message)}
                        aria-label="Copy response"
                        className="rounded-md text-muted-foreground hover:text-foreground"
                        title={
                          copied === message.id ? "Copied" : "Copy response"
                        }
                      >
                        {copied === message.id ? <Check className="size-3.5 text-emerald-700 dark:text-emerald-400" /> : <Copy className="size-3.5" />}

                      </Button>
                    </MessageFooter>
                  }
                </MessageScrollerItem>
              );
            })}
            {isSending && !activeMessageId && (
              <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <LoaderCircle className="size-3 animate-spin" />
                Sending...
              </p>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton aria-label="Scroll to latest message" />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
