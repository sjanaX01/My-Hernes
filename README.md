# MyHernes

MyHernes is a single-user AI chat workspace. It runs a Next.js interface and a Python API on the same computer. Chats, agent profiles, and provider connections belong to that local operating-system user.

## Run locally

From the project folder, install the locked Python dependencies and start one API worker.

```powershell
uv sync --locked
.venv/Scripts/python.exe -m uvicorn api.v1.api:app --host 127.0.0.1 --port 8000 --no-proxy-headers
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

Open **Models** in the sidebar, then expand the account under **Connect an account**.

- **ChatGPT · Codex** opens OpenAI's consent page. Eligible ChatGPT accounts can use plan-backed models. [OpenAI plan access](https://developers.openai.com/siwc/token-sharing-open-source)
- **Google Cloud** connects your account to Gemini on Vertex AI. Enable the Vertex AI API, configure billing, and give the account permission to use Vertex AI in your project. Register the callback address shown in Settings in a Google web OAuth client. Select its JSON file and enter the model IDs available in your project's chosen location. A personal Gemini subscription and Vertex AI have separate billing. [Google Cloud authentication](https://cloud.google.com/vertex-ai/docs/authentication)
- **Claude** verifies an Anthropic Console API key before saving it. Claude API usage has its own billing. [Anthropic authentication policy](https://code.claude.com/docs/en/legal-and-compliance)

Other configured API providers appear in the model picker. Existing server environment keys continue to work. Provider sign-in credentials are saved outside the project in private per-user storage. Disconnect removes the saved authorization. Keys supplied through the server environment are managed there.

## Checks

```powershell
.venv/Scripts/python.exe -m unittest discover -s tests -q
cd web
bun run test
bun run build
```

[Chat API contract](docs/chat-contract.md) · [Agent profiles](docs/agent-api.md)
