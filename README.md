<p align="center">
  <img src=".github/assets/banner.png" alt="Doop, the open-source alternative to Paper.design: a live canvas where Claude Code streams a pricing section while ChatGPT and Claude Code cursors move across the frames" width="100%">
</p>

<p align="center">Doop - the open-source design canvas for people and AI agents</p>

<p align="center">
  <a href="https://doop.design/?utm_source=github">Doop Cloud</a>
  ·
  <a href="#quickstart">Quickstart</a>
  ·
  <a href="docs/agents.md">Connect an agent</a>
  ·
  <a href="docs/self-hosting.md">Self-host</a>
  ·
  <a href="https://discord.gg/EMvwFq6QAC">Join Discord</a>
</p>

<p align="center">
  <a href="https://github.com/doop-design/doop/actions/workflows/ci.yml"><img src="https://github.com/doop-design/doop/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-111110" alt="License: AGPL-3.0"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-111110" alt="PRs welcome"></a>
</p>

Doop is the open-source alternative to [Paper.design](https://paper.design): a multiplayer design canvas where
people and AI agents work on the same designs. A canvas holds frames, and every frame is real HTML. You edit in
the browser; your agent edits through the built-in MCP server, and everyone watches the design stream in live.

**No API key needed to start.** Bring the agent you already use: Claude Code, Codex, Cursor, ChatGPT or any other
MCP client.

## Quickstart

Three steps, about five minutes. Prefer not to run anything? [doop.design](https://doop.design) is the hosted version.

Using a coding agent? Open the clone in Claude Code and ask it to "get me started": the
[getting-started skill](.claude/skills/getting-started/SKILL.md) walks through these steps and checks each one.

### Step 1: Install Bun and Node

Doop installs and builds with [Bun](https://bun.sh) and runs its server on [Node](https://nodejs.org) 26. You need
both, plus Git.

Install Bun on macOS or Linux:

```bash
curl -fsSL https://bun.sh/install | bash
```

On Windows, in PowerShell:

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

Homebrew (`brew install oven-sh/bun/bun`) and npm (`npm install -g bun`) work too. Open a new terminal afterwards so
`bun` is on your `PATH`.

Install Node 26 from [nodejs.org](https://nodejs.org/en/download), or with a version manager:

```bash
nvm install 26   # or: fnm install 26
```

Check both:

```bash
bun --version    # 1.4 or newer
node --version   # v26.15 or newer
```

### Step 2: Run Doop

```bash
git clone https://github.com/doop-design/doop && cd doop
bun install
bun run dev
```

Open **http://localhost:4300** and sign up with any email and password. Nothing else to configure: the database is
embedded, and no email is sent on a local install.

### Step 3: Connect your agent

With Claude Code:

```bash
claude mcp add --transport http doop http://localhost:4300/mcp
```

A browser window opens; approve, and the agent works as you. Then ask it:

> Design a pricing page on canvas `<canvas-id>` (the id is in the canvas URL).

Other agents connect the same way, see [Works with any agent](#works-with-any-agent). **Connect AI** in the top bar
of a canvas walks you through each one.

<p align="center">
  <img src=".github/assets/claude-code.png" alt="Claude Code connected over MCP OAuth, streaming a pricing-section design into a frame while the humans on the canvas watch it work" width="100%">
</p>

### Alternative: run with Docker

No Bun or Node needed, only Docker:

```bash
git clone https://github.com/doop-design/doop && cd doop
BETTER_AUTH_SECRET=$(openssl rand -hex 32) docker compose up -d
```

This starts the production build and Postgres on **http://localhost:4400**; use that port in the agent commands
too. Deploying for a team: [docs/self-hosting.md](docs/self-hosting.md).

### Something not working?

- `bun: command not found`: open a new terminal after installing Bun.
- The server errors on start: check `node --version` shows 26.
- A port is taken: run `PORT=4401 VITE_PORT=4301 bun run dev`.
- Agent screenshots fail: install Chrome or set `CHROME_PATH`.

## What you get

- A canvas editor with frames, shapes, pen and text
- Live cursors, presence, comments and undo for everyone
- Agents that stream designs in while you watch
- A built-in Doop Agent on your own model account
- Clickable prototypes you can play and share
- Style guides and decisions every agent follows
- Private canvases, shared by invite or link
- PNG, JPG and PDF export
- Linear, Slack and webhook integrations

<p align="center">
  <img src=".github/assets/canvas.png" alt="A Doop canvas with three frames for a travel app (landing hero, mobile itinerary and a booking card) and two collaborators' live cursors" width="100%">
</p>

## How Doop works

A canvas lives at `/c/<id>` and holds frames. Each frame is a complete HTML document rendered in a sandboxed iframe,
so a design is markup an agent can read and write, not a picture of one.

People and agents edit through the same server. A person's edits come from the browser; an agent's come through
the MCP endpoint at `/mcp`, signed in as the person who connected it and with exactly that person's access. Every
change is broadcast over one WebSocket room per canvas, which is why an agent's work shows up live, with its own
cursor, status and task list.

Data is stored in Postgres. With no configuration that is an embedded Postgres in `data/pg`; set `DATABASE_URL` to
use your own. More in the [architecture overview](docs/architecture/README.md).

## Works with any agent

| Agent                                     | How it connects                                                            |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| Claude Code                               | `claude mcp add --transport http doop http://localhost:4300/mcp`           |
| Codex                                     | `codex mcp add doop --url http://localhost:4300/mcp`                       |
| Mistral Vibe                              | `vibe mcp add`, then approve in the browser                                |
| Claude, Cursor                            | One click in **Connect AI**                                                |
| ChatGPT                                   | A custom MCP server; needs Doop on a public HTTPS address                  |
| OpenCode, VS Code Copilot, any MCP client | The MCP URL, over OAuth or with an agent key                               |
| n8n, Mastra, CI                           | An [agent key](docs/agents.md#headless-agents-agent-keys) as bearer header |
| Any agent with a shell                    | The [`doop` CLI](docs/cli.md): frames as local files                       |

No agent of your own? The built-in [Doop Agent](docs/doop-agent.md) designs on its own once you connect a model
account in Settings: a ChatGPT subscription, or an OpenAI, Claude, Gemini, DeepSeek, Kimi, Mistral or OpenRouter key.

## Documentation

| Guide                                                                            | What it covers                                                        |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [Using the canvas](docs/editor.md)                                               | Tools, shortcuts, comments, imports, exports, prototypes, automations |
| [Connect an AI agent](docs/agents.md)                                            | Every client, agent keys, design sync, how agents are steered         |
| [MCP tools](docs/architecture/mcp.md)                                            | The full tool catalogue                                               |
| [The Doop Agent](docs/doop-agent.md)                                             | Model accounts, the free tier, its variables                          |
| [Self-hosting](docs/self-hosting.md)                                             | Deploying, sign-in and SSO, billing, environment variables, REST API  |
| [The doop CLI](docs/cli.md)                                                      | Working on a canvas from a shell or CI                                |
| [Architecture](docs/architecture/README.md)                                      | How the system is built, with diagrams                                |
| [Linear](docs/linear.md), [Slack](docs/slack.md), [webhooks](docs/webhooks.md)   | Setting up each integration                                           |
| [Desktop](desktop/README.md), [iOS](ios/README.md), [Android](android/README.md) | The native apps                                                       |

Figma, Canva and Photoshop import and export are available in [Doop Cloud](https://doop.design) and not part of the
open source.

## Contributing

PRs are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the commit conventions and code style; first-time
contributors sign the [CLA](CLA.md), which a bot asks for on your first PR. Report security issues privately, as
[SECURITY.md](SECURITY.md) describes.

Found a bug or missing a feature? Open an [issue](https://github.com/doop-design/doop/issues), or ask your agent
to "report this": the [report-issue skill](.claude/skills/report-issue/SKILL.md) checks for duplicates, collects
the versions and drafts it for you to approve.

```bash
bun run test        # the test suite
bun run typecheck   # TypeScript
bun run lint        # oxlint
bun run format      # oxfmt
```

## License

Doop is open source under the [GNU AGPL v3](LICENSE): use it, self-host it and modify it, but if you offer a
modified version as a service, you must publish your changes under the same license.

The Doop name and logo are trademarks and are not covered by the code license. Please rebrand derived services.
