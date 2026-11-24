"use client";

import { useRef, useState } from "react";
import { answerTerminalApproval, type TerminalApproval } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export function TerminalApprovalDialog({ approval, agentName, onResolved }: {
  approval: TerminalApproval; agentName: string; onResolved: () => void;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const visibleCommand = approval.command.replace(/[\p{Cc}\p{Cf}]/gu, character =>
    character === "\n" || character === "\t" ? character : `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );

  async function decide(approved: boolean) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await answerTerminalApproval(approval, approved);
      onResolved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send the terminal decision.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={open => { if (!open) void decide(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Allow terminal command?</AlertDialogTitle>
          <AlertDialogDescription>{agentName} wants to run this command on your machine.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-w-0 space-y-3">
          <CodeBlock size="sm">
            <CodeBlockContent wrap aria-label="Command to approve" className="max-h-64">{visibleCommand}</CodeBlockContent>
          </CodeBlock>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Working directory</dt><dd className="wrap-break-word font-mono">{approval.cwd}</dd>
            <dt className="text-muted-foreground">Command timeout</dt><dd>{approval.timeout} seconds</dd>
          </dl>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <AlertDialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void decide(false)}>Deny</Button>
          <Button type="button" disabled={busy} onClick={() => void decide(true)}>Run once</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
