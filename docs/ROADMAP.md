# myhernes — Development Roadmap & Process

Companion to `ARCHITECTURE.md`. This is the phase-by-phase plan a small team would write before starting build — sequenced so each phase produces something runnable and testable before the next one adds complexity, rather than designing everything up front and building it all at once.

## 0. Process, before any code

A few process decisions are worth fixing now, because retrofitting them after the codebase exists is much more painful than starting with them.

**Version control & branching.** `main` always runnable. Feature branches per phase/task, merged via PR even if you're the only reviewer — it forces you to actually re-read your own diff. Tag a release at the end of each phase (`v0.1-core-loop`, `v0.2-memory`, etc.) so you can always roll back to a known-good state.

**Definition of done, per task.** A task isn't done when it "works once" — it's done when it has a test, it's documented (even one docstring or one line in the README), and it handles its obvious failure case (provider timeout, empty tool result, malformed model output). Write this down once, apply it to every task below, rather than deciding ad hoc each time.

**Architecture Decision Records.** Any time you pick between two real options (SQLite vs. Postgres, LangChain vs. raw SDKs, in-process sub-agents vs. subprocess), write a 10-line ADR: context, options, decision, why. Future-you will not remember why you rejected the alternative six months from now.

**Testing strategy.** Unit tests for anything with logic (tool schema validation, memory retrieval ranking, cron expression parsing). Integration tests that run a full agent turn against a cheap/free model or a mocked provider, for every phase that touches the core loop. Manual smoke test checklist for anything channel-related, since fully automating a Telegram/Discord integration test is more effort than it's worth this early.

**Tracking.** A single `TODO.md` or a GitHub Projects board with one column per phase below is enough — you don't need Jira for a solo project. What matters is that "what's next" is always answerable in one glance.

## Phase 0 — Requirements & scope (before writing more code)

Decide, in writing, before touching Phase 1: which single channel you'll support first (recommendation: CLI, since it needs no external accounts or webhook infrastructure and lets you iterate fastest), which model providers you'll actually use day-to-day (you've already scaffolded ten — pick the one or two you'll actually run against for now and stub the rest), what "done" looks like for a v1 (e.g., "I can talk to it from my terminal, it remembers things across sessions, it can run a scheduled daily task, and it can search the web"), and what's explicitly out of scope for v1 (multi-channel, sub-agents, sandboxed execution, skills marketplace — all real features, all Phase 5+).

Deliverable: a one-page PRD-style note answering the above. This is the single highest-leverage hour you'll spend on this project, because everything below is sequenced assuming this exists.

## Phase 1 — Core agent loop

Goal: `myhernes "what's 2+2"` on the CLI gets a real answer from a real model, end to end, no tools yet.

Tasks: finish `providers/base.py` and one concrete provider end-to-end (pick whichever you already have working, e.g. `openrouter.py`) with real error handling for timeouts/rate limits/malformed responses, not just the happy path. Flesh out `core/brain.py` to actually assemble a system prompt + single user message and call the provider. Flesh out `core/agent.py` to own a `Brain` instance and expose a `.turn(user_input) -> str` method. Wire `run_agent.py` into a real CLI loop (a simple `input()`/`print()` REPL is enough — no need for a TUI library yet). Add structured logging of every call (prompt, response, latency, token count if the provider returns it). Add a config system (`.env` is already started — formalize it with `pydantic-settings` or similar so config isn't scattered `os.getenv` calls).

Exit criteria: you can have a real back-and-forth conversation in the terminal, with basic session memory (just the last N turns held in a list is fine for now), and a crash in the provider doesn't crash the whole process.

## Phase 2 — Tools

Goal: the agent can call at least three real tools and use their results correctly.

Tasks: design the `Tool` base class properly (`name`, `description`, JSON-schema `parameters`, `run(**kwargs)`, a `trust_level`). Build a tool registry mirroring `provider_manager.py`'s discovery pattern. Wire tool schemas into the provider call (function-calling / tool-use API of whichever provider you're using) and handle the round-trip (model requests tool → executor runs it → result fed back → model continues). Build 3–4 built-in tools: web search, a scoped file read/write tool (confined to a designated workspace directory — decide and enforce this boundary now, not later), and a simple calculator or code-exec tool. Add the max-iteration cap and per-turn cost/token budget mentioned in the architecture doc.

Exit criteria: you can ask something that requires a live web search and a follow-up that requires reading a local file, in the same session, and both work reliably with visible logging of what tool ran and why.

## Phase 3 — Memory

Goal: the agent remembers things across process restarts, not just within a session.

Tasks: stand up SQLite storage for sessions and turns. Add FTS5 full-text indexing over past sessions. Build a retrieval step in the Brain's context-assembly that pulls relevant past context by search, not by dumping everything. Build an end-of-session summarization step that writes a compact summary + any explicitly-flagged facts to long-term memory. Add a minimal user-profile document that the agent can read and propose updates to.

Exit criteria: close the CLI, reopen it a day later, ask about something discussed yesterday, and get a correct answer sourced from retrieved memory (verify this by checking the logs show a retrieval happened, not the model guessing).

## Phase 4 — Scheduler

Goal: a job defined once runs unattended and delivers output somewhere you'll see it.

Tasks: add `APScheduler` with a persistent (SQLite-backed) job store as a separate process/entry point from the main CLI. Build a "define a job in natural language" flow — a tool the agent itself can call to create/list/cancel jobs, so scheduling is conversational rather than a config file. On trigger, a job should run a full agent turn (reusing the Phase 1–3 loop) and write/print the result. Since you only have one channel (CLI) at this point, "delivery" can just mean writing to a log file or a local notification — real multi-channel delivery comes in Phase 5.

Exit criteria: schedule "summarize my notes file every morning at 8am," restart your machine, and the following morning it actually ran without you doing anything.

## Phase 5 — Gateway & a second channel

Goal: prove the architecture is actually channel-agnostic by adding one more channel without touching the Brain.

Tasks: extract a real gateway process/module if you haven't already been forced to by Phase 4 (message router, session manager, the normalized `Message` schema described in the architecture doc). Build one additional channel adapter — Telegram is a good second choice (simple bot API, good Python library, works from anywhere). Make scheduled job output deliverable to a channel, not just a log file. Verify session handling is correct per-channel (a Telegram session shouldn't leak into your CLI session).

Exit criteria: message the bot from Telegram and from the CLI in the same day and get consistent behavior and correctly separated memory/sessions from both.

## Phase 6 — Sub-agents

Goal: a single request can fan out into parallel work and come back as one coherent answer.

Tasks: build `spawn_subagent(task, tools, model)` as an async function the Brain can call as a tool, running the same agent loop in an isolated context/task. Decide and implement the result-aggregation contract (what a sub-agent returns to its parent). Start in-process with `asyncio.gather`; explicitly defer container/process isolation to Phase 7.

Exit criteria: a task that's naturally parallel (e.g., "summarize these 5 URLs") visibly runs concurrently in logs and returns one aggregated answer.

## Phase 7 — Security, sandboxing & MCP

Goal: the system is safe to point at real, risky capabilities (shell access, sending messages on your behalf, third-party MCP servers).

Tasks: implement the three-tier permission model from the architecture doc (auto-run / approve-once-per-session / approve-every-time) as policy config, not inline code. Move shell/code-execution tools behind a sandboxed backend — a subprocess with a restricted working directory at minimum, a no-network Docker container as the real target. Add MCP client support so external MCP servers' tools register into the same tool registry. Add an approval UX (even a simple "approve? y/n" prompt in whichever channel triggered it) for anything above the lowest trust tier.

Exit criteria: a destructive action always requires explicit approval, a sandboxed tool cannot read files outside its allowed directory, and at least one real third-party MCP server's tools are usable through the agent.

## Phase 8 — Skills & more channels

Goal: the system starts improving itself and reaching more places you actually communicate.

Tasks: define your skill file format (frontmatter + instructions, minimally). Build skill discovery/loading by keyword or embedding match. Build the "write a new skill after successfully doing something complex" loop. Add remaining channels as needed (Discord, Slack, WhatsApp/Signal) using the same adapter pattern proven in Phase 5. Add voice memo transcription if relevant to how you actually use the assistant.

Exit criteria: the agent successfully reuses a skill it wrote for itself in an earlier session, and at least one more channel beyond CLI/Telegram is live.

## Phase 9 — Observability, packaging, hardening

Goal: it's boring to operate and easy to reinstall from scratch.

Tasks: a `myhernes stats` (or similar) command showing recent cost/token usage and turn history. Health checks for the gateway and scheduler processes. A proper install path (the `uv`/`pyproject.toml` setup you already have, plus a one-command setup script and/or Dockerfile). Deployment docs for at least one real target (your own VPS or a Docker Compose setup). A real `README.md` (yours is currently empty) covering setup, config, and how to add a tool/channel/skill.

Exit criteria: you could hand this repo to a friend with the README alone and they'd have it running in under 15 minutes.

## Phase 10 — v1.0

Goal: ship a tagged release and start using it as your actual daily assistant.

Tasks: full regression pass through every exit criterion above. Freeze the plugin/tool/skill interfaces you want to consider stable (breaking these later is the most disruptive kind of change). Write CHANGELOG.md. Tag `v1.0`.

---

**On sequencing:** it's tempting to jump to multi-channel or sub-agents early because they're the most visibly impressive features — resist that. Every phase above depends on the previous one being solid, and the reference projects both clearly evolved in roughly this order (single-user core loop and tools first, memory and scheduling next, multi-channel and parallelism once the foundation was trustworthy, sandboxing and marketplace-style extensibility last). Building multi-channel support before the core loop and memory are solid just means debugging the same core-loop bugs across three platforms simultaneously instead of one.
