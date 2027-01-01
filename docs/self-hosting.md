# Self-hosting

Running Doop for other people: deployment, the database, accounts and sign-in, billing and every variable an operator usually sets. Back to the [README](../README.md).

## Deploy

The repo ships a production `Dockerfile` (client build + Chromium for frame screenshots).
Any container host works; Railway/Fly are the least friction:

1. Create the app from this repo (both auto-detect the Dockerfile).
2. Add a managed Postgres and set `DATABASE_URL`. **Don't skip this in real deployments** —
   the PGlite fallback is embedded/single-process and only suits a single instance with a
   persistent volume mounted at `/app/data`.
3. Set `BETTER_AUTH_SECRET` (long random string) and `BETTER_AUTH_URL` (the public origin,
   e.g. `https://doop.example.com`). Extra allowed origins: `TRUSTED_ORIGINS` (comma-separated).
4. Health check: `GET /healthz`. The server trusts one proxy hop (`trust proxy`), so
   TLS termination at the platform edge works out of the box.

Local sanity check of the exact production image:

```bash
docker build -t doop .
docker run -p 4400:4400 -e BETTER_AUTH_URL=http://localhost:4400 -e BETTER_AUTH_SECRET=dev-only doop
```

### Without Docker

Production build without Docker: `bun run build && bun run start` (single server on :4400 serving
everything). Set `DATABASE_URL` to use a real Postgres — same code path as PGlite.

### The embedded database

With no `DATABASE_URL`, data persists to an embedded Postgres (PGlite) in `data/pg`. A `data/pg` from before PGlite 0.6 is upgraded by the first start, which keeps the old one as `data/pg.pg18-backup`; delete that once you are sure, and leave room on the disk for both.

For PGlite backups, stop Doop and wait for it to exit before copying `data/pg`.
If PGlite fails to start, make a copy of `data/pg` before attempting recovery.
`pg_resetwal` can discard recent changes, including canvas edits.

### Environment variables

Every variable is optional except the two marked required in production. Each one is declared and
validated once at boot ([`server/env.ts`](../server/env.ts)) and documented in
[`.env.example`](../.env.example), which also lists endpoint overrides and other rarely needed knobs.

The server listens on port `4400` on all interfaces by default (IPv6 when available, otherwise IPv4;
most operating systems also accept IPv4 on the default IPv6 listener). Set `HOST=127.0.0.1` to restrict
it to local IPv4 connections, or `HOST=::1` for local IPv6, and `PORT` to change the listening port.

This is the short list a self-hoster usually touches:

| What               | Variables                                                                                                                                                            | Without them                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Core               | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (both required in production), `DATABASE_URL`, `TRUSTED_ORIGINS`, `HOST`, `PORT`                                             | Embedded PGlite in `data/pg`, localhost origins                                    |
| Sign-in            | `OIDC_*`, `GOOGLE_*`, `MICROSOFT_*`, `APPLE_*`, `SIGNUP_EMAIL_DOMAINS`, `ADMIN_EMAILS` ([Accounts](#accounts))                                                       | Email/password only, open signup                                                   |
| Email              | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `EMAIL_FROM`, `REQUIRE_EMAIL_VERIFICATION`                                                        | Emails print to the server log; no verification                                    |
| Object storage     | `BUCKET`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`, `ENDPOINT`, `REGION` (any S3-compatible store)                                                                       | Uploaded assets stored under `data/assets`                                         |
| Doop Agent         | `ANTHROPIC_API_KEY`, `RESIDENT_TASK_LIMIT`, `DOOP_AGENT_*`, `AZURE_OPENAI_*` ([The Doop Agent](doop-agent.md))                                                       | Runs only on accounts users connect                                                |
| Image generation   | `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ARK_API_KEY` (Seedream), `DOOP_IMAGE_MODEL`                                                                                     | Runs only on accounts users connect; Seedream off                                  |
| Agent search tools | `PEXELS_API_KEY` (photos), `BRANDFETCH_CLIENT_ID` (logos), `BACKGROUNDS_ORIGIN`, `CONTEXT_DEV_API_KEY`                                                               | No photo search; open-source and favicon logos; local Chromium                     |
| Screenshots        | `CHROME_PATH`, `CHROME_NO_SANDBOX` (the Docker image sets both up)                                                                                                   | Auto-detected Chrome/Chromium                                                      |
| Integrations       | `META_APP_ID`/`_SECRET`, `LINEAR_*` ([setup](linear.md)), `SLACK_*` ([setup](slack.md)), `GITHUB_APP_*`                                                              | That integration is unavailable; GitHub import uses a personal token               |
| Billing            | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_TEAM_*`, `STRIPE_WEBHOOK_SECRET` ([billing](#workspaces-and-billing-team-plan))                                                   | Billing off, every workspace active                                                |
| Rate limits        | `MCP_UPLOADS_PER_MIN`, `MCP_SEARCHES_PER_MIN`, `MCP_GENERATIONS_PER_MIN`, `MCP_IMPORTS_PER_MIN`, `SYNC_INGESTS_PER_MIN`, `PREVIEW_RENDERS_PER_MIN`, `SYNC_FREEZE_MS` | Defaults sized for the hosted service; requests over a cap get `429`               |
| Webhooks           | `WEBHOOK_ALLOW_PRIVATE_URLS` ([webhooks](webhooks.md))                                                                                                               | Webhook URLs on private networks are refused                                       |
| Analytics          | `VITE_POSTHOG_KEY` (build time: a Docker build `ARG`), `POSTHOG_KEY`, `POSTHOG_*_HOST`                                                                               | No analytics; when set, the browser reports through the same-origin `/relay` proxy |
| iOS push           | `DOOP_APNS_TEAM_ID`, `DOOP_APNS_KEY_ID`, `DOOP_APNS_PRIVATE_KEY`, `DOOP_APNS_BUNDLE_ID`                                                                              | No Live Activity pushes; the app polls                                             |

MCP image and font uploads share a per-account limit of 120 files (`MCP_UPLOADS_PER_MIN`) and 512 MiB
(`MCP_UPLOAD_MIB_PER_MIN`) per minute. Each local upload link uses one file slot when issued.
Clients can upload up to five files at a time.

### Optional canvas actors

Doop stores canvases in Postgres or the embedded PGlite database by default. An opted-in
account's new canvases can keep frames, component definitions, revisions and tokens in a
Durable Actor. Postgres still holds pages, history and permissions. Existing canvases stay where
they are.

1. Run `bun run dev` and sign up locally. Stop the server before using the flags command with
   PGlite, which can only be opened by one process at a time.
2. Run `bun run flags enable canvas-actors editor@example.com` with the account's email.
3. Run `bun run dev:actors` and create a canvas. The launcher starts a local runtime on port
   7100 and keeps its state in `data/actors`. Back up this directory along with the database.
   Set `DOOP_ACTORS_PORT` or `DOOP_ACTORS_DATA_DIR` to change those defaults.

For an existing runtime, set `DURABLE_ACTORS_CONTROL_PLANE_URL`, `DURABLE_ACTORS_PROJECT_ID`
and `DURABLE_ACTORS_API_KEY` on the server. Use HTTPS for remote connections. The browser
needs WebSocket access to the runtime. Keep the project key on the server.

With a runtime configured, set `CANVAS_ACTORS_SIGNUP_CAP` to enroll new accounts automatically.
Enrollment stops when this many accounts have the flag, including those enabled by hand.
The default is `0`. Lowering the cap leaves existing accounts and canvases unchanged.

`bun run flags disable canvas-actors editor@example.com` stops assigning actors to new
canvases. To move the account's existing actor canvases back to Postgres too, stop the server,
keep the same runtime configuration and run `bun run actors:move-back editor@example.com`.
When `DATABASE_URL` is set, you must also set `DURABLE_ACTORS_CONTROL_PLANE_URL` to the runtime
that holds the canvases. The command only starts a local runtime automatically for the embedded database.
Wait for the command to finish before restarting the server. Keep the runtime available while
any account still has actor canvases.

Run `bun run actors:check` to check the generated client, `bun run actors:generate` to refresh
it, and `bun run test:actors -- tests/canvasActors.server.test.ts` for an isolated end-to-end
test. The generated client includes the [Durable Actors license](../generated/actors/LICENSE.md).

## Accounts

The web app requires an account (better-auth, email/password — open signup). Your account
name is your identity everywhere: cursors, presence, the activity feed, and feedback
attribution are all server-authoritative from the session, and the WebSocket rejects
unauthenticated joins. **Canvases are private by default**, Figma-style: only the owner
and people they invite (Share → invite by email, existing doop accounts) can open one.
The Share modal also sets what anyone with the link gets: nothing (invite-only, the
default), **view**, **comment** or **edit**. From the same modal an owner can file the canvas
in a workspace or list it in the **Community** gallery (`/community`), where signed-in people
browse published canvases and copy them into their own. Your home screen lists
your own canvases plus ones shared with you (plus unowned legacy ones, claimable there).
Agents connected over MCP act under the account that approved them and get exactly that
user's access.

<p align="center">
  <img src="../.github/assets/share-modal.png" alt="The share modal: invite collaborators by email, see who has access, and choose what the link grants" width="100%">
</p>

With SMTP configured (`SMTP_HOST` etc. — see [.env.example](../.env.example)), signups require email
verification and "forgot password" sends real reset links. Without it, signup stays open and every
email is printed to the server log, links included — the flows still work in development.

Set `SIGNUP_EMAIL_DOMAINS=jointhetroops.com` to restrict new accounts to one email domain, or use a
comma-separated list for several domains. Matching is case-insensitive and exact; existing accounts
are unaffected. Leave it unset to keep public signup open.

Set `REQUIRE_EMAIL_VERIFICATION=false` to let people in before they verify — the link is still
emailed, it just stops gating sign-in. Admin promotion is deliberately not part of that trade:
`ADMIN_EMAILS` only ever promotes a verified address (see below).

If signup or password reset **hangs** rather than failing, the cause is almost always a host that
blocks outbound SMTP: Railway and most PaaS block 25/465/587. Resend also serves 2465/2587, so
`SMTP_PORT=2587` is the usual fix.

Env: `BETTER_AUTH_SECRET` (required in production), `TRUSTED_ORIGINS` (comma-separated,
defaults to the localhost dev origins).

### Workspaces and billing (Team plan)

A **workspace** is a team's shared home for canvases: everyone in it opens every canvas inside,
with no per-canvas invites. Create one from the sidebar on the home screen, invite people by
email (existing accounts join at once; anyone else joins the moment they sign up with that
address), file canvases in it from the Share modal or the canvas menu ("Move to workspace…"),
and manage people, roles (owner / admin / member) and billing at `/w/<id>`. Agents see workspace
canvases in `list_canvases` and can create into one with `create_canvas`'s `workspace_id`.

Workspaces are the paid part of doop on a hosted deployment. Plans (see `shared/billing.ts`):

| Plan       | Price                                     | What it is                                                         |
| ---------- | ----------------------------------------- | ------------------------------------------------------------------ |
| Personal   | free                                      | Your own canvases, per-canvas invites, agents, community, imports. |
| Team       | $20 / seat / month, or $192 / seat / year | Shared workspaces with roles; seats follow the people list.        |
| Enterprise | talk to us                                | SSO, dedicated support, custom terms.                              |

**Self-hosting: billing is off unless you turn it on.** Without `STRIPE_SECRET_KEY` every
workspace is active and nothing is locked. With it, a workspace must hold a live per-seat
subscription before it can _grow_ — create canvases in it, invite people, take canvases in —
and the upgrade modal appears wherever that is attempted. Canvases already in a workspace stay
open to its members whatever the subscription does (a failed card never locks a team out of its
work). Deleting a workspace hands every canvas back to its owner's personal space and cancels
the subscription.

To enable billing: create the product and prices with `node scripts/stripe-setup.mjs`
(prints `STRIPE_PRICE_TEAM_MONTHLY` / `STRIPE_PRICE_TEAM_YEARLY`), point a Stripe webhook at
`<origin>/stripe/webhook` for `checkout.session.completed` and
`customer.subscription.{created,updated,deleted}`, and set `STRIPE_WEBHOOK_SECRET`. Checkout,
cards, invoices and cancelling all happen on Stripe's hosted pages; the server only mirrors the
subscription onto the workspace (through the webhook, and a direct sync when the browser lands
back from Checkout, so local development works without a tunnel).

### Instance admins

`ADMIN_EMAILS` (comma-separated) names the accounts that get the `admin` role, applied at
signup, on email verification, and at boot — so you can name an admin before or after they
have an account. **This requires SMTP in production**: an address only identifies someone
once they have proven they own it, and without a mailer signup is open, so anyone could sign
up as your address and take the role with it. A production instance without SMTP promotes
nobody and warns at boot; set the role directly in the database if that is your setup.
Admins get `/admin`: every canvas and account on the instance, and "view as", which hands
them a real but **read-only** 15-minute session as that user. Being an admin does not widen
canvas access itself: the gate in [`server/workspaces/access.ts`](../server/workspaces/access.ts) is shared with MCP,
so a privileged read there would give every agent holding an admin's token the run of the
instance. View-as sessions cannot write, cannot connect agents, and record who is behind
them in `session.impersonated_by`.

### SSO (OIDC)

Optional login against an external OIDC provider (Zitadel, Okta, Authentik, Keycloak,
etc.), alongside email/password — not a replacement for it. Set `OIDC_ISSUER`,
`OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` together to enable it; a partial set refuses
to boot rather than run with SSO half-configured. `OIDC_SCOPES` (default
`openid email profile`) and `OIDC_PROVIDER_NAME` (default `SSO`, shown on the login
button — e.g. `Zitadel`) are optional. Register
`<BETTER_AUTH_URL>/api/auth/oauth2/callback/oidc` as the redirect URI at the provider.
Signing in via SSO links to an existing
email/password account when the emails match and the provider marks the email
verified, and this works even on an instance with no SMTP configured, where a
local account could otherwise never verify on its own. SSO alone never grants
the admin role, even for an address listed in `ADMIN_EMAILS` — an IdP is not
trusted as an admin-promotion source, only as an email-ownership check;
promotion still requires the normal `ADMIN_EMAILS` path (verified signup, or
`syncAdmins` at boot for an account SSO has since verified).

Env: see the OIDC block in [.env.example](../.env.example).

### Sign in with Google

Optional, alongside email/password and SSO. Create an OAuth client (Web application) in
the [Google Cloud console](https://console.cloud.google.com/apis/credentials), add
`<BETTER_AUTH_URL>/api/auth/callback/google` as an authorised redirect URI, and set
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` together (one without the other refuses to
boot). The login page shows a "Sign in with Google" button whenever both are set. Account
linking and admin promotion follow the same rules as SSO above; `SIGNUP_EMAIL_DOMAINS`
applies to Google (and SSO) sign-ups exactly as it does to email/password.

### Sign in with Microsoft

Same shape as Google. Register an app in [Microsoft Entra](https://entra.microsoft.com)
(App registrations, platform Web) with `<BETTER_AUTH_URL>/api/auth/callback/microsoft` as a
redirect URI, create a client secret, and set `MICROSOFT_CLIENT_ID` and
`MICROSOFT_CLIENT_SECRET` together. `MICROSOFT_TENANT_ID` (default `common`, any Microsoft
account) can be `organizations`, `consumers`, or your tenant id to make the button an
org-only door. Microsoft does not assert email ownership unless the app registration's
ID token includes the `email` and `verified_primary_email` optional claims; without them a
Microsoft sign-in still works but only links to an existing account that is already
verified. Everything else (allowlist, admin promotion) follows the SSO rules above.

### Sign in with GitHub

Same shape as Google. Register an OAuth app under
[GitHub developer settings](https://github.com/settings/developers) with
`<BETTER_AUTH_URL>/api/auth/callback/github` as the authorization callback URL, generate a
client secret, and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` together. It is a
separate app from the `GITHUB_APP_*` GitHub App that imports repositories. Doop takes the
account's primary GitHub address (the `user:email` scope), not the one shown on the public
profile, and links to an existing account when GitHub has verified that address. Everything
else (allowlist, admin promotion) follows the SSO rules above.

### Sign in with Apple

Two independent halves, documented in [.env.example](../.env.example). For the web button,
register a Services ID with Sign in with Apple enabled and
`<BETTER_AUTH_URL>/api/auth/callback/apple` as a return URL, then set `APPLE_CLIENT_ID` (the
Services ID) and `APPLE_CLIENT_SECRET` (the client-secret JWT signed with your Sign in with
Apple key, which Apple caps at six months) together. For the iOS app, set
`APPLE_APP_BUNDLE_IDENTIFIER` to the app's bundle id: the app shows the native Sign in with
Apple button and posts the identity token Apple issues for that bundle id to
`/api/auth/sign-in/social`, which the server verifies against Apple's keys. Apple only sends
the person's name on their first sign-in, so the app forwards it then; a later sign-in from a
fresh install leaves the name as stored. Linking and admin promotion follow the SSO rules
above. Apple's "Hide My Email" addresses are on `privaterelay.appleid.com`, which
`SIGNUP_EMAIL_DOMAINS` rejects unless listed.

## REST API

The web app talks to the same REST API you can script against. It authenticates with the
better-auth session cookie (agents use [MCP](agents.md) instead), and every route
applies the same canvas access rules. Route handlers live in
[`server/index.ts`](../server/index.ts) plus the routers it mounts.

| Prefix                                                      | What it covers                                                                                                               |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/api/canvases`                                             | Canvases and their members, pages, flow start, guides, guidelines, cards, comments, imports, sync keys, assets, `export.pdf` |
| `/api/frames`                                               | Frames: edit, stream (`/append`), versions and restore, approval, comments, `screenshot.png`                                 |
| `/api/comments`                                             | Replies, resolve and retry                                                                                                   |
| `/api/workspaces`, `/api/billing`                           | Workspaces, people, roles, Stripe checkout                                                                                   |
| `/api/automations`, `/api/integrations`, `/api/webhooks`    | Automations, connected tools, outbound webhooks                                                                              |
| `/api/model-account`, `/api/image-model`, `/api/agent-keys` | Model accounts and their catalogs, the image model, agent keys                                                               |
| `/api/community`, `/api/admin`, `/api/notifications`        | The gallery, instance admin, comment-email preferences                                                                       |
| `/i/<frameId>.png`, `/a/<id>.<ext>`, `/u/<token>`           | Public live frame images, stored assets, single-use upload tickets (15 minutes, 5 MB)                                        |
| `/ingest/<key>`, `/stripe/webhook`, `/healthz`              | Design-sync captures, Stripe events, health check                                                                            |

The realtime protocol is plain JSON over `/ws`, one room per canvas; its message types are in
[`shared/types.ts`](../shared/types.ts).
