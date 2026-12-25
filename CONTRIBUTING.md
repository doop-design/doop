# Contributing

## What lands easily

A bug fix with a reproduction. A docs fix — the README is the product manual, and a wrong command
there costs someone an evening. A behaviour Doop is missing that a person already expects. An
integration the ecosystem defines, such as an agent client Doop does not list yet.

Bigger work (a new surface, a redesign, a schema change) is easier to accept as an issue first.
Say what problem you have, and wait for a maintainer to agree on the shape before writing the code.
A large unreviewed PR usually gets closed because nobody agreed on the direction, not because the
work is bad.

Server, canvas and agent code carry real regression risk. A change there needs a test that goes red
without the fix.

## Before you open a pull request

1. Search open and closed issues and pull requests for the same thing.
2. Open the Bug or Feature form. A question goes to [Discord](https://discord.gg/EMvwFq6QAC).
3. Comment on the issue you are taking, so two people do not write the same fix.
4. Branch from `main`, keep it to one thing, and run what CI runs:

   ```bash
   bun run typecheck
   bun run lint && bun run format:check
   bun run doc-lint && bun run knip
   bun run --bun build
   bun run test
   ```

   That is what CI runs, in the same five groups (the test suite sharded four ways). The pre-commit
   hook is a subset — passing it is not passing CI.

## The pull request

The template asks for what a reviewer needs: the behaviour that changes, the problem it solves
(`Fixes #123`), the commands you ran and what they printed, and anything a reviewer would
otherwise have to reconstruct — a trade-off you rejected, a platform you could not test on.

The PR title has to satisfy commitlint, because a PR lands as one squash commit named after it.
Nothing needs rebasing into a single commit; follow-up pushes to the same branch are fine, as long
as every review comment is answered or explained.

Every new issue arrives labelled `type: …` and `status: needs triage` from its form. `area:` labels
on a pull request come from the paths it changes, so you do not pick them. `good first issue` and
`help wanted` mean a comment claiming the work is enough.

## Contributor License Agreement

First-time contributors are asked to sign our [CLA](CLA.md) — a bot comments on
your first pull request and signing is a single reply
(`I have read the CLA Document and I hereby sign the CLA`). In short: **you keep
the copyright to your work** and grant the maintainer the right to distribute it
under other terms too (e.g. a commercial license). The released code stays
AGPL-3.0; the CLA is what keeps dual-licensing possible without chasing every
past contributor. Unsigned PRs can't be merged.

## Commit messages

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), enforced by commitlint via a git hook:

```
feat: add frame snap guides
fix: keep the selection when a frame is reordered
docs: correct the OpenCode MCP snippet
chore: bump dependencies
```

Common types: `feat`, `fix`, `chore`, `refactor`, `style`, `docs`, `test`, `ci`, `perf`.

## Code style

- **Prettier** formats everything (`bun run format`); no semicolons, single quotes, 120 columns.
- **oxlint** (`bun run lint`, type-aware via tsgolint) covers TS + React hooks, the `process.env` ban and the component-layer rules. Warnings fail CI like errors.
- **`bun run typecheck`** must pass.

A pre-commit hook (husky + lint-staged) runs oxlint and Prettier on staged files, and a commit-msg hook validates the message. Hooks install automatically via `bun install` (the `prepare` script).

CI runs those five groups as parallel jobs on every push and PR.
