"use client";

import { useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, FileTextIcon, LoaderCircle, Paperclip, XIcon } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "./ui/input-group";
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentMedia, AttachmentTitle } from "./ui/attachment";
import { Input } from "./ui/input";

type ChatInputProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  disabled?: boolean;
  isSending?: boolean;
  modelName?: string;
};
type AttachmentFile = {
  id: string
  name: string
}
export default function ChatInputSection({
  value, onChange, onSend, disabled = false, isSending = false, modelName,
}: ChatInputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDisabled = disabled || isSending;

  const [files, setFiles] = useState<AttachmentFile[]>([])

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (value.trim() && !isDisabled) onSend();
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (value.trim() && !isDisabled) onSend();
    }
  };
  function onAttach(event: ChangeEvent<HTMLInputElement>) {
    if (isDisabled) return;
    const selected = event.target.files
    if (!selected) {
      return
    }

    setFiles((current) => [
      ...current,
      ...Array.from(selected, (file) => ({
        id: crypto.randomUUID(),
        name: file.name,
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
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose local file previews"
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
                    <AttachmentTitle>{file.name}</AttachmentTitle>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction
                      type="button"
                      disabled={isDisabled}
                      aria-label={`Remove ${file.name}`}
                      onClick={() =>
                        setFiles((current) =>
                          current.filter((item) => item.id !== file.id)
                        )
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
              title="Preview files locally"
              disabled={isDisabled}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="size-4" />
            </InputGroupButton>
            <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">
              {modelName}
            </span>
            <InputGroupButton
              size="icon-sm"
              variant="default"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl hover:opacity-80 disabled:opacity-40"
              aria-label="Send message"
              type="submit"
              disabled={isDisabled || !value.trim()}
            >
              {isSending ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>

        <label htmlFor="chat-message" className="sr-only">Message MyHernes</label>

      </form>
      {files.length > 0 && <p className="mt-2 text-center text-[11px] text-muted-foreground" role="status">Local previews only · Files aren’t sent with your message.</p>}
      <p className="mt-2 text-center text-[11px] text-muted-foreground">Enter to send · Shift + Enter for a new line</p>
    </div>
  );
}
