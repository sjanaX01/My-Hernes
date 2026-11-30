import type { Provider } from "@/components/models/model-picker";

export type EffortLevel = "low" | "medium" | "high";

export async function loadPreferences(signal?: AbortSignal): Promise<{ theme: string | null; starred_models: string[] | null }> {
  const prefs = await (await request("/v1/preferences", { signal })).json();
  if (prefs.theme && prefs.starred_models) return prefs;
  const theme = localStorage.getItem("myhernes.theme") === "light" ? "light" : "dark";
  const pairs: [string, string][] = [];
  try {
    for (const value of JSON.parse(localStorage.getItem("myhernes.starred-models") || "[]")) {
      const pair = JSON.parse(value);
      if (Array.isArray(pair) && pair.length === 2 && pair.every(item => typeof item === "string")) {
        pairs.push([pair[0], pair[1]]);
      }
    }
  } catch { /* Start with the readable entries in legacy browser storage. */ }
  return (await request("/v1/preferences/import", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme, starred_models: pairs.slice(0, 2000) }),
  })).json();
}

export async function saveTheme(theme: "light" | "dark") {
  await request("/v1/preferences/theme", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme }),
  });
}

export async function saveStar(selection: ModelSelection, starred: boolean): Promise<{ starred_models: string[] }> {
  return (await request("/v1/preferences/star", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...selection, starred }),
  })).json();
}
export type TelegramConnection = { configured: boolean; username: string | null; owner_id: number | null };

export async function telegramConnection(method: "GET" | "PUT" | "DELETE", body?: { token: string; owner_id: number }): Promise<TelegramConnection> {
  return (await request("/v1/integrations/telegram", {
    method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  })).json();
}

export type ProvidersResponse = {
  providers: Provider[];
  default_provider_id: string;
  default_model: string;
};
export type ProviderConnection = {
  provider_id: string;
  name: string;
  kind: "api_key" | "azure" | "local" | "oauth";
  configured: boolean;
  stored: boolean;
  endpoint: string | null;
  deployment: string | null;
};
export type GoogleConnectionSetup = {
  client_id: string; client_secret: string; project: string; location: string; models: string[];
};
export type ModelSelection = { provider_id: string; model: string };
export type ToolPart = {
  type: "tool"; id: string; name: string; args: Record<string, unknown>;
  output: string | null; status: "running" | "done" | "error"; error?: string;
};
export type AttachmentPart = { type: "file" | "image"; filename: string; mime_type: string };
export type MessagePart = { type: "text" | "reasoning"; text: string } | ToolPart | AttachmentPart;
export type UserContent =
  | { type: "text"; text: string }
  | { type: "image"; filename: string; mime_type: string; base64: string }
  | ({ type: "file"; filename: string; mime_type: string } & ({ text: string; base64?: never } | { base64: string; text?: never }));
export type ChatMessage = {
  id: string; role: "user" | "assistant"; content: string; parts: MessagePart[];
  provider_id?: string | null; model?: string | null;
};
export type SessionHistory = ModelSelection & {
  session_id: string; name: string | null; messages: ChatMessage[]; agent_id?: string | null; model_override?: boolean;
  is_primary?: boolean; branched_from?: { session_id: string; message_id: string } | null;
};
export type SessionSummary = ModelSelection & {
  session_id: string; name: string; updated_at: string; message_count: number; agent_id?: string | null;
  is_primary?: boolean;
  last_reply?: string | null;
  last_reply_at?: string | null;
};
export type SessionPointer = { session_id: string; agent_id: string };
export type AgentAvatarConfig = { color: string; symbol: string; image?: string | null };
export type Agent = {
  id: string; name: string; title: string; description: string; provider: string;
  model: string; tools: string[]; system_prompt: string; reasoning_effort: string;
  identity?: string; behavior?: string; avatar?: AgentAvatarConfig | null;
  allow_shared_workspace?: boolean;
};
export type AgentRegistry = { agents: Agent[]; default_agent_id: string | null; built_in_agent_id: string | null };
export type AgentDraft = Omit<Agent, "id" | "reasoning_effort"> & { reasoning_effort: EffortLevel };
export type AgentTool = { name: string; description: string; default_enabled: boolean; requires_approval?: boolean };
export type StreamCompletionRequest = {
  id?: string; content: UserContent[]; session_id?: string | null; provider_id?: string;
  model_id?: string; thinking_effort?: EffortLevel | null; agent_id?: string;
};
export type TerminalApproval = {
  session_id: string; approval_id: string; command: string; cwd: string; timeout: number;
  tool?: string; question?: string; choices?: string[];
};
export type StreamEvent =
  | { type: "session"; data: ModelSelection & { session_id: string; agent_id?: string | null; model_override?: boolean } }
  | { type: "message_start"; data: ModelSelection & { message_id: string } }
  | { type: "text_delta" | "reasoning_delta"; data: { message_id: string; text: string } }
  | { type: "tool_start"; data: { message_id: string; id: string; name: string; args: Record<string, unknown> } }
  | { type: "tool_end"; data: { message_id: string; id: string; name: string; output: string; is_error: boolean } }
  | { type: "terminal_approval"; data: TerminalApproval }
  | { type: "message_complete"; data: { message: ChatMessage } }
  | { type: "turn_complete"; data: { message_id: string; content: string; usage: Record<string, unknown> } }
  | { type: "step_limit"; data: { max_steps: number } }
  | { type: "error"; data: { message: string } };

export class InterruptedTurnError extends Error { }

class WorkspaceRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set("X-MyHernes-Client", "workspace");
  const response = await fetch("/api/workspace" + path, { cache: "no-store", ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body?.detail;
    if (response.status === 409 && response.headers.get("X-MyHernes-Turn") === "interrupted") {
      throw new InterruptedTurnError("The previous turn was interrupted and may have run tools. Review its effects. Sending again will start a new attempt.");
    }
    const validationMessage = Array.isArray(detail)
      ? detail.map(issue => typeof issue?.msg === "string" ? issue.msg : "").filter(Boolean).join(" ")
      : "";
    throw new WorkspaceRequestError(
      typeof detail === "string" ? detail : validationMessage || "Request failed (" + response.status + ").",
      response.status,
    );
  }
  return response;
}
export async function fetchProviders(signal?: AbortSignal, refresh = false): Promise<ProvidersResponse> {
  return (await request("/v1/providers" + (refresh ? "?refresh=true" : ""), { signal })).json();
}
export async function fetchProviderConnections(signal?: AbortSignal): Promise<{ providers: ProviderConnection[] }> {
  return (await request("/v1/connections", { signal })).json();
}

export async function fetchGoogleConnection(signal?: AbortSignal): Promise<{ ready: boolean }> {
  return (await request("/v1/connections/google", { signal })).json();
}

export async function connectProvider(id: string, setup: { key?: string; endpoint?: string; deployment?: string }) {
  await request("/v1/connections/" + encodeURIComponent(id), {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(setup),
  });
}

export async function setupGoogleConnection(setup: GoogleConnectionSetup) {
  await request("/v1/connections/google/setup", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(setup),
  });
}

export async function startProviderSignIn(id: "codex" | "google"): Promise<{ url: string }> {
  return (await request("/v1/connections/" + id + "/start", { method: "POST" })).json();
}

export async function testProviderConnection(id: string) {
  await request("/v1/connections/" + encodeURIComponent(id) + "/test", { method: "POST" });
}

export async function disconnectProvider(id: string) {
  await request("/v1/connections/" + encodeURIComponent(id), { method: "DELETE" });
}
export async function fetchSessions(signal?: AbortSignal): Promise<{ sessions: SessionSummary[]; total: number }> {
  const first: { sessions: SessionSummary[]; total: number } = await (await request("/v1/sessions", { signal })).json();
  if (first.sessions.length >= first.total) return first;

  const sessions = new Map(first.sessions.map(session => [session.session_id, session]));
  let offset = first.sessions.length;
  while (offset < first.total) {
    const page: { sessions: SessionSummary[] } = await (await request("/v1/sessions?offset=" + offset, { signal })).json();
    if (!page.sessions.length) break;
    for (const session of page.sessions) sessions.set(session.session_id, session);
    offset += page.sessions.length;
  }
  return { sessions: [...sessions.values()], total: first.total };
}
export async function fetchAgentRegistry(signal?: AbortSignal): Promise<AgentRegistry> {
  try {
    return (await request("/v1/agent-registry", { signal })).json();
  } catch (error) {
    if (!(error instanceof WorkspaceRequestError) || error.status !== 404) throw error;
    const agents: Agent[] = await (await request("/v1/load_agents", { signal })).json();
    return { agents, default_agent_id: null, built_in_agent_id: null };
  }
}
export async function saveDefaultAgent(agentId: string): Promise<{ default_agent_id: string }> {
  return (await request("/v1/agent-registry/default", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent_id: agentId }),
  })).json();
}
export async function fetchAgentTools(signal?: AbortSignal): Promise<{ tools: AgentTool[] }> {
  return (await request("/v1/tools", { signal })).json();
}
export async function createAgent(draft: AgentDraft): Promise<Agent> {
  return (await request("/v1/create_agent", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft),
  })).json();
}
export async function updateAgent(id: string, changes: Partial<AgentDraft>): Promise<Agent> {
  return (await request("/v1/agents/" + encodeURIComponent(id), {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(changes),
  })).json();
}
export type AgentWorkspaceInfo = { private_path: string; shared_path: string | null };
export type MemoryNote = {
  note_id: string; note: string; inclusion: "searchable" | "essential"; created_at: string;
};
export type MemoryDraft = Pick<MemoryNote, "note" | "inclusion">;
export type MemoryPage = { notes: MemoryNote[]; next_offset: number | null };

function agentPath(agentId: string) {
  return "/v1/agents/" + encodeURIComponent(agentId);
}

export async function deleteAgent(agentId: string): Promise<{ default_agent_id: string }> {
  return (await request(agentPath(agentId), { method: "DELETE" })).json();
}

export function conversationUrl(agentId?: string | null, sessionId?: string | null) {
  const params = new URLSearchParams();
  if (agentId) params.set("agent_id", agentId);
  if (sessionId) params.set("session_id", sessionId);
  return params.size ? "/?" + params.toString() : "/";
}

export async function openPrimarySession(agentId: string, signal?: AbortSignal): Promise<SessionHistory> {
  return (await request(agentPath(agentId) + "/primary-session", { method: "PUT", signal })).json();
}

export async function createSession(agentId: string): Promise<SessionPointer> {
  return (await request(agentPath(agentId) + "/sessions", { method: "POST" })).json();
}

export async function branchSession(sessionId: string, messageId: string): Promise<SessionPointer> {
  return (await request("/v1/sessions/" + encodeURIComponent(sessionId) + "/branch", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message_id: messageId }),
  })).json();
}

export async function compactSession(sessionId: string): Promise<{ compacted: boolean }> {
  return (await request("/v1/sessions/" + encodeURIComponent(sessionId) + "/compact", { method: "POST" })).json();
}

export async function fetchAgentWorkspace(id: string, signal?: AbortSignal): Promise<AgentWorkspaceInfo> {
  return (await request(agentPath(id) + "/workspace", { signal })).json();
}

export async function fetchAgentMemory(id: string, query: string, offset: number, signal?: AbortSignal): Promise<MemoryPage> {
  const params = new URLSearchParams({ q: query, offset: String(offset) });
  return (await request(agentPath(id) + "/memory?" + params, { signal })).json();
}

export async function saveAgentMemory(id: string, note: MemoryDraft, noteId?: string): Promise<MemoryNote> {
  const path = agentPath(id) + "/memory" + (noteId ? "/" + encodeURIComponent(noteId) : "");
  return (await request(path, {
    method: noteId ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(note),
  })).json();
}

export async function removeAgentMemory(id: string, noteId: string): Promise<void> {
  await request(agentPath(id) + "/memory/" + encodeURIComponent(noteId), { method: "DELETE" });
}

export async function downloadArtifact(id: string, filename: string): Promise<void> {
  const response = await request("/v1/artifacts/" + encodeURIComponent(id));
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function deleteSession(id: string): Promise<void> {
  await request("/v1/sessions/" + encodeURIComponent(id), { method: "DELETE" });
}
export async function renameSession(id: string, name: string): Promise<{ session_id: string; name: string }> {
  return (await request("/v1/sessions/" + encodeURIComponent(id), {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
  })).json();
}
export async function fetchSession(id: string, signal?: AbortSignal): Promise<SessionHistory> {
  return (await request("/v1/sessions/" + encodeURIComponent(id), { signal })).json();
}
export async function saveSessionModel(id: string, selection: ModelSelection, signal?: AbortSignal): Promise<void> {
  await request("/v1/sessions/" + encodeURIComponent(id) + "/model", {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selection), signal,
  });
}
export async function answerTerminalApproval(approval: TerminalApproval, approved: boolean, response?: string): Promise<void> {
  const path = `/v1/sessions/${encodeURIComponent(approval.session_id)}/terminal-approvals/${encodeURIComponent(approval.approval_id)}`;
  await request(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approved, response }),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validPart(part: unknown): boolean {
  if (!isRecord(part)) return false;
  if (part.type === "text" || part.type === "reasoning") return typeof part.text === "string";
  if (part.type === "file" || part.type === "image") return typeof part.filename === "string" && typeof part.mime_type === "string";
  return part.type === "tool" && typeof part.id === "string" && typeof part.name === "string"
    && isRecord(part.args) && (part.output === null || typeof part.output === "string")
    && ["running", "done", "error"].includes(String(part.status));
}
function validMessage(value: unknown): boolean {
  return isRecord(value) && typeof value.id === "string" && typeof value.content === "string"
    && ["user", "assistant"].includes(String(value.role))
    && Array.isArray(value.parts) && value.parts.every(validPart);
}
function parseEvent(raw: string): StreamEvent {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("Malformed chat event JSON."); }
  if (!isRecord(value) || !isRecord(value.data)) throw new Error("Invalid chat event.");
  const data = value.data;
  const strings = (...keys: string[]) => keys.every(key => typeof data[key] === "string");
  let valid = false;
  switch (value.type) {
    case "session": valid = strings("session_id", "provider_id", "model")
      && (data.agent_id == null || typeof data.agent_id === "string")
      && (data.model_override === undefined || typeof data.model_override === "boolean"); break;
    case "message_start": valid = strings("message_id", "provider_id", "model"); break;
    case "text_delta": case "reasoning_delta": valid = strings("message_id", "text"); break;
    case "tool_start": valid = strings("message_id", "id", "name") && isRecord(data.args); break;
    case "tool_end": valid = strings("message_id", "id", "name", "output") && typeof data.is_error === "boolean"; break;
    case "terminal_approval": valid = strings("session_id", "approval_id", "command", "cwd")
      && (data.tool === undefined || typeof data.tool === "string")
      && (data.question === undefined || typeof data.question === "string")
      && (data.choices === undefined || Array.isArray(data.choices) && data.choices.every(choice => typeof choice === "string"))
      && typeof data.timeout === "number" && Number.isInteger(data.timeout) && data.timeout > 0; break;
    case "message_complete": valid = validMessage(data.message); break;
    case "turn_complete": valid = strings("message_id", "content") && isRecord(data.usage); break;
    case "step_limit": valid = typeof data.max_steps === "number"; break;
    case "error": valid = strings("message"); break;
  }
  if (!valid) throw new Error("Invalid chat event payload.");
  return value as StreamEvent;
}
export async function streamCompletion(
  payload: StreamCompletionRequest, onEvent: (event: StreamEvent) => void, signal?: AbortSignal,
): Promise<void> {

  const response = await request("/v1/completion/stream", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(payload), signal,
  });

  if (!response.body) throw new Error("The server did not return a chat stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  let doneReceived = false;

  const consume = (frame: string) => {
    const data = frame.split("\n").filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    if (data === "[DONE]") { doneReceived = true; return; }
    const event = parseEvent(data);
    if (event.type === "error") throw new Error(event.data.message);
    if (event.type === "turn_complete") completed = true;
    onEvent(event);
  };
  try {
    while (!doneReceived) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0 && !doneReceived) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        consume(frame);
      }
      if (done) { if (buffer.trim() && !doneReceived) consume(buffer); break; }
    }
    if (!completed || !doneReceived) throw new Error("The response was interrupted before it completed. Reload the conversation to check saved history.");
  } finally {
    await reader.cancel().catch(() => { });
    reader.releaseLock();
  }
}
