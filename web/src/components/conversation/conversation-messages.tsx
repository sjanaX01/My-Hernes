"use client";

import { useState } from "react";
import { Brain, Check, CircleAlert, CircleCheck, Copy, FileTextIcon, Terminal, Wrench } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { Agent, ChatMessage, MessagePart, ToolPart } from "@/lib/api";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import { MarkdownContent, StreamingMarkdown } from "@/components/markdown-content";
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { MessageScroller, MessageScrollerProvider, MessageScrollerButton, MessageScrollerContent, MessageScrollerViewport, MessageScrollerItem } from "@/components/ui/message-scroller";
import { Button } from "@/components/ui/button";
import { Message, MessageFooter } from "@/components/ui/message";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Attachment, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";

export type ChatMessageData = ChatMessage;

const defaultAssistant = { id: "myhernes-default", name: "MyHernes", avatar: null };

function ActivityDot({ animated }: { animated: boolean }) {
  return (
    <motion.span
      aria-hidden="true"
      data-slot="activity-dot"
      className="block size-1.5 shrink-0 rounded-full bg-primary"
      animate={animated ? { opacity: [0.45, 1, 0.45], scale: [0.85, 1.2, 0.85] } : { opacity: 1, scale: 1 }}
      transition={animated ? { duration: 1.15, repeat: Infinity, ease: "easeInOut" } : { duration: 0 }}
    />
  );
}

function toolLabel(name: string) {
  return name.replace(/_tool$/, "").replace(/[_-]+/g, " ");
}

function ToolDetails({ title, value, className }: { title: string; value: string; className: string }) {
  return (
    <section>
      <h4 className="mb-1 font-medium text-foreground">{title}</h4>
      <CodeBlock size="sm"><CodeBlockContent wrap className={className}>{value}</CodeBlockContent></CodeBlock>
    </section>
  );
}

function ToolRow({ part, active, animated }: { part: ToolPart; active: boolean; animated: boolean }) {
  const running = active && part.status === "running";
  const failed = part.status === "error";
  const label = toolLabel(part.name);
  const state = running ? "Running" : failed ? "Failed" : part.status === "done" ? "Completed" : "Interrupted";
  const input = Object.keys(part.args).length ? JSON.stringify(part.args, null, 2) : null;
  const output = part.error || part.output;
  const Icon = failed || state === "Interrupted" ? CircleAlert
    : part.status === "done" ? CircleCheck : typeof part.args.command === "string" ? Terminal : Wrench;

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger title={label} className="px-2.5 py-1.5">
        <TraceLine status={failed ? "error" : undefined}>
          <TraceIcon><Icon className={part.status === "done" ? "text-emerald-600 dark:text-emerald-400" : undefined} /></TraceIcon>
          <TraceTitle><span className="font-medium text-foreground">{label}</span><span> · {state}</span></TraceTitle>
          {running && <ActivityDot animated={animated} />}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="space-y-3 text-xs">
        {input && <ToolDetails title="Input" value={input} className="max-h-40" />}
        {output ? <ToolDetails title="Result" value={output} className="max-h-64" /> : (
          <section>
            <h4 className="mb-1 font-medium text-foreground">Result</h4>
            <p>{running ? "Waiting for the tool result…" : "No output was recorded."}</p>
          </section>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function ReasoningRow({ text, running, animated }: { text: string; running: boolean; animated: boolean }) {
  const [open, setOpen] = useState<boolean>();
  return (
    <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger className="px-2.5 py-1.5">
        <TraceLine>
          <TraceIcon><Brain /></TraceIcon>
          <TraceTitle>{running ? "Thinking" : "Reasoning"}</TraceTitle>
          {running && <ActivityDot animated={animated} />}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap text-sm">{text}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function StepRow({ part, active, latest, animated }: {
  part: MessagePart;
  active: boolean;
  latest: boolean;
  animated: boolean;
}) {
  if (part.type !== "text" && part.type !== "reasoning" && part.type !== "tool") return null;

  return (
    <motion.div
      className={part.type === "text" ? "min-w-0" : "w-full min-w-0 rounded-lg border border-border/70 bg-muted/25"}
      initial={active && animated ? { opacity: 0, y: 3 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: animated ? 0.18 : 0 }}
    >
      {part.type === "tool" ? <ToolRow part={part} active={active} animated={animated} />
        : part.type === "reasoning" ? <ReasoningRow text={part.text} running={active && latest} animated={animated} />
        : active && latest ? <StreamingMarkdown content={part.text} /> : <MarkdownContent>{part.text}</MarkdownContent>}
    </motion.div>
  );
}

function currentActivity(messages: ChatMessage[], activeMessageId: string | null, isSending: boolean) {
  if (!isSending) return { label: "", show: false };

  const active = messages.find(message => message.id === activeMessageId);
  const tool = active?.parts.find(part => part.type === "tool" && part.status === "running");
  if (tool?.type === "tool") return { label: "Running " + toolLabel(tool.name), show: false };

  const latest = active?.parts.at(-1);
  if (latest?.type === "reasoning") return { label: "Thinking", show: false };
  if (latest?.type === "text") return { label: "Writing reply…", show: true };
  const lastMessage = messages.at(-1);
  if (latest?.type === "tool" || lastMessage?.parts.some(part => part.type === "tool")) {
    return { label: "Continuing after tool call…", show: true };
  }
  if (!active && lastMessage?.role === "assistant") return { label: "", show: false };
  return { label: "Waiting for reply…", show: true };
}

export default function ConversationMessages({
  messages, isSending, activeMessageId, agent,
}: { messages: ChatMessage[]; isSending: boolean; activeMessageId: string | null; agent?: Agent }) {
  const assistant = agent ?? defaultAssistant;
  const animated = !useReducedMotion();
  const activity = currentActivity(messages, activeMessageId, isSending);
  const [copied, setCopied] = useState<string | null>(null);

  const copyMessage = async (message: ChatMessage) => {
    try { await navigator.clipboard.writeText(message.content); setCopied(message.id); }
    catch { setCopied(null); }
  };

  return (
    <MessageScrollerProvider autoScroll>
      <span role="status" className="sr-only">{activity.label}</span>
      <MessageScroller className="relative h-full min-h-0">
        <MessageScrollerViewport className="h-full overflow-y-auto overscroll-contain"
          aria-label="Conversation" aria-busy={isSending}>
          <MessageScrollerContent className="mx-auto flex w-full max-w-3xl flex-col gap-0 px-4 py-8 sm:px-6">
            {messages.map((message, messageIndex) => {
              const isUser = message.role === "user";
              const continuesAssistant = !isUser && messages[messageIndex - 1]?.role === "assistant";
              const active = activeMessageId === message.id;

              return (
                <MessageScrollerItem key={message.id} messageId={message.id} scrollAnchor={isUser}
                  aria-label={isUser ? "Your message" : assistant.name + " message"}
                  className={"min-w-0 w-full" + (messageIndex === 0 ? "" : continuesAssistant ? " mt-2" : " mt-8")}>
                  {isUser ? (
                    <motion.div initial={isSending && animated ? { opacity: 0, y: 4 } : false}
                      animate={{ opacity: 1, y: 0 }} transition={{ duration: animated ? 0.2 : 0 }}>
                      <Message align="end">
                        <Bubble align="end" variant="muted">
                          <BubbleContent className="flex flex-col gap-2 whitespace-pre-wrap px-4 py-2.5 text-[15px] leading-6">
                            {message.parts.map((part, index) => part.type === "text" ? <span key={index}>{part.text}</span>
                              : part.type === "file" || part.type === "image" ? (
                                <Attachment key={index} size="sm">
                                  <AttachmentMedia><FileTextIcon /></AttachmentMedia>
                                  <AttachmentContent><AttachmentTitle>{part.filename}</AttachmentTitle></AttachmentContent>
                                </Attachment>
                              ) : null)}
                          </BubbleContent>
                        </Bubble>
                      </Message>
                    </motion.div>
                  ) : (
                    <Message align="start" className="group/assistant-message">
                      <div className="flex min-w-0 flex-col gap-2">
                        {!continuesAssistant && (
                          <div className="flex items-center gap-2 text-xs font-medium">
                            <AgentAvatar agent={assistant} className="size-6" />{assistant.name}
                          </div>
                        )}
                        {message.parts.map((part, index) => (
                          <StepRow key={part.type === "tool" ? "tool:" + part.id : index} part={part}
                            active={active} latest={index === message.parts.length - 1} animated={animated} />
                        ))}
                      </div>
                    </Message>
                  )}
                  {!isUser && !active && message.content && (
                    <MessageFooter className="mt-2 flex items-center gap-0.5 px-0 text-muted-foreground">
                      <Button type="button" variant="ghost" size="icon-xs" onClick={() => void copyMessage(message)}
                        aria-label="Copy response" className="rounded-md text-muted-foreground hover:text-foreground"
                        title={copied === message.id ? "Copied" : "Copy response"}>
                        {copied === message.id ? <Check className="size-3.5 text-emerald-700 dark:text-emerald-400" /> : <Copy className="size-3.5" />}
                      </Button>
                    </MessageFooter>
                  )}
                </MessageScrollerItem>
              );
            })}
            {activity.show && (
              <motion.p key={activity.label} aria-hidden="true" className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"
                initial={animated ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: animated ? 0.18 : 0 }}>
                <ActivityDot animated={animated} />{activity.label}
              </motion.p>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton aria-label="Scroll to latest message" />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
