# The Doop Agent

The built-in design team: what it runs on, which model accounts people can connect, and the variables that steer it. Back to the [README](../README.md).

Doop ships a built-in design team that lives in the server and picks work up on its own: send it
a prompt or `@mention` a role in a comment, and it runs
without a human in the loop. Roles (Doop builds; specialists own one pass each — UX, copy, brand,
accessibility) are defined in [`shared/agents.ts`](../shared/agents.ts), and a card can be routed
through several in order.

Normally each user's own connected model account pays for their runs (next section). The server
can also pay for a free tier, on Anthropic by default, once `RESIDENT_TASK_LIMIT` is above 0:

```bash
ANTHROPIC_API_KEY=sk-ant-...   # in .env, or the environment of your deployment
```

The free tier can run on **Azure OpenAI** instead — useful when your organisation's credits or
compliance rules live there:

```bash
DOOP_AGENT_PROVIDER=azure
AZURE_OPENAI_ENDPOINT=https://my-resource.openai.azure.com
AZURE_OPENAI_API_KEY=...
AZURE_OPENAI_DEPLOYMENT=my-deployment
```

…or on **Mistral** (La Plateforme), through the same Chat Completions transport a connected
Mistral key uses:

```bash
DOOP_AGENT_PROVIDER=mistral
MISTRAL_API_KEY=...
# optional, default mistral-large-4:
#DOOP_AGENT_MISTRAL_MODEL=mistral-small-4
```

## Past the free tasks: connect your own ChatGPT

When a user's `RESIDENT_TASK_LIMIT` free tasks are gone, they don't lose the agent — they connect a
model account and the Doop Agent keeps running on it. **A connected account takes over immediately**,
from the very next task: the free tier is a trial that gets people here, not a balance to spend down
first, and connecting stops costing the server anything from that moment. The connection is
account-level, so it lives at **/settings** (Home → Settings); the free-tier wall links there rather
than carrying its own copy, and "Connect an AI agent" on a canvas stays about MCP clients only. A
user can connect ten kinds of account; Claude Plan appears only where the desktop app provides it:

- **ChatGPT subscription** — OAuth against `auth.openai.com`, then inference through the Codex
  backend that Plus/Pro/Business plans include. Tokens live in `model_accounts` and never reach a
  browser.
- **OpenAI API key** — pay-as-you-go on the user's own OpenAI account, no subscription involved.
- **OpenRouter API key** — one key for a curated multi-vendor roster: Kimi, Qwen, GLM, DeepSeek,
  MiniMax, MiMo and Gemini Flash (the menu lives in
  [`shared/modelMenu.ts`](../shared/modelMenu.ts)). Models without image input still work, in a
  degraded mode: the agent skips screenshot review, verifies through the frame HTML instead, and
  the picker labels them "no visual review".
- **Gemini API key** — Google's Gemini models through their OpenAI-compatible endpoint, plus Nano
  Banana image generation.
- **DeepSeek API key** — DeepSeek V4.1 Flash (with vision) and V4 Pro (text-only for now) on the
  user's own platform.deepseek.com account.
- **Kimi API key** — Moonshot's Kimi K3 models, all with vision, on the user's own
  platform.moonshot.ai account. A key from Moonshot's China platform needs an operator to point
  `KIMI_CHAT_URL` at `https://api.moonshot.cn/v1/chat/completions`.
- **Kimi Code plan** — a Kimi membership (Plus and up) through a key from the Kimi Code console,
  billed to the membership rather than per token. Its own endpoint (`KIMI_CODE_CHAT_URL`,
  `api.kimi.ai/coding/v1` overseas) and ids (`k3.1-pro`, `k3.1-pro-highspeed`, `k3`); requests
  name Doop in their `User-Agent`, as Kimi Code's terms ask of every third-party tool.
- **Mistral API key** — a La Plateforme (console.mistral.ai) key running Mistral Large 4,
  Small 4 and the Ministral 3 family (all with vision) through `MISTRAL_CHAT_URL`
  (`api.mistral.ai/v1/chat/completions`); the menu lives in
  [`shared/modelMenu.ts`](../shared/modelMenu.ts).
- **Le Chat subscription** — sign in with your Mistral account (OIDC browser flow, the same one
  the Mistral Vibe CLI uses, with its public client id as the default `MISTRAL_OAUTH_CLIENT_ID`).
  The picker's lineup is the account's live `/v1/model-catalog` (the same catalog the Vibe CLI
  reads, so hosted third-party models like GLM and DeepSeek show up too; cached 30 min, with a
  curated fallback roster). Runs go through `api.mistral.ai`'s Chat Completions, authenticated by
  the OIDC id token with your organization/workspace (read from `/v1/users/me/workspaces`) in
  `x-external-*` headers, and the reasoning-effort picker rides the request as Mistral's
  `reasoning_effort`. The selected model's catalog controls image support and effort choices,
  including `none` where supported. A saved model survives cache expiry and server restarts;
  if it cannot be resolved, the task fails explicitly instead of running a different model.
  Setting `MISTRAL_OAUTH_WORKSPACE_ID` requires that exact workspace to be found at sign-in.
  No API key involved.
- **Claude API key** — pay-as-you-go on the user's own Anthropic account.
- **Claude Plan (desktop app)** — the Doop desktop app runs the Doop Agent through the user's own
  local Claude Code login (`claude -p`), with a per-run scoped MCP token. Once switched on it takes
  precedence over connected accounts while the app is online. Setup: [`desktop/README.md`](../desktop/README.md#local-claude-cli).

The ChatGPT, OpenAI, Claude and Gemini kinds get their model menu from the provider's own
catalog, asked with that account's credential when the picker opens (`server/models/modelCatalog.ts`,
`GET /api/model-account/models`): the Codex backend's catalog for a ChatGPT subscription (the
same list the Codex CLI reads, asked as `CHATGPT_CODEX_CLIENT_VERSION`), OpenAI's and
Anthropic's `/v1/models`, Gemini's `/v1beta/models`. A newly released model is on the menu
without an upgrade; the newest generation leads, the curated entries above it within each
generation as recommendations, every id is spelled the way the curated ones are, a curated tier
the account cannot run is left off, and the curated menu alone is served if the provider cannot be
reached. OpenRouter, DeepSeek, Kimi and Kimi Code stay on their curated rosters, whose hand-checked vision
flags are what the run relies on. DeepSeek and Kimi return their reasoning as `reasoning_content`
and refuse a tool-calling conversation that leaves it out, so the transport keeps it in the run's
history and sends it back on every turn.

Azure OpenAI is deliberately _not_ a connectable account kind, and the OpenRouter/Gemini/DeepSeek/Kimi
endpoints are fixed constants: a user-supplied endpoint would be a URL the server fetches with the run's full
context — an SSRF vector — so custom endpoints stay server-level configuration only.

Either way the user picks their **model tier** in Settings from that provider's curated menu — on
OpenAI, `gpt-6.2-astra` (the flagship, priciest; on a ChatGPT subscription it runs on supported
plans, and Enterprise and Edu admins switch it on), `gpt-6.2-sol` (the default workhorse),
`gpt-6.1-terra` (fast and efficient) or `gpt-6-luna` (cheapest and fastest). They are paying for it, so the choice is theirs;
`DOOP_AGENT_OPENAI_MODEL`, `DOOP_AGENT_OPENROUTER_MODEL`, `DOOP_AGENT_GEMINI_MODEL`,
`DOOP_AGENT_DEEPSEEK_MODEL`, `DOOP_AGENT_KIMI_MODEL` and `DOOP_AGENT_KIMI_CODE_MODEL` only set the default they start on. Note that
`gpt-5.4` and `gpt-5.4-mini` retire from ChatGPT-authenticated Codex on **31 August 2026**, so
pinning a 5.4 id via that env var will break the subscription path after that date.

OpenAI registers no redirect URI for a hosted app, so connecting ChatGPT takes one of three shapes
and Doop picks the cheapest one available:

| Where Doop runs                              | Flow                                         | What the user does                                            |
| -------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------- |
| Same machine as the browser (dev, self-host) | Loopback catch — Doop holds `127.0.0.1:1455` | Approve in the OpenAI tab. Nothing to copy, no setup          |
| Hosted (doop.design)                         | Device code (`/api/accounts/deviceauth/*`)   | Type a short code at `auth.openai.com/codex/device`           |
| Device codes disallowed                      | Browser redirect + paste                     | Paste the dead `localhost:1455` page's address back into Doop |

The device flow needs **device code authorization** switched on in ChatGPT → Settings → Security
(workspace members need an admin to allow it) — that is why the loopback flow, which needs no
setting at all, stays the default when Doop is local. All three end at the same server-side PKCE
exchange.

> **Before you turn this on for real users:** driving a ChatGPT subscription from a third-party
> server is not something OpenAI's terms sanction, and heavy use can get an account rate-limited or
> suspended. The API-key path is the fully supported alternative and shares all the same code.
> `CHATGPT_CONNECT_DISABLED=1` switches the subscription path off and leaves the key path.

Runs are attributed to the human whose card, comment or feedback they picked up, so the person who
asked for the work is the person whose account runs it. The translation between the agent's
Anthropic-shaped loop and OpenAI's Responses API lives in
[`server/models/openaiAgent.ts`](../server/models/openaiAgent.ts); which credential a run gets is decided in
[`server/models/agentModel.ts`](../server/models/agentModel.ts).

**With no server key and no connected account** the Doop Agent is off, and it fails quietly by
design — queued cards and `@mentions` simply wait for some agent to claim them. The startup banner
tells you which state you're in.

**All of this is separate from connecting your own agent.** Claude Code and any other MCP client
authenticate over OAuth and drive the canvas from outside, on your own subscription — never metered.
Three paths, same canvas: the Doop Agent on our key (free tier), the Doop Agent on your key, or your
own agent over MCP.

| Variable                        | Default                                | What it does                                                                         |
| ------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------ |
| `DOOP_AGENT_PROVIDER`           | `anthropic`                            | What the free tier runs on: `anthropic` \| `azure` \| `mistral`                      |
| `ANTHROPIC_API_KEY`             | _unset_                                | Pays for the free Doop Agent tier (default provider)                                 |
| `MISTRAL_API_KEY`               | _unset_                                | Pays for the free tier when `DOOP_AGENT_PROVIDER=mistral` (La Plateforme key)        |
| `DOOP_AGENT_MISTRAL_MODEL`      | `mistral-large-4`                      | The free tier's Mistral model, and the default for connected Mistral keys            |
| `MISTRAL_OAUTH_ISSUER`          | `https://auth.mistral.ai`              | OIDC issuer for Le Chat subscription sign-in                                         |
| `MISTRAL_OAUTH_CLIENT_ID`       | `829da7e7-628f-4795-829a-8cca609c76d4` | Public OIDC client for Le Chat sign-in (the Vibe CLI's own); empty switches it off   |
| `MISTRAL_OAUTH_REDIRECT_URI`    | `http://127.0.0.1:8766/callback`       | Loopback redirect the client has registered                                          |
| `MISTRAL_OAUTH_CALLBACK_PORT`   | `8766`                                 | Loopback port Doop listens on during the sign-in                                     |
| `MISTRAL_OAUTH_WORKSPACE_ID`    | _unset_                                | Pin a workspace when the account belongs to several (first one wins otherwise)       |
| `AZURE_OPENAI_ENDPOINT`         | _unset_                                | The free tier's Azure OpenAI resource, when `DOOP_AGENT_PROVIDER=azure`              |
| `AZURE_OPENAI_API_KEY`          | _unset_                                | A key of that resource                                                               |
| `AZURE_OPENAI_DEPLOYMENT`       | _unset_                                | The deployment the free tier runs on                                                 |
| `AZURE_OPENAI_API_VERSION`      | _unset_                                | Pins an `api-version` query parameter; the v1 surface needs none                     |
| `AZURE_OPENAI_REASONING_EFFORT` | _unset_                                | Reasoning effort on Azure runs; unset sends none (non-reasoning-safe)                |
| `RESIDENT_TASK_LIMIT`           | `0`                                    | Free Doop Agent tasks per account; `0` means a connected account from the first task |
| `DOOP_AGENT_MODEL`              | `claude-opus-5-5`                      | Model for the Doop Agent on the server's Anthropic key                               |
| `DOOP_AGENT_OPENAI_MODEL`       | `gpt-6.2-sol`                          | Default tier on a user's account; each user can pick another in Settings             |
| `DOOP_AGENT_OPENAI_EFFORT`      | `medium`                               | Default reasoning effort on a user's OpenAI account; each user can pick low–xhigh    |
| `DOOP_AGENT_OPENROUTER_MODEL`   | `moonshotai/kimi-k3.1-pro`             | Default model on a connected OpenRouter key                                          |
| `DOOP_AGENT_GEMINI_MODEL`       | `gemini-4-hydrogen`                    | Default model on a connected Gemini key                                              |
| `DOOP_AGENT_DEEPSEEK_MODEL`     | `deepseek-flash`                       | Default model on a connected DeepSeek key                                            |
| `DOOP_AGENT_KIMI_MODEL`         | `kimi-k3.1-pro`                        | Default model on a connected Kimi key                                                |
| `DOOP_AGENT_KIMI_CODE_MODEL`    | `k3.1-pro`                             | Default model on a connected Kimi Code plan                                          |
| `CHATGPT_CONNECT_DISABLED`      | _unset_                                | `1` hides the ChatGPT flow, leaving the API-key path                                 |

`RESIDENT_TASK_LIMIT` is the free-tier meter. By default it is `0`: the Doop Agent only runs once
the user connects a model account (any of the kinds above) — a connected
account is never metered. Connecting your own MCP agent does not lift the meter: it runs on your
model when _it_ designs, but resident tasks still bill a credential. Set the limit above 0 to
grant that many free tasks on the server's key; everything that triggers resident work counts,
including retries. There is no "unlimited" value: self-hosting with your own key, set
it to a large number, since you're paying Anthropic directly either way.

## The welcome performance

The first canvas after signup comes with a performance: the Doop Agent streams a welcome
design in while you watch — status in the working strip, a task in the panel, a pulsing border on
the frame it's building.

<p align="center">
  <img src="../.github/assets/agent-live.png" alt="The Doop Agent streaming a design into a frame, live — working status, agent task panel and pulsing frame border" width="100%">
</p>

That welcome performance is **scripted** (`server/canvas/demo.ts`) — a pre-authored frame replayed through
the same machinery real agents use, so it runs with no configuration at all. The Doop Agent proper
needs a key.
