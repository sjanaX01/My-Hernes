"use client";

import { memo, useMemo, useState } from "react";
import { ArrowUpRight, Brain, Check, CircleAlert, CircleCheck, Copy, Download, FileTextIcon, GitBranch, Globe, ListTree, Wrench } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { downloadArtifact, type Agent, type ChatMessage, type MessagePart, type ToolPart } from "@/lib/api";
import { groupChatMessages, replyActivity, savedFinalReply, type LiveChatTurn } from "@/lib/chat-state";
import { WEB_SEARCH_TOOL, webSearchSources } from "@/lib/web-search";
import { AgentAvatar } from "@/components/agents/agent-avatar";
import { TerminalTrace } from "@/components/conversation/terminal-trace";
import { MarkdownMessageText } from "@/components/conversation/MarkdownMessageText";
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { MessageScroller, MessageScrollerProvider, MessageScrollerButton, MessageScrollerContent, MessageScrollerViewport, MessageScrollerItem } from "@/components/ui/message-scroller";
import { Button } from "@/components/ui/button";
import { Message, MessageFooter } from "@/components/ui/message";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Attachment, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";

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

function ArtifactDownload({ output }: { output: string }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  let artifact: { id: string; filename: string };
  try {
    const data = JSON.parse(output);
    if (typeof data?.id !== "string" || !/^[0-9a-f]{32}$/.test(data.id) || typeof data.filename !== "string") return null;
    artifact = data;
  } catch {
    return null;
  }

  async function save() {
    setDownloading(true);
    setError("");
    try {
      await downloadArtifact(artifact.id, artifact.filename);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not download the file.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="space-y-1 px-2.5 pb-2">
      <Button type="button" size="sm" variant="outline" disabled={downloading} onClick={() => void save()}>
        <Download className="size-3.5" />
        <span className="truncate">{downloading ? "Downloading…" : "Download " + artifact.filename}</span>
      </Button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function ToolRow({ part, active, animated }: { part: ToolPart; active: boolean; animated: boolean }) {
  const running = active && part.status === "running";
  const failed = part.status === "error";
  const label = toolLabel(part.name);
  const state = running ? "Running" : failed ? "Failed" : part.status === "done" ? "Completed" : "Interrupted";
  const input = Object.keys(part.args).length ? JSON.stringify(part.args, null, 2) : null;
  const output = part.error || part.output;
  const Icon = failed || state === "Interrupted" ? CircleAlert : part.status === "done" ? CircleCheck : Wrench;

  return (
    <>
      <TraceCollapsible>
        <TraceCollapsibleTrigger title={label} className="px-2.5 py-1.5">
          <TraceLine status={failed ? "error" : undefined}>
            <TraceIcon>
              <Icon className={part.status === "done" ? "text-emerald-600 dark:text-emerald-400" : undefined} />
            </TraceIcon>
            <TraceTitle>
              <span className="font-medium text-foreground">{label}</span>
              <span> · {state}</span>
            </TraceTitle>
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
      {
        ["create_artifact", "image_generate", "video_generate", "text_to_speech"].includes(part.name)
        &&
        part.status === "done"
        &&
        output
        &&
        <ArtifactDownload output={output} />
      }
    </>
  );
}

function WebSearchTrace({ part }: { part: ToolPart }) {
  const query = typeof part.args.query === "string" ? part.args.query.trim() : "";
  const suffix = query ? " for " + query : "";
  if (part.status === "running") {
    return (
      <TraceLine status="running" className="px-0.5 py-1">
        <TraceIcon><Globe /></TraceIcon>
        <TraceTitle title={query || undefined}>{"Searching the web" + suffix}</TraceTitle>
      </TraceLine>
    );
  }

  const failed = part.status === "error";
  const output = part.error || part.output || "";
  const sources = failed ? [] : webSearchSources(output);

  return (
    <TraceCollapsible defaultOpen={sources.length > 0}>
      <TraceCollapsibleTrigger title={query || undefined} className="px-0.5 py-1">
        <TraceLine status={failed ? "error" : undefined}>
          <TraceIcon>{failed ? <CircleAlert /> : <CircleCheck />}</TraceIcon>
          <TraceTitle>{(failed ? "Web search failed" : "Searched the web") + suffix}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="mt-0.5 ml-2 pl-3 text-sm">
        {sources.length ? (
          <ul className="flex flex-col gap-1">
            {sources.map(source => (
              <li key={source.href} className="min-w-0">
                <a href={source.href} target="_blank" rel="noreferrer noopener" title={source.title}
                  className="block w-fit max-w-full rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                  <TraceLine>
                    <TraceIcon><Globe /></TraceIcon>
                    <TraceTitle className="text-foreground/90">{source.title}</TraceTitle>
                    {source.title !== source.hostname && (
                      <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
                        <span aria-hidden="true" className="mr-1">|</span>{source.hostname}
                      </span>
                    )}
                    <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
                  </TraceLine>
                </a>
              </li>
            ))}
          </ul>
        ) : <p>{output || (failed ? "The search could not finish." : "No sources were returned.")}</p>}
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
  if (part.type === "tool" && [WEB_SEARCH_TOOL, "web_search"].includes(part.name)) return <WebSearchTrace part={part} />;
  if (part.type === "tool" && (part.name === "terminal" || typeof part.args.command === "string")) {
    return <TerminalTrace part={part} active={active} />;
  }

  return (
    <motion.div
      className={part.type === "text" ? "min-w-0" : "w-full min-w-0 rounded-lg border border-border/70 bg-muted/25"}
      initial={active && animated ? { opacity: 0, y: 3 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: animated ? 0.18 : 0 }}
    >
      {part.type === "tool" ? <ToolRow part={part} active={active} animated={animated} />
        : part.type === "reasoning" ? <ReasoningRow text={part.text} running={active && latest} animated={animated} />
          : <MarkdownMessageText content={part.text} streaming={active && latest} />}
    </motion.div>
  );
}

const AssistantRound = memo(function AssistantRound({ round, active, animated }: {
  round: ChatMessage; active: boolean; animated: boolean;
}) {
  return round.parts.map((part, index) => (
    <StepRow key={part.type === "tool" ? "tool:" + part.id : index} part={part}
      active={active} latest={index === round.parts.length - 1} animated={animated} />
  ));
});

const AgentWorkActivity = memo(function AgentWorkActivity({ rounds, displayedReply, pending, activeMessageId, animated }: {
  rounds: ChatMessage[];
  displayedReply: ChatMessage | null;
  pending: boolean;
  activeMessageId: string | null;
  animated: boolean;
}) {
  const activity = replyActivity(rounds, displayedReply);
  if (!activity.length && (!pending || displayedReply)) return null;

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger className="px-0.5 py-1">
        <TraceLine status={pending ? "running" : undefined}>
          <TraceIcon><ListTree /></TraceIcon>
          <TraceTitle>{pending && !displayedReply ? "Working…" : "Activity"}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="space-y-2">
        {activity.map(round => (
          <AssistantRound
            key={round.id}
            round={round}
            active={pending && activeMessageId === round.id}
            animated={animated}
          />
        ))}
        {!activity.length && <p className="text-sm">Waiting for activity…</p>}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
});

export default function ConversationMessages({
  messages, liveTurn, isSending, assistant = defaultAssistant, onBranch, branchDisabled,
}: {
  messages: ChatMessage[];
  liveTurn: LiveChatTurn | null;
  isSending: boolean;
  assistant?: Pick<Agent, "id" | "name" | "avatar">;
  onBranch?: (messageId: string) => void;
  branchDisabled?: boolean;
}) {
  const animated = !useReducedMotion();
  const savedRows = useMemo(() => groupChatMessages(messages), [messages]);
  const ChatMessageRows = liveTurn ? [...savedRows, ...groupChatMessages(liveTurn.messages)] : savedRows;
  const [copied, setCopied] = useState<string | null>(null);

  const copyMessage = async (message: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(message.id);
    }
    catch {
      setCopied(null);
    }
  };

  return (
    <MessageScrollerProvider autoScroll>
      <span role="status" className="sr-only">{isSending ? "Working on reply…" : ""}</span>
      <MessageScroller className="relative h-full min-h-0">
        <MessageScrollerViewport
          className="h-full overflow-y-auto overscroll-contain"
          aria-label="Conversation"
          aria-busy={isSending}
        >
          <MessageScrollerContent className="mx-auto flex w-full max-w-4xl flex-col gap-0 px-4 py-8 sm:px-6">
            {ChatMessageRows.map((messageRow, index) => {
              const pending = index >= savedRows.length;
              const rowClass = "min-w-0 w-full" + (index === 0 ? "" : " mt-8");

              // user message
              if (messageRow.kind === "user") {
                return (
                  <MessageScrollerItem key={messageRow.id} messageId={messageRow.id} scrollAnchor aria-label="Your message" className={rowClass}>
                    <Message align="end">
                      <Bubble align="end" variant="muted">
                        <BubbleContent className="flex flex-col gap-2">
                          {messageRow.message.parts.map((part, index) => part.type === "text" ? (
                            <MarkdownMessageText key={index} content={part.text} />
                          ) : part.type === "file" || part.type === "image" ? (
                            <Attachment key={index} size="sm">
                              <AttachmentMedia>
                                <FileTextIcon />
                              </AttachmentMedia>
                              <AttachmentContent>
                                <AttachmentTitle>
                                  {part.filename}
                                </AttachmentTitle>
                              </AttachmentContent>
                            </Attachment>
                          ) : null)}
                          {!messageRow.message.parts.some(part => part.type === "text") && messageRow.message.content && (
                            <MarkdownMessageText content={messageRow.message.content} />
                          )}
                        </BubbleContent>
                      </Bubble>
                    </Message>
                  </MessageScrollerItem>
                );
              }

              const displayedReply = savedFinalReply(messageRow.rounds, false);
              const final = pending ? null : displayedReply;
              return (
                <MessageScrollerItem key={messageRow.id} messageId={messageRow.id} aria-label={assistant.name + " message"} className={rowClass}>
                  <Message align="start" className="group/assistant-message">
                    <div className="flex w-full min-w-0 flex-col gap-2">
                      <AgentWorkActivity
                        rounds={messageRow.rounds}
                        displayedReply={displayedReply}
                        pending={pending}
                        animated={animated}
                        activeMessageId={pending ? liveTurn?.activeMessageId ?? null : null}
                      />
                      {displayedReply && (
                        <MarkdownMessageText
                          key={displayedReply.id}
                          content={displayedReply.content}
                          streaming={pending && liveTurn?.activeMessageId === displayedReply.id}
                        />
                      )}
                    </div>
                  </Message>
                  {/* {final && (
                    <MessageFooter className="mt-2 flex items-center gap-0.5 px-0 text-muted-foreground">
                      <Button type="button" variant="ghost" size="icon-xs" onClick={() => void copyMessage(final)}
                        aria-label="Copy response" className="rounded-md text-muted-foreground hover:text-foreground"
                        title={copied === final.id ? "Copied" : "Copy response"}>
                        {copied === final.id ? <Check className="size-3.5 text-emerald-700 dark:text-emerald-400" /> : <Copy className="size-3.5" />}
                      </Button>
                      {onBranch && <Button type="button" variant="ghost" size="xs" disabled={branchDisabled}
                        onClick={() => onBranch(final.id)} title="Branch from this reply">
                        <GitBranch className="size-3.5" />
                      </Button>}
                    </MessageFooter>
                  )} */}
                </MessageScrollerItem>
              );
            })}

          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton aria-label="Scroll to latest message" />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
