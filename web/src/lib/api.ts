export type EffortLevel = "low" | "medium" | "high";

export type Model = {
  id: string;
  name: string;
  context_window?: number | null;
  supported_efforts?: EffortLevel[];
};

export type ProviderGroup = {
  provider_id: string;
  name: string;
  configured: boolean;
  env_key?: string;
  base_url?: string | null;
  models: Model[];
};

export type ProvidersResponse = {
  providers: ProviderGroup[];
  default_provider_id: string;
  default_model: string;
};

export type StreamCompletionRequest = {
  id?: string;
  text: string;
  session_id?: string | null;
  provider_id: string;
  model_id: string;
  thinking_effort?: EffortLevel | null;
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export async function fetchProviders(signal?: AbortSignal): Promise<ProvidersResponse> {
  const res = await fetch(`${API_BASE_URL}/v1/providers`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Failed to load providers (${res.status})`);
  }

  return res.json();
}

export async function streamCompletion(
  payload: StreamCompletionRequest,
  onChunk: (textChunk: string, sessionId?: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/completion/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Streaming error (${res.status})`);
  }

  if (!res.body) {
    throw new Error("ReadableStream is not supported in this browser.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    // Keep the last potentially incomplete chunk in the buffer
    buffer = events.pop() || "";

    for (const event of events) {
      const line = event.trim();
      if (!line.startsWith("data:")) continue;

      const dataStr = line.slice(5).trim();
      if (dataStr === "[DONE]") return;

      try {
        const parsed = JSON.parse(dataStr);
        if (typeof parsed.text === "string") {
          onChunk(parsed.text, parsed.session_id);
        }
      } catch (e) {
        console.warn("Malformed SSE JSON chunk:", dataStr, e);
      }
    }
  }
}