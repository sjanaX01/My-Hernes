export type EffortLevel = "low" | "medium" | "high";
export type Model = { id: string; name: string; context_window?: number | null };
export type ProviderGroup = {
  provider_id: string; name: string; configured: boolean; models: Model[]; error?: string | null;
};
export type ProvidersResponse = {
  providers: ProviderGroup[]; default_provider_id: string; default_model: string;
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
  session_id: string; name: string | null; messages: ChatMessage[]; agent_id?: string | null;
};
export type SessionSummary = ModelSelection & {
  session_id: string; name: string; updated_at: string; message_count: number; agent_id?: string | null;
};
export type AgentAvatarConfig = { color: string; symbol: string; image?: string | null };
export type Agent = {
  id: string; name: string; title: string; description: string; provider: string;
  model: string; tools: string[]; system_prompt: string; reasoning_effort: string;
  identity?: string; behavior?: string; avatar?: AgentAvatarConfig | null;
};
export type AgentDraft = Omit<Agent, "id" | "reasoning_effort"> & { reasoning_effort: EffortLevel };
export type AgentTool = { name: string; description: string };
export type StreamCompletionRequest = {
  id?: string; content: UserContent[]; session_id?: string | null; provider_id: string;
  model_id: string; thinking_effort?: EffortLevel | null; agent_id?: string | null;
};
export type StreamEvent =
  | { type: "session"; data: ModelSelection & { session_id: string; agent_id?: string | null } }
  | { type: "message_start"; data: ModelSelection & { message_id: string } }
  | { type: "text_delta" | "reasoning_delta"; data: { message_id: string; text: string } }
  | { type: "tool_start"; data: { message_id: string; id: string; name: string; args: Record<string, unknown> } }
  | { type: "tool_end"; data: { message_id: string; id: string; name: string; output: string; is_error: boolean } }
  | { type: "message_complete"; data: { message: ChatMessage } }
  | { type: "turn_complete"; data: { message_id: string; content: string; usage: Record<string, unknown> } }
  | { type: "step_limit"; data: { max_steps: number } }
  | { type: "error"; data: { message: string } };

export class InterruptedTurnError extends Error {}

export async function request(path: string, init?: RequestInit): Promise<Response> {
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
    throw new Error(typeof detail === "string" ? detail : validationMessage || "Request failed (" + response.status + ").");
  }
  return response;
}
export async function fetchProviders(signal?: AbortSignal, refresh = false): Promise<ProvidersResponse> {
  return (await request("/v1/providers" + (refresh ? "?refresh=true" : ""), { signal })).json();
}
export async function fetchSessions(signal?: AbortSignal, options: { limit?: number; offset?: number; q?: string; agent_id?: string; sort?: string } = {}): Promise<{ sessions: SessionSummary[]; total: number }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) if (value !== undefined) query.set(key, String(value));
  return (await request("/v1/sessions?" + query, { signal })).json();
}
export async function fetchAgents(signal?: AbortSignal): Promise<Agent[]> {
  return (await request("/v1/load_agents", { signal })).json();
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
    case "session": valid = strings("session_id", "provider_id", "model") && (data.agent_id == null || typeof data.agent_id === "string"); break;
    case "message_start": valid = strings("message_id", "provider_id", "model"); break;
    case "text_delta": case "reasoning_delta": valid = strings("message_id", "text"); break;
    case "tool_start": valid = strings("message_id", "id", "name") && isRecord(data.args); break;
    case "tool_end": valid = strings("message_id", "id", "name", "output") && typeof data.is_error === "boolean"; break;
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
