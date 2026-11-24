# Chat foundation

Python owns LLM calls, tools, provider discovery, and saved LangChain sessions.
Next.js renders those sessions and sends user actions to the Python API. The
browser stores the appearance preference; it does not persist conversation history.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/providers` | Providers, configuration status, models, and defaults |
| `GET /v1/providers?refresh=true` | Refresh provider catalogs; failures are isolated per provider |
| `GET /v1/sessions` | Paginated conversation summaries with search and sorting |
| `GET /v1/sessions/{id}` | Selected provider/model and structured message history |
| `PUT /v1/agents/{id}/primary-session` | Open or initialize the bot's persistent primary thread |
| `POST /v1/agents/{id}/sessions` | Save a new empty conversation for the bot |
| `POST /v1/sessions/{id}/branch` | Create a session from the transcript through `message_id`, inclusive |
| `POST /v1/sessions/{id}/compact` | Summarize earlier turns for future model calls |
| `PATCH /v1/sessions/{id}/model` | Persist a conversation's model selection without generating |
| `POST /v1/completion/stream` | Stream an agent turn |

Completion requests contain `id` (user message ID), `content`, nullable `session_id`,
`provider_id`, `model_id`, and optional `thinking_effort` (`low`, `medium`, `high`).
Invalid sessions or provider selections return HTTP errors before streaming starts.

The workspace opens the selected bot's primary thread. **New Chat** and `/new`
save independent sessions. **Branch** copies the selected message and earlier
history into a new session for the same bot. Existing conversations stay in the
bot's Sessions list. API callers can continue generating and retrying new chats
with a nullable `session_id` or pass the primary thread's ID explicitly.

Compaction runs automatically as estimated input exceeds 85% of the input budget,
or on demand through `/compact` or **Compact context**. It stores a summary for
the model and retains the full transcript for reading and branching.

`content` is an ordered list of validated blocks. For example:

```json
{
  "provider_id": "google_genai",
  "model_id": "your-selected-model",
  "content": [
    {"type": "text", "text": "Read these files"},
    {"type": "file", "filename": "notes.txt", "mime_type": "text/plain", "text": "Document contents"},
    {"type": "image", "filename": "photo.png", "mime_type": "image/png", "base64": "..."},
    {"type": "file", "filename": "report.pdf", "mime_type": "application/pdf", "base64": "..."}
  ]
}
```

Base64 values contain raw base64, without a data-URL prefix. Text files can use
either `text` or base64 UTF-8, never both. Images support PNG, JPEG, GIF, and WebP.
Binary documents currently support PDF; other files must be UTF-8 text. The limit
is 10 MiB per file, 20 MiB combined content, and 16 blocks per request. A message
can contain only attachments. Unsupported formats and malformed payloads return
HTTP 422. The legacy `text` request field remains accepted by itself.

The API builds a full `HumanMessage` before calling the agent. Text-file contents
become text blocks; images and PDFs use LangChain's standard multimodal blocks.
Image/PDF interpretation requires a model that supports that input. The original
model-ready payload is stored in the session; UI history returns attachment names
and MIME types without duplicating the binary data. Existing attachment chips are
used for composing messages and displaying saved attachments. Failed submissions
restore the draft and selected files.

Every SSE frame has one JSON envelope: `{ "type": "...", "data": { ... } }`.
Payloads are validated with Pydantic before sending, and checked again by the
TypeScript client. The event sequence is:

1. `session`: the backend's session ID and selected provider/model.
2. `message_start`: stable assistant message ID and model provenance.
3. `reasoning_delta`, `text_delta`, `tool_start`, `tool_end`, each associated with
   that assistant message. Tool events also carry a stable tool call ID.
4. `message_complete`: the canonical structured message, including tool results.
5. Repeat steps 2–4 for additional tool rounds.
6. `turn_complete`: the turn has been saved, followed by `data: [DONE]`.

A local stream can emit `terminal_approval` before `tool_start` for an agent
with `terminal` enabled. The event gives the session ID, approval ID, command,
working directory, and command timeout. The workspace answers once with
`POST /v1/sessions/{id}/terminal-approvals/{approval_id}` and `{"approved":true}`
or `{"approved":false}`. An unanswered request expires after 90 seconds.

`error` means generation failed. Partial messages are rolled back and the frontend
reconciles against stored history. `step_limit` reports the agent's existing step
limit. A network EOF without both completion markers is treated as interrupted.

Each UI message has `id`, `role`, `content`, ordered `parts`, and optional
`provider_id`/`model`. Parts are `text`, `reasoning`, or `tool`; tool parts include
arguments, output, and `running`/`done`/`error` status. Live and reloaded messages
use the same serializer. Original provider content remains intact for future LLM
context, including signed reasoning. Older session files are normalized when read.
Reasoning appears only when the provider supplies it; no extra LLM JSON formatting
is required. Tool results retain the agent's existing context-size cap.

## Run locally

From the repository root:

```powershell
.venv/Scripts/python.exe -m uvicorn api.v1.api:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In another terminal:

```powershell
cd web
bun run dev --hostname localhost
```

This version serves one workspace owned by one operating-system user. Bind both
servers to loopback and run one Python worker. The browser calls the same-origin
Next.js endpoint at `/api/workspace/v1/...`. It verifies the loopback socket,
Host and browser origin, and forwards requests with the workspace token. Keep
this local gateway off reverse proxies, tunnels and shared-user hosts. A public
service needs individual sign-in, per-user storage and distributed limits first.

At startup, the API generates a private token at `~/.myhernes/api-token`.
Trusted native clients authenticate with `Authorization: Bearer <token>`.
Alternatively, supply the same random `MYHERNES_API_TOKEN` (at least 32 printable
ASCII characters) to both processes. `MYHERNES_API_URL` selects a loopback
upstream for Next.js (default `http://127.0.0.1:8000`). Keep the token out of
browser environment variables. Only health and state-validated local OAuth
callbacks are accessible directly without the token.

Reuse the same user-message `id` on a transport retry. Completed turns replay
their original message IDs and tool results, including after an API restart.
A reused ID with a changed payload or an overlapping turn returns 409. If a
process stops partway through a turn, MyHernes preserves a receipt. Review
side effects before deliberately submitting a new message ID. Each workspace
can start 30 turns per minute and run three simultaneously. A 429 response
includes the retry delay. The gateway also caps incoming JSON at 30 MiB and
limits API traffic to 300 requests per minute with 24 simultaneous requests.

`GET /v1/sessions` accepts `limit` (1-100, default 50), `offset`,
`q`, `agent_id` and `sort` (recent, oldest, name). `total` counts matching
sessions. Session files remain authoritative. The API lazily builds a SQLite
summary index in the session directory and refreshes changed entries.

## Verification

```powershell
.venv/Scripts/python.exe -m unittest discover -s tests -v
cd web
bun run test
bunx tsc --noEmit
bun run build
```
