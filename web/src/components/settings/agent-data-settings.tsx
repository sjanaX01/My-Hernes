"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchAgentMemory, fetchAgentWorkspace, removeAgentMemory, saveAgentMemory, updateAgent,
  type Agent, type AgentWorkspaceInfo, type MemoryDraft, type MemoryPage,
} from "@/lib/api";

const emptyDraft: MemoryDraft = { note: "", inclusion: "searchable" };

export function AgentDataSettings({ agent, onUpdate }: { agent: Agent; onUpdate: (agent: Agent) => void }) {
  const id = useId();
  const [workspace, setWorkspace] = useState<AgentWorkspaceInfo | null>(null);
  const [workspaceError, setWorkspaceError] = useState("");
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const [page, setPage] = useState<MemoryPage | null>(null);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<MemoryDraft>(emptyDraft);
  const [editing, setEditing] = useState<string>();
  const [removeTarget, setRemoveTarget] = useState<string>();
  const [savingNote, setSavingNote] = useState(false);
  const [memoryError, setMemoryError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchAgentWorkspace(agent.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setWorkspace(result);
    }).catch(reason => {
      if (!controller.signal.aborted) setWorkspaceError(reason.message);
    });
    return () => controller.abort();
  }, [agent.id, agent.allow_shared_workspace]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAgentMemory(agent.id, query.trim(), offset, controller.signal).then(result => {
      if (!controller.signal.aborted) setPage(result);
    }).catch(reason => {
      if (!controller.signal.aborted) setMemoryError(reason.message);
    });
    return () => controller.abort();
  }, [agent.id, query, offset, revision]);

  async function changeSharing(allowShared: boolean) {
    setSavingWorkspace(true);
    setWorkspaceError("");
    try {
      onUpdate(await updateAgent(agent.id, { allow_shared_workspace: allowShared }));
    } catch (reason) {
      setWorkspaceError(reason instanceof Error ? reason.message : "Could not update workspace access.");
    } finally {
      setSavingWorkspace(false);
    }
  }

  function resetEditor() {
    setEditing(undefined);
    setDraft(emptyDraft);
  }

  async function mutateMemory(noteToRemove?: string) {
    setSavingNote(true);
    setMemoryError("");
    try {
      if (noteToRemove) {
        await removeAgentMemory(agent.id, noteToRemove);
        setRemoveTarget(undefined);
      } else {
        await saveAgentMemory(agent.id, draft, editing);
      }
      resetEditor();
      setOffset(0);
      setRevision(value => value + 1);
    } catch (reason) {
      setMemoryError(reason instanceof Error ? reason.message : "Could not update agent memory.");
    } finally {
      setSavingNote(false);
    }
  }

  function saveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.note.trim() && !savingNote) void mutateMemory();
  }

  return (
    <div className="space-y-5 pt-4">
      <section className="space-y-2">
        <h4 className="text-sm font-medium">File workspace</h4>
        {workspace && <p className="select-all break-all rounded-md bg-background p-2 font-mono text-xs">{workspace.private_path}</p>}
        <div className="flex items-center gap-2">
          <Checkbox id={id + "-shared"} checked={agent.allow_shared_workspace ?? false}
            disabled={savingWorkspace} onCheckedChange={value => void changeSharing(value === true)} />
          <Label htmlFor={id + "-shared"}>Allow access to the shared workspace</Label>
        </div>
        {agent.allow_shared_workspace && workspace?.shared_path && (
          <p className="select-all break-all rounded-md bg-background p-2 font-mono text-xs">{workspace.shared_path}</p>
        )}
        {workspaceError && <p role="alert" className="text-sm text-destructive">{workspaceError}</p>}
      </section>

      <section className="space-y-3 border-t border-border pt-4">
        <h4 className="text-sm font-medium">Memory</h4>
        <p className="text-xs text-muted-foreground">
          {agent.tools.includes("memory")
            ? "Essential notes can appear in chat context. Searchable notes are available through the memory tool."
            : "Enable the memory tool for this agent to use these notes in chats."}
        </p>
        <Input aria-label="Search memory" placeholder="Search notes…" maxLength={250} value={query}
          onChange={event => { setMemoryError(""); setPage(null); setOffset(0); setQuery(event.target.value); }} />
        {page ? (
          <ul className="space-y-2">
            {page.notes.length === 0 && <li className="text-sm text-muted-foreground">No matching notes.</li>}
            {page.notes.map(item => (
              <li key={item.note_id} className="rounded-md border border-border bg-background p-3">
                <p className="whitespace-pre-wrap break-words text-sm">{item.note}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs text-muted-foreground">{item.inclusion === "essential" ? "Essential" : "Searchable"}</span>
                  <div className="flex gap-1">
                    {removeTarget === item.note_id ? <>
                      <Button type="button" size="sm" variant="ghost" disabled={savingNote} onClick={() => setRemoveTarget(undefined)}>Cancel</Button>
                      <Button type="button" size="sm" variant="destructive" disabled={savingNote}
                        onClick={() => void mutateMemory(item.note_id)}>Forget note</Button>
                    </> : <>
                      <Button type="button" size="sm" variant="ghost" disabled={savingNote} onClick={() => {
                        setRemoveTarget(undefined);
                        setEditing(item.note_id);
                        setDraft({ note: item.note, inclusion: item.inclusion });
                      }}>Edit</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={savingNote}
                        onClick={() => setRemoveTarget(item.note_id)}>Forget</Button>
                    </>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : !memoryError && <p role="status" className="text-sm text-muted-foreground">Loading memory…</p>}
        {(offset > 0 || page?.next_offset != null) && (
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 8))}>Previous</Button>
            <Button type="button" size="sm" variant="outline" disabled={page?.next_offset == null}
              onClick={() => { if (page?.next_offset != null) setOffset(page.next_offset); }}>Next</Button>
          </div>
        )}
        <form className="space-y-2" onSubmit={saveNote}>
          <Label htmlFor={id + "-note"}>{editing ? "Edit note" : "Add a note"}</Label>
          <Textarea id={id + "-note"} value={draft.note} maxLength={1200} rows={2}
            onChange={event => setDraft(current => ({ ...current, note: event.target.value }))} />
          <div className="flex flex-wrap gap-2">
            <NativeSelect aria-label="Memory inclusion" value={draft.inclusion}
              onChange={event => setDraft(current => ({ ...current, inclusion: event.target.value === "essential" ? "essential" : "searchable" }))}>
              <NativeSelectOption value="searchable">Searchable</NativeSelectOption>
              <NativeSelectOption value="essential">Essential</NativeSelectOption>
            </NativeSelect>
            <Button type="submit" size="sm" disabled={!draft.note.trim() || savingNote}>{editing ? "Save note" : "Add note"}</Button>
            {editing && <Button type="button" size="sm" variant="ghost" disabled={savingNote} onClick={resetEditor}>Cancel edit</Button>}
          </div>
        </form>
        {memoryError && <p role="alert" className="text-sm text-destructive">{memoryError}</p>}
      </section>
    </div>
  );
}
