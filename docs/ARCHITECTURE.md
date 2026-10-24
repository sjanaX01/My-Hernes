# myhernes — Architecture Blueprint

A personal AI agent system in the spirit of Hermes Agent (Nous Research) and OpenClaw, built in Python. This document describes how the system should be structured, what each component is responsible for, and how they talk to each other. It is meant to be a living reference — update it as design decisions change.

## 1. Design principles

Before any component design, it's worth fixing the principles that both Hermes and OpenClaw actually follow, because they explain *why* the architecture looks the way it does rather than just *what* it looks like.

The system should be **model-agnostic**: the reasoning core never hard-codes a provider. You've already started this correctly with `providers/provider_manager.py` — every capability (chat, tool-calling, vision) should be reachable through the same provider interface regardless of whether the backend is OpenAI, Anthropic, OpenRouter, or a local Ollama model.

It should be **channel-agnostic**: the agent's "mind" doesn't know or care whether a message came from Telegram, a CLI, or Slack. A gateway process normalizes every inbound message into one internal format before it ever reaches the brain, and normalizes responses back out.

It should separate a **trusted control plane from untrusted execution** — this is OpenClaw's core security framing and it's the right one to copy. The gateway and the reasoning loop are trusted; anything that executes arbitrary code, shell commands, or third-party tools runs in a sandboxed, policy-checked boundary that can't reach your secrets or filesystem unless explicitly granted.

It should treat **memory as a first-class subsystem**, not an afterthought bolted onto the prompt. Hermes's "closed learning loop" — session history, curated long-term memory, and self-written skills — is the single biggest differentiator between a chatbot and something that feels like it's actually your assistant.

Finally, it should be **local-first and cheap to run**. Both reference projects go out of their way to run on a $5 VPS or a laptop. SQLite over Postgres, file-based job stores over a message broker, until you actually need to scale — resist the urge to over-engineer this early.

## 2. System overview

```mermaid
flowchart TB
    subgraph Channels["Channel Adapters"]
        CLI[CLI / TUI]
        TG[Telegram]
        DC[Discord]
        SL[Slack]
        WA[WhatsApp / Signal]
    end

    subgraph Gateway["Gateway — trusted control plane"]
        Router[Message Router / Normalizer]
        SessionMgr[Session Manager]
        Policy[Auth & Policy Engine]
    end

    subgraph Core["Agent Core"]
        Brain[Brain — reasoning loop]
        ToolExec[Tool Executor]
        SubMgr[Sub-agent Manager]
    end

    subgraph Providers["Model Provider Layer"]
        P1[OpenAI / Anthropic / OpenRouter]
        P2[Local — Ollama / vLLM]
    end

    subgraph Memory["Memory & Storage"]
        Short[Session Memory]
        Long[Long-term Memory — SQLite FTS5 + optional vectors]
        Profile[User Profile / Preferences]
    end

    subgraph Tools["Tools, Skills & MCP — untrusted execution"]
        BuiltIn[Built-in Tools]
        Skills[Skill Library]
        MCP[MCP Servers]
        Sandbox[Sandboxed Backends — Docker / subprocess]
    end

    subgraph Scheduler["Scheduler"]
        Cron[Cron Engine]
        JobStore[(Job Store)]
    end

    Channels --> Router
    Router --> SessionMgr --> Brain
    Policy --- Router
    Brain --> Providers
    Brain --> ToolExec --> Tools
    Brain --> SubMgr
    SubMgr --> Brain
    Brain <--> Memory
    Cron --> JobStore
    JobStore --> Router
    ToolExec --> Sandbox
```

Everything upstream of the dotted "untrusted execution" boundary (channels, gateway, brain) is code you fully trust. Everything inside `Tools` is where arbitrary, possibly-third-party code runs, and it's the one place where a permission/sandboxing model is non-negotiable.

## 3. Component-by-component

### 3.1 Gateway (control plane)

A single always-on process that is the front door for everything. It does three jobs: receives events from every connected channel, normalizes them into one internal `Message` schema (sender, channel, session id, content, attachments, timestamp), and routes them to the right session in the Agent Core. It also owns cross-cutting policy — who is allowed to talk to the agent, rate limiting, and which tools a given channel/user is allowed to trigger (you probably don't want a random Discord server member to be able to run shell commands on your machine, but you do want that from your own CLI).

This is the piece both Hermes ("unified gateway process") and OpenClaw ("local control plane for sessions, tools, events, and channel connections") converge on independently, so it's worth building deliberately rather than letting it emerge implicitly from your channel adapters.

### 3.2 Channel adapters

One adapter per platform (CLI, Telegram, Discord, Slack, WhatsApp/Signal via a bridge like `whatsapp-web.js` or a bot API, iMessage on macOS only). Each adapter's only job is translating platform-specific events into the gateway's normalized `Message` format and rendering the agent's replies back into that platform's format (markdown vs. blocks vs. plain text, file attachments, etc.). Adapters should be independently loadable/disable-able — the gateway shouldn't know or care how many are running.

Build these last, and build only one (CLI) until the core loop, memory, and tools are solid. A second channel is what forces you to actually generalize the `Message` schema instead of accidentally baking Telegram-specific fields into your core.

### 3.3 Session manager

Tracks conversation state per (channel, user, thread). Decides what "the current conversation" means — for a CLI that's usually one continuous session; for a group Discord channel it might be a rolling window; for Telegram DMs it's per-user. This is also where you implement Hermes's "conversation continuity across platforms" — a session can, if you choose, follow a user across channels rather than being siloed per-channel.

### 3.4 Brain (reasoning loop)

Your `core/brain.py` is the right seam. This is the actual agent loop: assemble context (system prompt + retrieved memory + tool schemas + recent turns) → call the model provider → if the model requests a tool call, dispatch to the Tool Executor and feed the result back → repeat until the model produces a final answer → write anything memory-worthy back to storage. This is a standard ReAct/function-calling loop; the sophistication is entirely in what you feed into the context window and what you do with tool results, not in the loop mechanics themselves.

Key decisions to make explicitly here (not accidentally): a max-iteration cap per turn (runaway tool-call loops are the #1 way agents burn money), a token/cost budget per turn, and a clear contract for what happens when a tool errors.

### 3.5 Tool executor & tool interface

A tool is a name, a JSON-schema-described input, a Python callable, and a declared trust level (safe/auto-run vs. needs-approval). Your `core/tools.py` currently has an empty `Tool` class — that's the right shape to grow: an abstract base with `.name`, `.description`, `.schema`, and `.run(**kwargs)`, plus a registry (mirror the pattern you already built in `provider_manager.py` — it's a solid design, reuse it for tools too).

Built-in tools to plan for early: web search/fetch, file read/write (scoped to a workspace directory, never the whole filesystem), shell/subprocess execution (behind the approval framework), a calculator/code-execution tool, and a memory read/write tool the model can call explicitly. Everything beyond that — calendar, email, browser control — is a plugin, not a built-in.

### 3.6 MCP integration

Both reference systems treat MCP (Model Context Protocol) as the extension mechanism for third-party tools rather than reinventing one. Use the official `mcp` Python SDK as an MCP *client* inside your Tool Executor: any configured MCP server's tools get pulled into the same tool registry as your built-ins, so the Brain doesn't need to know the difference. This gets you the entire existing MCP server ecosystem for free instead of writing bespoke integrations for every service.

### 3.7 Skills / procedural memory

A skill is a saved, reusable procedure — a markdown file with instructions plus optionally a small script — that the agent either loads because it's relevant to the current task, or writes for itself after successfully doing something complex, so it doesn't have to re-derive the approach next time. This is what Hermes means by "autonomous skill creation" and it's the mechanism that makes the system feel like it's actually learning rather than just accumulating chat logs. Compatibility with the emerging `agentskills.io` format is worth targeting so you can pull in community skills later, but roll your own minimal version first (frontmatter + instructions, loaded by keyword/embedding match against the current task).

### 3.8 Sub-agent manager

Lets the Brain spawn an isolated child agent — its own context window, its own tool access, a narrower task — for a parallelizable sub-task (e.g., "summarize these 5 documents" spawns 5 sub-agents concurrently rather than doing it serially in one context). The parent gets back only the sub-agent's final result, not its full transcript, which is what keeps the parent's context small. Implement this as: a function the Brain can call (`spawn_subagent(task, tools, model)`) that runs another instance of the same agent loop in a separate async task or process, with its own memory scope, and returns a structured result. Start with in-process `asyncio` tasks; only move to real process/container isolation (Hermes's Docker/SSH/Modal/Vercel Sandbox backends) once you need actual resource or security isolation.

### 3.9 Memory system

Three tiers, matching what Hermes actually does:

*Session memory* — the raw recent turns, held in memory or a lightweight table, fed directly into context.

*Long-term memory* — a persistent store of summarized past sessions and explicitly-saved facts, retrieved by search rather than always injected. SQLite with FTS5 (exactly what Hermes uses) is the right starting point — full-text search is enough for a personal agent and avoids standing up a vector database prematurely. Add embeddings/a vector index later only if keyword search proves insufficient.

*User profile* — a structured, continuously-updated model of the user (preferences, recurring context, standing facts) that's small enough to always include in the system prompt rather than retrieve on demand. Hermes calls this "dialectic user modeling" via their Honcho integration; you can build a much simpler version yourself as a single evolving document the agent updates after sessions.

Design the write path deliberately: decide *when* the agent commits something to long-term memory (end of session summarization is the simplest and most reliable trigger) rather than trying to decide turn-by-turn, which is where a lot of naive implementations get noisy or inconsistent.

### 3.10 Scheduler (cron)

A background process that stores jobs (natural-language-defined, parsed once into a cron expression + a task prompt) and, on trigger, spawns an agent turn as if the user had sent that prompt, then delivers the result to a configured channel. This is a queue/worker pattern, not something to bolt onto the main gateway loop: `APScheduler` with a SQLite job store is a reasonable, boring, correct choice for a single-machine deployment. The job store needs to survive restarts — this is the most common thing people get wrong on first pass (in-memory schedulers that forget every job on redeploy).

### 3.11 Security & sandboxing

The permission model needs at least three tiers: tools that always auto-run (read-only, no side effects), tools that require a one-time approval per session, and tools that require approval every single time (destructive filesystem ops, sending messages/emails on your behalf, anything touching money). Store this as policy config, not scattered `if` statements in tool code. For actual code/shell execution, don't run it in the same process as your gateway — a subprocess with a restricted working directory is the minimum bar; a Docker container with no network access by default is the real bar once you're running anything you didn't write yourself.

### 3.12 Storage layer

SQLite is sufficient for a single-user personal agent for a long time — sessions, memory, job store, and skill index can all live in one file or a few tables. Keep the schema migrations-managed from day one (even a tiny `alembic` setup, or hand-rolled versioned migration scripts) so you're not afraid to change your data model as the design evolves.

### 3.13 Observability

Minimum viable: structured logging of every agent turn (tokens in/out, cost, tools called, latency) to a local table, plus a simple CLI command to view recent turns/cost. This is what lets you actually debug "why did it do that" six weeks in, and it's cheap to add now versus expensive to retrofit.

## 4. Data flow, end to end

A message arrives at a channel adapter, gets normalized and handed to the gateway's router, which resolves it to a session. The session manager loads recent history plus a memory-retrieval query into context and hands off to the Brain. The Brain calls the current model provider with the assembled context and the available tool schemas (built-ins, MCP, loaded skills). If the model returns a tool call, the Tool Executor checks the permission tier, runs it (locally, sandboxed, or as a spawned sub-agent for parallel work), and the result goes back into the loop. Once the model returns a final answer, it's sent back through the router to the originating channel adapter for delivery, and anything memory-worthy is written to long-term storage asynchronously so it doesn't block the reply. The scheduler runs as a separate process that injects synthetic "user" turns into this same pipeline on a timer, so it never needs its own separate code path for actually running the agent.

## 5. Suggested tech stack (Python-first)

Given what's already in your repo, here's a stack that stays consistent with it rather than fighting it: `langchain` or provider SDKs directly for the provider layer (you're already using LangChain's `init_chat_model` — fine to keep, though many people eventually strip it out in favor of thin direct SDK wrappers once they need fine control over tool-calling; that's a decision to make consciously later, not now), `asyncio` + `FastAPI` for the gateway process (FastAPI even if you're not exposing HTTP externally — it gives you a clean internal structure and an easy local admin/debug API for free), `APScheduler` for cron, `SQLite` (via `sqlmodel` or raw `sqlite3` + FTS5) for storage, the official `mcp` Python SDK for MCP client support, `python-telegram-bot` / `discord.py` / `slack-bolt` for channel adapters as you add them, `docker` SDK for Python when you get to sandboxed execution, `uv` for packaging (already set up), and `pytest` for testing. Keep dependencies minimal until a component actually needs one — the empty `dependencies = []` in your `pyproject.toml` is a fine place to still be.

## 6. How your current skeleton maps onto this

`providers/` with `provider_manager.py`'s registry pattern is exactly right — keep it, and apply the same registry pattern to `core/tools.py` once you flesh it out. `core/brain.py` is your reasoning loop seam (section 3.4). `core/agent.py` should become the orchestrator that owns a `Brain`, a tool registry, and eventually a sub-agent manager and session reference — right now it's an empty constructor, which is fine as a placeholder, but it's the class that will end up calling the loop described in section 3.4 and 4. `ChatProvider.py` and the `openrouter`/`ollama`/etc. files under `providers/` are your model provider layer (3.5 in the diagram) — no architectural change needed, just fill them in one at a time. There's no gateway, session manager, memory, scheduler, or channel adapter code yet, which is expected at this stage — that's exactly what the roadmap below sequences.
