"use client";

import {
  useRef,
  type ClipboardEvent,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  ArrowUp,
  FileText,
  Image,
  LoaderCircle,
  MessageSquarePlus,
  Paperclip,
  Plus,
  X
} from "lucide-react";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ACCEPTED_FILES, type AttachmentFile } from "@/lib/user-content";
import { Input } from "../ui/input";

type ConversationComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onNewConversation?: () => void;
  disabled?: boolean;
  sendDisabled?: boolean;
  isSending?: boolean;
  modelSelector?: ReactNode;
  contextAction?: ReactNode;
  feedback?: ReactNode;
  files: AttachmentFile[];
  onFilesChange: Dispatch<SetStateAction<AttachmentFile[]>>;
};

export default function ChatComposer({
  value,
  onChange,
  onSend,
  onNewConversation,
  disabled = false,
  sendDisabled = false,
  isSending = false,
  modelSelector,
  contextAction,
  feedback,
  files,
  onFilesChange,
}: ConversationComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDisabled = disabled || isSending;
  const canSend = !isDisabled && !sendDisabled && Boolean(value.trim() || files.length);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSend) onSend();
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function addFiles(selected: FileList | null) {
    if (isDisabled || !selected?.length) return;
    const attachments = Array.from(selected, file => ({ id: crypto.randomUUID(), file }));
    onFilesChange(current => [...current, ...attachments]);
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (isDisabled || !event.clipboardData.files.length) return;
    addFiles(event.clipboardData.files);
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
  }

  return (
    <div className="mx-auto w-full max-w-4xl shrink-0 px-4 pt-2 pb-4 sm:px-6 sm:pb-6">
      {feedback && <div className="mb-2 space-y-1.5">{feedback}</div>}
      <form
        aria-label="Conversation composer"
        onSubmit={submit}
        className="@container/composer overflow-hidden rounded-[20px] border border-border bg-card text-card-foreground"
      >
        <Input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILES}
          aria-label="Choose files"
          hidden
          disabled={isDisabled}
          onChange={event => {
            addFiles(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
        />

        {files.length > 0 && (
          <AttachmentGroup role="group" aria-label="Attachments" className="gap-2 px-3 pt-3 pb-1">
            {files.map(({ id, file }) => {
              const FileIcon = file.type.startsWith("image/") ? Image : FileText;
              return (
                <Attachment key={id} size="xs" className="max-w-60 min-w-0 flex-nowrap gap-1 bg-background px-1">
                  <AttachmentMedia className="bg-muted/70 text-muted-foreground">
                    <FileIcon aria-hidden="true" />
                  </AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle title={file.name}>{file.name}</AttachmentTitle>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction
                      type="button"
                      className="text-muted-foreground"
                      disabled={isDisabled}
                      aria-label={`Remove ${file.name}`}
                      onClick={() => onFilesChange(current => current.filter(item => item.id !== id))}
                    >
                      <X aria-hidden="true" />
                    </AttachmentAction>
                  </AttachmentActions>
                </Attachment>
              );
            })}
          </AttachmentGroup>
        )}

        <label htmlFor="chat-message" className="sr-only">Message MyHernes</label>
        <textarea
          id="chat-message"
          value={value}
          onChange={event => onChange(event.target.value)}
          placeholder="Write a message…"
          onKeyDown={keyDown}
          onPaste={paste}
          rows={2}
          disabled={isDisabled}
          className="block max-h-[min(13rem,35dvh)] min-h-18 w-full resize-none field-sizing-content overflow-y-auto bg-transparent px-4 py-3.5 text-sm leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-60"
        />

        <div className="flex min-w-0 items-center gap-2  bg-muted/40 px-2.5 py-2 dark:bg-muted/25">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button type="button" variant="outline" size="icon-sm" className="rounded-[10px] text-muted-foreground" />}
              aria-label="Composer actions"
              title="Composer actions"
              disabled={isDisabled}
            >
              <Plus aria-hidden="true" className="size-4.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" sideOffset={10} className="w-44 rounded-xl border border-border p-1 shadow-lg ring-0">
              <DropdownMenuItem onClick={() => fileInputRef.current?.click()} className="rounded-lg">
                <Paperclip aria-hidden="true" /> Attach files
              </DropdownMenuItem>
              {onNewConversation && <>
                <DropdownMenuSeparator className="mx-1" />
                <DropdownMenuItem onClick={onNewConversation} className="rounded-lg">
                  <MessageSquarePlus aria-hidden="true" /> New conversation
                </DropdownMenuItem>
              </>}
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="min-w-0 flex-1">{modelSelector}</div>

          <div className="flex shrink-0 items-center gap-1.5">
            {contextAction}
            <Button
              type="submit"
              size="sm"
              aria-label={isSending ? "Sending message" : "Send message"}
              aria-keyshortcuts="Enter"
              title="Enter to send · Shift + Enter for a new line"
              disabled={!canSend}
              className="min-w-8 min-h-8 gap-1.5 rounded-full px-2 "
            >
              {isSending
                ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
                : <ArrowUp aria-hidden="true" className="size-4" />}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
