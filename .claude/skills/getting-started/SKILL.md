---
name: getting-started
description: Take someone from a fresh clone of doop to a running app with their agent connected and a first design on a canvas. Use when asked to "get me started", "set up doop", "install doop", "how do I run this", "onboard me", when `bun` or `node` is missing, or when the first `bun install` or `bun run dev` fails. Not for trying a change side by side with main (local-app) or for deploying to a server (docs/self-hosting.md).
---

# Getting started

The goal is one working loop: the app open in the person's browser, signed in, with their agent drawing on a
canvas. Do each step, check it worked, and say in plain words what happened before the next one. The README's
Quickstart is the same path for someone doing it by hand; keep the two in step when either changes.

## 1. Check what is installed

```bash
git --version; bun --version; node --version
```

Doop installs and builds with Bun and runs its server on Node. The versions it needs are in `package.json`
(`packageManager`, `engines`) and `.node-version`: read them rather than trusting a number written here.

- **Bun is missing.** Installing it changes the person's machine, so show the command and let them run it. With
  Homebrew: `brew install oven-sh/bun/bun`. With npm: `npm install -g bun`. Otherwise the installer from
  [bun.sh](https://bun.sh): `curl -fsSL https://bun.sh/install | bash` on macOS and Linux,
  `powershell -c "irm bun.sh/install.ps1 | iex"` on Windows. A new terminal is needed afterwards before `bun` is
  on the `PATH`.
- **Node is missing or another major.** If `fnm`, `nvm`, `mise` or `volta` is installed, use it
  (`fnm install`, `nvm install <major>`); otherwise point them at [nodejs.org](https://nodejs.org/en/download).
  Never replace a system Node without asking.
- **They would rather not install either.** Go to [Docker instead](#docker-instead).

## 2. Install and start

```bash
bun install
bun run dev
```

Run `bun run dev` in the background and keep it running. It starts the API on port 4400 and the web app on 4300,
with an embedded Postgres in `data/pg`, so there is no database, `.env` or API key to set up.

Before starting, check nothing is already there. Never start a second server on the same `data/pg`; a taken
port means another app or an earlier run.

```bash
lsof -i :4300 -i :4400 | grep LISTEN
```

If the ports are taken by something else, use others: `PORT=4401 VITE_PORT=4301 bun run dev`.

## 3. Check it is up

```bash
curl -s http://localhost:4400/healthz     # {"ok":true}
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:4300   # 200
```

Then give the person the link, http://localhost:4300, and tell them to sign up with any email and password. A
local install sends no email: links that would be mailed are printed in the server log.

## 4. Connect their agent

Ask which agent they use, then give the one command for it. The server URL is the web port plus `/mcp`.

| Agent           | Command                                                                |
| --------------- | ---------------------------------------------------------------------- |
| Claude Code     | `claude mcp add --transport http doop http://localhost:4300/mcp`       |
| Codex           | `codex mcp add doop --url http://localhost:4300/mcp`, then `codex mcp login doop` |
| Cursor, Claude  | **Connect AI** in the top bar of a canvas, one click                   |
| Anything else   | [docs/agents.md](../../../docs/agents.md)                              |

The first tool call opens a browser window to approve the connection; after that the agent works as that person.
If you are the agent being connected, the new server is only available after the session restarts: say so.

## 5. Make the first design

Have them create a canvas from Home and copy its id from the URL (`/c/<id>`), then ask their agent:

> Design a pricing page on canvas `<id>`.

They should see the frame appear and fill in live. That is the loop; onboarding is done. Point them at
[docs/editor.md](../../../docs/editor.md) for the editor and [docs/doop-agent.md](../../../docs/doop-agent.md) if
they want the built-in agent, which needs a model account connected in Settings.

## Docker instead

Needs Docker only, and runs the production build with its own Postgres on port 4400:

```bash
BETTER_AUTH_SECRET=$(openssl rand -hex 32) docker compose up -d
curl -s http://localhost:4400/healthz
```

The app and the MCP URL are both on 4400 here (`http://localhost:4400/mcp`). The first run builds the image, which
takes a while.

## When a step fails

- `bun: command not found` right after installing: the terminal is older than the install. Open a new one.
- `bun install` fails on a lockfile or engine error: check `bun --version` against `packageManager` in
  `package.json`, then `bun upgrade`.
- The server errors on start: check `node --version` against `.node-version` first.
- `EADDRINUSE`: a port is taken, see step 2.
- The page loads but stays on a spinner: the API is not up. Read the `server` lines of the `bun run dev` output.
- The agent's screenshots fail: no Chrome or Chromium was found. Install one or set `CHROME_PATH`.
- Anything that looks like a bug in doop rather than in the setup: use the `report-issue` skill.

Do not delete `data/pg` to fix a start-up problem without asking: it holds every canvas the person has made.
