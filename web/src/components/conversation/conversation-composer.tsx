"use client";

import { useRef, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, FileTextIcon, LoaderCircle, Paperclip, XIcon } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";
import { Input } from "@/components/ui/input";
import { ACCEPTED_FILES, type AttachmentFile } from "@/lib/user-content";
import { useSendShortcut } from "@/components/settings/preferences";

type ConversationComposerProps = {
  value: string;
  recipient?: string;
  onChange: (value: string) => void;
  onSend: () => void;
  disabled?: boolean;
  sendDisabled?: boolean;
  isSending?: boolean;
  modelSelector?: ReactNode;
  files: AttachmentFile[];
  onFilesChange: (files: AttachmentFile[]) => void;
};
export default function ConversationComposer({
  value, recipient = "MyHernes", onChange, onSend, disabled = false, sendDisabled = false, isSending = false,
  modelSelector, files, onFilesChange,
}: ConversationComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDisabled = disabled || isSending;
  const sendOnEnter = useSendShortcut() === "enter";
  const canSend = !isDisabled && !sendDisabled && Boolean(value.trim() || files.length);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSend) onSend();
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const hasModifier = event.ctrlKey || event.metaKey;
    if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.nativeEvent.isComposing
      && (sendOnEnter ? !hasModifier : hasModifier)) {
      event.preventDefault();
      if (canSend) onSend();
    }
  };
  function onAttach(event: ChangeEvent<HTMLInputElement>) {
    if (isDisabled) return;
    const selected = event.target.files
    if (!selected) {
      return
    }

    onFilesChange([
      ...files,
      ...Array.from(selected, (file) => ({
        id: crypto.randomUUID(),
        file,
      })),
    ])
    event.target.value = ""
  }
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4 pt-3 sm:px-6">
      <form onSubmit={submit}>
        <Input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILES}
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose files"
          disabled={isDisabled}
          onChange={onAttach}
        />
        <InputGroup className="rounded-2xl border-border bg-card shadow-sm dark:bg-card">
          {files.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap gap-2 px-3 pt-3">
              {files.map((file) => (
                <Attachment key={file.id} size="sm">
                  <AttachmentMedia>
                    <FileTextIcon />
                  </AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle>{file.file.name}</AttachmentTitle>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction
                      type="button"
                      disabled={isDisabled}
                      aria-label={`Remove ${file.file.name}`}
                      onClick={() =>
                        onFilesChange(files.filter((item) => item.id !== file.id))
                      }
                    >
                      <XIcon />
                    </AttachmentAction>
                  </AttachmentActions>
                </Attachment>
              ))}
            </InputGroupAddon>
          )}

          <InputGroupTextarea
            id="chat-message"
            ref={inputRef}
            value={value}
            onChange={event => onChange(event.target.value)}
            placeholder="Ask anything, or think out loud…"
            onKeyDown={keyDown}
            rows={2}
            disabled={isDisabled}
            className="max-h-48 min-h-16 w-full resize-y bg-transparent px-4 py-3 text-[15px] leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-60"
          />

          <InputGroupAddon align="block-end" className="px-3 pb-3">
            <InputGroupButton
              type="button"
              size="icon-sm"
              aria-label="Attach files"
              title="Attach text files, PDFs or images"
              disabled={isDisabled}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="size-4" />
            </InputGroupButton>
            <div className="min-w-0 flex-1">{modelSelector}</div>
            <InputGroupButton
              size="icon-sm"
              variant="default"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl hover:opacity-80 disabled:opacity-40"
              aria-label="Send message"
              type="submit"
              disabled={!canSend}
            >
              {isSending ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>

        <label htmlFor="chat-message" className="sr-only">Message {recipient}</label>

      </form>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        {sendOnEnter ? "Enter to send · Shift + Enter for a new line" : "Ctrl / ⌘ + Enter to send · Enter for a new line"}
      </p>
    </div>
  );
}
