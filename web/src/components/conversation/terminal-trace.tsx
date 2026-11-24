"use client";

import { useState } from "react";
import { Terminal } from "lucide-react";
import type { ToolPart } from "@/lib/api";
import { terminalResult } from "@/lib/terminal-output";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader } from "@/components/ui/code-block";
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";

export function TerminalTrace({ part, active }: { part: ToolPart; active: boolean }) {
  const [open, setOpen] = useState<boolean>();
  const command = typeof part.args.command === "string" ? part.args.command.trim() : "";
  const { exitCode, cwd, output } = terminalResult(part.output || part.error || "");
  const running = active && part.status === "running";
  const interrupted = !active && part.status === "running";
  const failed = part.status === "error" || (exitCode !== null && exitCode !== 0);
  const timedOut = failed && exitCode === null && /^Command timed out\b/i.test(output);

  let title = command ? `Ran ${command}` : "Terminal command completed";
  if (running) title = command ? `Running ${command}` : "Running terminal command";
  else if (interrupted) title = command ? `Interrupted: ${command}` : "Terminal command interrupted";
  else if (timedOut) title = command ? `Timed out: ${command}` : "Terminal command timed out";
  else if (failed) {
    const name = command || "Terminal command";
    title = exitCode !== null ? `${name} exited with code ${exitCode}` : `Failed: ${name}`;
  }

  return (
    <TraceCollapsible open={open ?? failed} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger title={command || undefined} className="px-0.5 py-1">
        <TraceLine status={running ? "running" : failed ? "error" : interrupted ? "pending" : undefined}>
          <TraceIcon><Terminal /></TraceIcon>
          <TraceTitle>{title}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="mt-0.5 ml-2 pl-3">
        <CodeBlock size="sm" aria-label="Terminal output">
          {(command || cwd || exitCode !== null || output) && (
            <CodeBlockHeader className="items-start">
              <div className="min-w-0 flex-1">
                {command && <code className="block whitespace-pre-wrap wrap-break-word text-foreground">{command}</code>}
                {cwd && <div className="wrap-break-word">Working directory <code>{cwd}</code></div>}
              </div>
              {exitCode !== null && <span className="shrink-0 tabular-nums">Exit {exitCode}</span>}
              {output && <CodeBlockActions><CodeBlockCopyButton value={output} aria-label="Copy terminal output" /></CodeBlockActions>}
            </CodeBlockHeader>
          )}
          <CodeBlockContent wrap className="max-h-64" aria-label="Command output">
            {output || (running ? "Waiting for command output…" : "No output was recorded.")}
          </CodeBlockContent>
        </CodeBlock>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
