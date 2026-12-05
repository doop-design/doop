# Contributing

## What lands most easily

- A bug fix with a reproduction — a failing test, steps, or a recording.
- A docs fix. The README is the product manual; a wrong command there costs someone an evening.
- A standard behaviour Doop is missing (a shortcut people expect, a format an import drops).
- An integration the ecosystem already defines, such as an agent client Doop does not list yet.

Bigger work — a new surface, a redesign, a schema change — is easier to accept as a proposal
first. Open an issue, describe the problem, and wait for a maintainer to say the direction is
right before writing the code. A large unreviewed PR is likely to be closed, not because the
work is bad, but because nobody agreed on the shape.

Server, canvas and agent-facing code all carry real regression risk; a change there needs a test
that fails without it. Say what you ran either way.

## Before you open a pull request

1. Search open and closed issues and pull requests for the same thing.
2. For a bug, open the Bug form. For behaviour that does not exist, the Feature form. A question
   goes to [Discord](https://discord.gg/EMvwFq6QAC) rather than an issue.
3. Claim work by commenting on the issue. A maintainer may assign it; either way, saying you are
   on it saves two people writing the same fix.
4. Branch from `main`. Keep the change to one thing.
5. Run what CI runs, and note anything you could not run:

   ```bash
   bun run typecheck
   bun run lint && bun run format:check
   bun run test          # the suite boots a real server; add a path to run one file
   ```

## The pull request

The template asks for four things, and they are the four a reviewer needs:

- **What changes** — the behaviour, in a sentence or two, not a list of files.
- **Why** — the problem it solves, with `Fixes #123` when it closes an issue. PRs land as one
  squash commit whose subject is the PR title, so the title has to satisfy commitlint.
- **Evidence** — the commands you ran and what they printed. A frame that renders differently now
  wants a screenshot or a recording; a fix for something intermittent wants the case you could not
  reproduce spelled out. Do not report a check you did not run: CI runs all of them, and a claim
  that disagrees with it reads as noise.
- **Reviewer notes** — the trade-off you rejected, the platform you could not test on, the reason
  the change is shaped the way it is. An untested path named up front is fine; the same path found
  later is not.

Prefer a small PR that is right to a large one that is nearly right. If it cannot be explained
briefly, it is probably two changes.

## Review

A maintainer reads the diff, not the description alone. Expect comments, and expect to push
follow-ups to the same branch — nothing needs rebasing into a single commit, the squash takes care
of that. Address or answer every comment; a thread left open with a reason is better than one left
open without.

Tests that only assert the code does what it does are not tests. Break the fix on purpose once and
confirm the test goes red.

## Labels

The list is sorted by these, so a labelled issue is one someone can find:

| Label                                                                                       | Meaning                                                    |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `type: bug` `type: feature` `type: docs` `type: chore` `type: performance` `type: question` | what the report is                                         |
| `area: canvas` `area: agents` `area: mcp` `area: components` …                              | which part of the code it touches                          |
| `status: needs triage`                                                                      | not read by a maintainer yet — every new issue starts here |
| `status: needs info`                                                                        | waiting on a reproduction or a detail from the reporter    |
| `status: needs decision`                                                                    | a proposal awaiting a go/no-go on direction                |
| `good first issue` `help wanted`                                                            | open to anyone; a comment claiming it is enough            |

`area:` labels on a pull request are applied from the paths it changes (`.github/labeler.yml`), so
you do not have to pick them.

## Working on the agent clients

Doop is driven by outside agents, so the client integrations are part of the product surface, not
documentation:

- **OpenCode** runs canvas tasks on the desktop app over ACP, and connects to the canvas itself over
  MCP. Both are checked against a specific OpenCode version (`desktop/src-tauri/src/cli_agents.rs`);
  bumping the minimum is a change worth its own PR with the version you tested.
- The MCP setup for every client is in the README under _Connect an AI agent_. Clients change their
  config shape between major versions — `opencode mcp add` in OpenCode 2, for one — so a config
  snippet is worth verifying against an installed copy before adding it.

## CLA, commits, code style

First-time contributors are asked to sign our [CLA](CLA.md) — a bot comments on your first pull
request and signing is a single reply
(`I have read the CLA Document and I hereby sign the CLA`). You keep the copyright to your work and
grant the maintainer the right to distribute it under other terms too (e.g. a commercial license).
The released code stays AGPL-3.0; the CLA is what keeps dual-licensing possible without chasing
every past contributor. Unsigned PRs can't be merged.

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), enforced by commitlint
via a git hook:

```
feat: add frame snap guides
fix(server): close stale websocket rooms
chore: bump dependencies
```

Common types: `feat`, `fix`, `chore`, `refactor`, `style`, `docs`, `test`, `ci`, `perf`.

- **Prettier** formats everything (`bun run format`); no semicolons, single quotes, 120 columns.
- **oxlint** (`bun run lint`, type-aware via tsgolint) covers TS + React hooks, the `process.env`
  ban and the component-layer rules. Warnings fail CI like errors.
- **`bun run typecheck`** must pass.

A pre-commit hook (husky + lint-staged) runs oxlint and Prettier on staged files, and a commit-msg
hook validates the message. Hooks install automatically via `bun install` (the `prepare` script).

CI runs typecheck, lint, format check, build and the test suite (in four shards) as parallel jobs on
every push and PR.
