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
`config.json`. Optional `id` uses a newly generated ID when omitted or null.
`title` and `description` default to empty strings; `system_prompt` and
`reasoning_effort` use the configured defaults. Effort accepts `low`, `medium`,
or `high`. Omitted or null `tools` selects the read-only default tools; `[]` selects none.

Success returns HTTP 201 and the saved object's `id`, `name`, `title`,
`description`, `provider`, `model`, `tools`, `system_prompt`, and
`reasoning_effort`. The configuration is appended under the `agent` list in the
project's `agent.json`. This endpoint does not make an LLM request.

Invalid bodies, extra fields (including `path`), and unknown tool names return
422. Unknown providers/models return 404; unconfigured providers return 409.
Storage or creation failures return 500. Credentials come from the server's
environment. The endpoint uses the existing app's authentication configuration.

FastAPI generates the request and response schemas in `/openapi.json` and `/docs`.
Creation requests are serialized within one API process; the JSON store does not
coordinate writes between multiple server processes.

## Load agents

`GET /v1/load_agents` returns a JSON array of saved agents, in file order,
with the same fields as the create response. It returns `[]` when no file exists.
Listing saved profiles does not contact their providers. Invalid storage or a failure to load an agent returns 500.
