# MyHernes

MyHernes is a single-user AI chat workspace. It runs a Next.js interface and a Python API on the same computer. Chats, agent profiles, and provider connections belong to that local operating-system user.

## Run locally

From the project folder, install the locked Python dependencies and start one API worker.

```powershell
uv sync --locked
.venv/Scripts/python.exe -m myhernes
```

In a second terminal, build and run the web interface.

```powershell
cd web
bun install --frozen-lockfile
bun run build
bun run start --hostname localhost --port 3000
```

Open [MyHernes](http://localhost:3000). The web server forwards local requests to the API using a server-side token stored under the user's home directory. Direct API clients must send this token as a bearer credential. Health checks use `GET /health`. Keep both services on loopback and use one API worker. Public hosting requires a separate identity and per-user storage design.

## Connect models

Open **Models** in the sidebar and expand a provider under **Provider connections**. Enter its API key and choose **Test and save**. Use **Test connection** to recheck a saved key or sign-in. Ollama uses a server URL and needs no key. Azure OpenAI also needs a resource URL and deployment name.

- **ChatGPT · Codex** opens OpenAI's consent page. Eligible ChatGPT accounts can use plan-backed models. [OpenAI plan access](https://developers.openai.com/siwc/token-sharing-open-source)
- **Google Cloud** connects your account to Gemini on Vertex AI. Enable the Vertex AI API, configure billing, and give the account permission to use Vertex AI in your project. Register the callback address shown in Settings in a Google web OAuth client. Select its JSON file and enter the model IDs available in your project's chosen location. A personal Gemini subscription and Vertex AI have separate billing. [Google Cloud authentication](https://cloud.google.com/vertex-ai/docs/authentication)
- **Claude** uses an Anthropic Console API key. [Anthropic authentication policy](https://code.claude.com/docs/en/legal-and-compliance)

The model picker shows models from configured providers. Changing the default model in **Models** saves it to the current default agent's profile.

`myhernes/config.py` reads and writes private data in `~/myhernes.config.json`. This file holds `main_agent.settings`, saved agent profiles, the workspace token, and provider keys and OAuth records. Existing settings, profiles, and connection records are imported from their previous files as needed. Existing environment keys remain supported. Restart the Python API after changing `main_agent.settings` directly.

## Telegram and conversation storage

Open **Settings → Telegram**, enter the BotFather token and your numeric Telegram user ID, then choose **Verify and connect**. Keep the API running. Send your bot a private message or use these commands:

- `/settings` shows the active provider and model.
- `/providers` and `/models PROVIDER` list the available choices.
- `/model PROVIDER MODEL` switches the default agent’s primary conversation to that model. The same conversation is available in the browser.

Only the configured owner's private messages are processed. Telegram updates use stable message IDs so retries can reuse saved replies. Network interruptions during delivery can repeat a Telegram reply. Disconnect the bot from the same settings screen.

Conversations and turn receipts live in `sessions.sqlite3` inside the configured sessions directory. On first use, MyHernes imports legacy UUID-named JSON transcripts in one transaction. Stop the API before backing up the sessions directory and the home configuration file.

## Agent tools

Open **Settings → Agents**, edit an agent, then open **Advanced options → Tools**. Select individual tools or use **Select all available tools**. Browser actions, local process and Python execution, scheduled jobs, and connected service calls use the local chat approval dialog.

```powershell
.venv/Scripts/python.exe -m playwright install chromium
```

Browser sessions use a separate profile for each chat. Skills, task boards, and saved conversation search are scoped to the agent. Use `project_create` or `project_switch` to change a chat's file workspace. Scheduled jobs run text prompts while the API is running and keep the latest result available through `cronjob`. The `computer_use` tool controls the primary screen on Windows with chat approval.

Windows speech synthesis works locally. Image generation and audio transcription use `OPENAI_API_KEY`. Video analysis uses a compatible Gemini model. Video generation uses `GEMINI_API_KEY` or `GOOGLE_API_KEY` with Gemini Omni access. In the `options` object in `~/myhernes.config.json`, use `MYHERNES_HASS_URL` and `MYHERNES_HASS_TOKEN` for Home Assistant, `MYHERNES_DISCORD_BOT_TOKEN` or `MYHERNES_TELEGRAM_BOT_TOKEN` for messaging, and `XAI_API_KEY` for X search.

Feishu document and comment tools use `MYHERNES_FEISHU_APP_ID` and `MYHERNES_FEISHU_APP_SECRET`. Grant the configured app access to the documents it should work with.

## Checks

```powershell
.venv/Scripts/python.exe -m unittest discover -s tests -q
cd web
bun run test
bun run build
```

[Chat API contract](docs/chat-contract.md) · [Agent profiles](docs/agent-api.md)
