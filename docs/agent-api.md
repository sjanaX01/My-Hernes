# Create an agent

`POST /v1/create_agent` accepts a flat JSON object:

```json
{
  "name": "Researcher",
  "title": "Research assistant",
  "description": "Finds reliable sources",
  "tools": ["web_search_tool"],
  "system_prompt": "Find and cite sources.",
  "reasoning_effort": "high"
}
```

Only `name` is required. Optional `provider` and `model` use the defaults from
`main_agent.settings` in `~/myhernes.config.json`. Optional `id` uses a newly generated ID when omitted or null.
`title` and `description` default to empty strings; `system_prompt` and
`reasoning_effort` use the configured defaults. Effort accepts `low`, `medium`,
or `high`. Omitted or null `tools` selects the read-only default tools; `[]` selects none.

Success returns HTTP 201 and the saved object's `id`, `name`, `title`,
`description`, `provider`, `model`, `tools`, `system_prompt`, and
`reasoning_effort`. Profiles are saved under `agents.agent` in the per-user
config. This endpoint does not make an LLM request.

Invalid bodies, extra fields (including `path`), and unknown tool names return
422. Unknown providers/models return 404; unconfigured providers return 409.
Storage or creation failures return 500. Providers use saved credentials or
environment variables. The endpoint uses the workspace's bearer authentication.

FastAPI generates the request and response schemas in `/openapi.json` and `/docs`.
Creation requests are serialized within one API process; the JSON store does not
coordinate writes between multiple server processes.

## Agent registry and workspace default

The app loads the profile file at startup without connecting to model providers.
It saves a built-in MyHernes profile on the first load and keeps existing profile
IDs. The JSON retains its `agent` list and also stores `built_in_agent_id` and
`default_agent_id`.

`GET /v1/agent-registry` returns `agents` and both IDs.
`PUT /v1/agent-registry/default` accepts `{"agent_id": "<saved agent ID>"}`.
In the web app, use **Settings → Agents → Default agent**.

New chats without an explicit agent use the saved default. Existing chats keep
their agent. Older chats with no agent ID use the built-in profile and save that
binding on their next turn. Each turn reads the latest profile. New chats follow
the profile's model unless the conversation has a model override. Older chats
keep their saved model selection.


## Context and agent data

`myhernes/core/context.py` estimates the input cost against the selected model's
known context window. It reserves room for output, keeps the current request
and intact tool exchanges, and adds bounded excerpts when older turns fall out
of the prompt. The full transcript stays in the original session. Enable the
`conversation_history` tool on an existing agent to let it search and page
through older messages in its own chat. Oversized requests return HTTP 413
before the provider or tools run.

Each profile has a private file workspace. Enable `allow_shared_workspace` to
give its enabled file tools access to the common folder via `@shared/`.
`GET /v1/agents/{agent_id}/workspace` returns the local directory paths.
In the local web workspace, an agent with `terminal` enabled can request host
shell commands during a streamed turn. Each request shows the exact command,
project directory, and timeout. The shell runs it after approval for that
request. Terminal is an opt-in tool.

`GET /v1/tools` includes `requires_approval` for tools that need a decision
in a local streamed turn. The existing `terminal_approval` event includes
`tool` for these calls. If it includes `question` and optional `choices`,
approve with a `response` string to answer the agent during the current turn.

`GET /v1/agents/{agent_id}/memory` lists and searches notes with `q`, `limit`,
and `offset`. Use `POST` to add a note and `PATCH` or `DELETE` on
`/v1/agents/{agent_id}/memory/{note_id}` to update or forget it. A note has
`note` and `inclusion` fields. With the memory tool enabled, essential notes
can be included in the bounded chat context. Searchable notes are recalled
through the memory tool. Older notes remain searchable after migration.

Open **Settings → Agents** to find the local folders, grant shared access,
edit tool permissions, or manage an agent's memory.

## Load agents

`GET /v1/load_agents` returns a JSON array of saved agents, in file order,
with the same fields as the create response. It returns `[]` when no file exists.
Listing saved profiles does not contact their providers. Invalid storage or a failure to load an agent returns 500.
