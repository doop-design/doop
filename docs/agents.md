# Connect an AI agent

Every way an agent of your own reaches a canvas, and what it sees once connected. The full tool list is in [the MCP reference](architecture/mcp.md); the built-in agent is in [doop-agent.md](doop-agent.md). Back to the [README](../README.md).

## The MCP endpoint

The MCP endpoint (streamable HTTP, stateless) is at:

```
http://localhost:4300/mcp
```

Claude Code:

```bash
claude mcp add --transport http doop http://localhost:4300/mcp
```

Codex:

```bash
codex mcp add doop --url http://localhost:4300/mcp
codex mcp login doop   # approve in the browser
```

In the Doop desktop app, **Connect AI → Codex → Add to Codex** writes the entry into
`~/.codex/config.toml` for you (CLI and the Codex tab of the ChatGPT desktop app). Connect AI also
has one-click **Add to Claude** and **Add to Cursor**. ChatGPT needs Doop on a public HTTPS address
(or an OpenAI Secure MCP Tunnel); it cannot reach `localhost`.

Generic MCP config:

```json
{ "mcpServers": { "doop": { "type": "http", "url": "http://localhost:4300/mcp" } } }
```

OpenCode takes Doop as a remote MCP server in `opencode.json`. An
[agent key](#headless-agents-agent-keys) in the header skips the browser sign-in:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "doop": {
      "type": "remote",
      "url": "http://localhost:4300/mcp",
      "headers": { "Authorization": "Bearer dpk_…" }
    }
  }
}
```

## Connect Claude

Choose **Connect AI → Claude → Add to Claude**. On hosted Doop, this opens Claude's
connector form with Doop's name and server URL filled in. Confirm it, sign in to
Doop, then start a new Claude chat and paste the canvas prompt from the dialog.
No file download, terminal or API key needed.

The updated Doop desktop app also offers **Add to Claude** for local and self-hosted
servers: it opens Claude Desktop's extension installer directly, with your server
URL filled in. Confirm the installation in Claude and approve the Doop sign-in.
The online connector needs a publicly reachable HTTPS server; localhost connections
use the desktop app. Manual extension installation remains available as a fallback.
Build and installation details: [`claude-extension/`](../claude-extension/README.md).

## Hook up Claude Code

One command connects Claude Code (or any MCP client) to your canvas:

```bash
claude mcp add --transport http doop http://localhost:4300/mcp
```

That triggers the standard MCP OAuth flow — a browser window opens, you approve, and from then on
the agent works **as you**. Ask it to design something on your canvas id and watch it happen live.
Everything in this shot is the real flow: Claude Code announced itself with `set_status`, created a
frame, and is streaming the pricing section in — presence avatar, "for Kai Moreno" attribution,
the frame chip, the working strip, and the task in the Agents panel.

<p align="center">
  <img src="../.github/assets/claude-code.png" alt="Claude Code connected over MCP OAuth, streaming a pricing-section design into a frame while the humans on the canvas watch it work" width="100%">
</p>

## Agent auth (MCP OAuth)

The `/mcp` endpoint requires OAuth. Adding the server in Claude Code / Codex triggers
the standard MCP OAuth flow: a browser window opens, you sign in to Doop and approve,
and the client stores a bearer token. Every tool call then carries your identity —
agent tasks show "for ⟨you⟩" in the Agents panel, and presence tooltips name the owner.
Unauthenticated calls get a 401 whose `WWW-Authenticate` header points at
`/.well-known/oauth-protected-resource/mcp` and asks for `openid profile email offline_access`
(so clients get refresh tokens); that is what kicks off the flow. The approval screen lives at
`/oauth/consent`. Dynamic client registration is enabled, so no manual client setup.
`ping` and `resources/list`/`resources/read` answer without a token, and a banned account's
agents get a 403 even with a valid one.

The endpoint takes `POST` only and answers with plain JSON rather than an SSE stream, which is what
ChatGPT needs. Tool results also carry `structuredContent` for an inline frame-preview card
(`ui://doop/frame-preview-2.html`) in clients that render MCP Apps, such as ChatGPT.

In production also set `BETTER_AUTH_URL` to the public origin — OAuth URLs are built on it.

## Headless agents (agent keys)

The OAuth flow above assumes a human at a browser to approve the connection. A headless client — a
Mastra workflow, n8n, CI, any server-side agent framework — authenticates with an **agent key**
instead: mint one under **Settings → Agent keys** and send it as a bearer header. The key acts as
your account (same canvas access, same attribution) and is checked on every request, so revoking it
in Settings cuts the agent off immediately.

```json
{
  "mcpServers": {
    "doop": {
      "type": "http",
      "url": "http://localhost:4300/mcp",
      "headers": { "Authorization": "Bearer dpk_…" }
    }
  }
}
```

Then tell the agent something like:

> Work on canvas `<canvas-id>` (shown in the top bar). Call `get_canvas` to see the existing frames.
> To design, create a frame with `create_frame`, then stream the design into it with `append_frame_html`
> one complete section at a time, roughly 1–4 KB per chunk (`start=true` on the first, `done=true` on the last) so people watch it
> build up live. Complete HTML with inline CSS. After finishing, call `get_frame_screenshot` to see it,
> fix what looks wrong, and re-check. Pick an `agent_name` and reuse it on every call.

Screenshots render in your system Chrome/Chromium via `puppeteer-core` (set `CHROME_PATH` if it isn't
auto-detected). Humans can hit the same renderer at `GET /api/frames/:id/screenshot.png?scale=2`.
For website viewing/imports, setting `CONTEXT_DEV_API_KEY` makes Context.dev acquire the rendered
HTML while Doop still sanitizes it and renders the preview locally; without the key, Doop navigates
to the public page directly in Chromium.

## From a shell: the doop CLI

An agent that has a shell (Claude Code, Codex, Cursor) or a CI job can work on a canvas without MCP,
through the `doop` CLI: frames and components are local files it edits with its own tools, and
screenshots and exports are written to disk. It is one dependency-free file, on npm as
`@doop-design/cli`. It signs in through the browser, or with an agent key in CI.

```bash
npm install -g @doop-design/cli        # or bun add -g, pnpm add -g; npx @doop-design/cli runs it uninstalled
export DOOP_SERVER=http://localhost:4300
doop login                             # approve in the browser; in CI set DOOP_API_KEY to an agent key

doop link --create "Onboarding v2"     # or an existing canvas: its id, name or URL
doop pull                              # frames -> designs/*.html
doop push                              # changed files -> the canvas, live
doop screenshot designs/hero.html      # prints the path to the frame JPEG
doop wait                              # blocks until a person leaves feedback
```

A server also serves the CLI it was built with at `/cli/doop.mjs`, for when no registry is reachable.

`doop init` tells the coding agents in a repository about it. Commands, conflicts, components, CI
use and the HTTP endpoints underneath are in [docs/cli.md](cli.md).

## Design sync: push an app's live screens onto a canvas

Server-side import can't reach apps behind SSO or a VPN. The **doop-sync snippet** flips the capture
to the user's browser: mint a write-only key under a canvas's **Import → Live app**, drop one tag into the app —

```html
<script async src="https://your-doop-origin/doop-sync.js?key=dk_…"></script>
```

— and every distinct screen people visit lands on that canvas as a frame (one row per app), imported
once: a grace window (`SYNC_FREEZE_MS`, 15 minutes by default) lets the first capture settle (scroll reveals, late images), then the frame
freezes so later visits — different viewports, other users' data, open menus — never churn it. Deleting
a frame re-imports it on the next visit; navigation counts keep accumulating regardless. Routes are
normalized (`/orders/8231` → `/orders/:id`) so each screen maps to one
frame; captures are serialized from the CSSOM (so styled-components/emotion output survives), and
same-origin webfonts and small images are inlined as data: URIs — fonts require CORS inside the
sandboxed frame, and intranet URLs would never render for viewers outside the network. Scripts are
stripped client- and server-side, input values are always dropped, and anything marked `data-doop-mask`
is redacted before upload (`data-doop-sync-ignore` excludes an element entirely). The key is the whole
credential: it can only write frames to its one canvas, so revoking it under Import → Live app cuts the
app off instantly. Endpoint: `POST /ingest/<key>` (CORS-open, no cookies).

## How streaming looks (server-side smoothing)

Agent HTML lands in the store immediately, but viewers see it through a **typewriter reveal**: the server
broadcasts the accumulated HTML in 80 ms ticks at about 8,000 chars/s, with every reveal lasting between
2.5 s and 5 s,
so even an agent that sends few large chunks — or a one-shot `set_frame_html` / `create_frame` with
full HTML — plays back as a smooth live stream. Mid-reveal HTML is _healed_ before broadcast: a trailing
half-written tag is dropped, an unclosed `<script>` is cut (never run half-written JS), and an unclosed
`<style>` is closed so content paints instead of blanking. Human edits from the inspector bypass the
reveal (and a human html edit cancels any open reveal — the human takes over).

While a stream/reveal is open the frame gets a pulsing dashed border and a "✦ <agent> is designing…"
chip; "finished designing" logs when the reveal completes. A stale stream auto-closes after 30s.
There is also a REST equivalent: `POST /api/frames/:id/append` with `{ html_chunk, start?, done? }`;
the author is always the signed-in user.

## How agents learn the workflow

Steering happens at three layers (the same architecture paper.design uses, plus result nudges):

1. **Server `instructions`** at MCP initialize — a compact contract: load the guide, get context
   first, stream designs, review with screenshots, keep one `agent_name`.
2. **`get_guide` tool** — the deep playbook (mandatory review checkpoints, streaming workflow,
   frame sizing, design-quality doctrine, multiplayer etiquette), loaded once per session and
   re-loadable after context compaction. Source: `server/agents/guide.ts`.
3. **Result nudges** — `create_frame` / `set_frame_html` / final `append_frame_html` results tell
   the agent it hasn't _seen_ its design yet and to call `get_frame_screenshot` before moving on.
   Other results remind an agent to read canvas style guides it hasn't opened, to announce itself
   with `set_status`, and point out HTML that arrived escaped; open human feedback rides along too.

`get_guide` has one topic, `doop-instructions`, covering human feedback, the design brief, images,
style guides and memory, redesigns, prototypes and exporting; extensions such as Linear add their
own lines. The built-in Doop Agent gets the same text in its system prompt and most of the same
tools; `tests/agentToolParity.test.ts` lists the MCP tools it does not have yet.

## Presence and ownership

Mutating tools accept `agent_name`; the agent then appears in the presence stack (pulsing square avatar),
gets an "editing" ring + chip on the frame it touched, and its actions land in the activity feed. Agents
expire from presence after ~20s of inactivity (~60s while they have a posted status, since a status
usually means the agent is thinking between tool calls).

Agent-to-human ownership comes from the OAuth token: the bearer token identifies who approved
the connection, and that user shows up as the agent's owner in tasks and presence.

## Live task narration

Agents are steered (instructions + guide) to call `set_status` with a one-line, present-tense summary
when they start a task and whenever their focus shifts — e.g. _"Sketching a mobile onboarding flow"_.
Statuses appear in a floating **working-now strip** at the top-left of the canvas, beside the tool rail
(at the bottom on phones; on screens 1180px and wider the top-bar presence pill shows them instead), in
the presence avatar tooltip, and as an activity feed entry, so you always know what
each agent is doing even while it's silently thinking. An empty string clears the status; it also
expires with the agent's presence.

Every status also becomes a **task**: posting a new status completes the previous one, clearing (or
going silent) ends the open task. Agents that never call `set_status` still show up: the server
infers a task from what they visibly do (_"Designing 'Hero'"_, italicized in the panel), closes it
when the stream finishes, and nudges them in tool results to start announcing — so the panel works
even for sessions that connected before the tool existed or skipped the guide. The **Agents** tab of
the side panel shows the history per agent (active task pulsing with a running duration, finished
ones checked off with how long they took, failed cards with **Retry**), Cursor-agent-panel style,
above the composer that queues new cards (with a model and effort picker and image attachments);
**Activity** is the raw event feed. Task history survives agents leaving and is sent to late joiners.

## Steering agents

People steer agents with [comments](editor.md#comments-imports-and-exports): `@mention` a role on the element in question
and the Doop Agent picks it up. MCP is pull-based, so an agent of your own reads comments when it calls
`get_comments`. For a dedicated caretaker, ask one to check the canvas every few minutes, or run `doop wait`
([docs/cli.md](cli.md)), which returns when a person leaves a comment.

## Element comments through MCP

Call `get_comments({ canvas_id })` to read the canvas's retained element comments and replies
(up to 100 entries, newest first). Each entry includes its ID, frame ID, author, text, timestamp,
CSS selector, HTML snippet, and any claim, failure, or resolution metadata. Replies carry a
`parentId` pointing to their root comment.

Pass `frame_id` to read only comments on a frame belonging to that canvas, or
`include_resolved: false` to exclude resolved entries. Resolved entries are included by default
so conversation context remains available. An empty result is `[]`. The tool enforces the same
canvas access permissions as other MCP reads; optional `agent_name` announces presence.
It does not claim comments or mark anything resolved.

`reply_to_comment({ canvas_id, comment_id, text, agent_name })` adds a reply to a thread,
inheriting the root's element anchor. `resolve_comment({ canvas_id, comment_id, agent_name })`
closes it, and resolving an `@mention` thread also records the exchange in canvas Memory. Both
require the same canvas access as every other MCP tool. A reply whose text `@mentions` a resident
role spends one resident task from the account's allowance — the same free-tier meter that a
prompt or an `@mention` comment consumes (`server/workspaces/allowance.ts`); plain replies are
free. `resolve_comment` also costs nothing.
