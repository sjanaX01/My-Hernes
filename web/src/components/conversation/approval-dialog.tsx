"use client";

import { useRef, useState } from "react";
import { answerTerminalApproval, type TerminalApproval } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export function TerminalApprovalDialog({ approval, agentName, onResolved }: {
  approval: TerminalApproval; agentName: string; onResolved: () => void;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [response, setResponse] = useState("");
  const isQuestion = typeof approval.question === "string";
  const visibleCommand = approval.command.replace(/[\p{Cc}\p{Cf}]/gu, character =>
    character === "\n" || character === "\t" ? character : `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );

  async function decide(approved: boolean) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await answerTerminalApproval(approval, approved, approved && isQuestion ? response : undefined);
      onResolved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send the approval decision.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={open => { if (!open) void decide(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{isQuestion ? `Question from ${agentName}` : approval.tool ? "Allow tool call?" : "Allow terminal command?"}</AlertDialogTitle>
          <AlertDialogDescription>{approval.question ?? `${agentName} wants to run ${approval.tool ?? "this command"}.`}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-w-0 space-y-3">
          {isQuestion ? (
            <div className="space-y-2">
              {approval.choices?.map((choice, index) => (
                <Button key={index} type="button" variant="outline" size="sm" disabled={busy}
                  onClick={() => setResponse(choice)} className="h-auto whitespace-normal">{choice}</Button>
              ))}
              <Textarea aria-label="Your answer" value={response} placeholder="Type your answer" maxLength={3000}
                onChange={event => setResponse(event.target.value)} disabled={busy} />
            </div>
          ) : <>
          <CodeBlock size="sm">
            <CodeBlockContent wrap aria-label={approval.tool ? "Tool arguments to approve" : "Command to approve"}
              className="max-h-64">{visibleCommand}</CodeBlockContent>
          </CodeBlock>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Working directory</dt><dd className="wrap-break-word font-mono">{approval.cwd}</dd>
            <dt className="text-muted-foreground">Timeout</dt><dd>{approval.timeout} seconds</dd>
          </dl>
          </>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <AlertDialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void decide(false)}>{isQuestion ? "Skip" : "Deny"}</Button>
          <Button type="button" disabled={busy || (isQuestion && !response.trim())}
            onClick={() => void decide(true)}>{isQuestion ? "Reply" : "Run once"}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
