---
name: report-issue
description: Turn a problem with doop into a GitHub issue a maintainer can act on - check it is not already reported, collect the version and a reproduction, draft it, and file it once the person agrees. Use when asked to "report this", "file a bug", "open an issue", "tell the doop team", "request a feature", or when a setup or usage problem turns out to be a bug in doop. Not for security problems, which are reported privately (SECURITY.md).
---

# Report an issue

Issues go to https://github.com/doop-design/doop/issues. A good one lets a maintainer reproduce the problem
without asking a question back. Nothing is filed until the person has read the draft and said yes: an issue is
public and carries their name.

## 1. Is it an issue at all

- **A security problem** (reading or changing what an account should not reach, a leaked secret, a way around
  sign-in): stop. Do not open an issue and do not describe it anywhere public. Send the person to
  **Security → Report a vulnerability** on the repository, as [SECURITY.md](../../../SECURITY.md) says.
- **A question or a setup problem**: try the `getting-started` skill and the docs first. File it only if the docs
  are wrong or missing, as a docs issue.
- **A bug, a missing feature, or wrong docs**: continue.

## 2. Look for it first

```bash
gh issue list --repo doop-design/doop --state all --search "<two or three words from the error or the feature>"
```

Search twice, with the error text and with a plain description. If one matches, show it to the person and offer
to add what is new as a comment instead of opening a duplicate. Without `gh`, search on the issues page.

## 3. Collect the facts

For a bug, gather these yourself where you can and ask only for what you cannot see:

```bash
git rev-parse --short HEAD; grep '"version"' package.json; bun --version; node --version; uname -sr
```

- How doop runs: `bun run dev`, Docker, a deployment of their own, or doop.design.
- Where it shows: the browser and its version, the desktop or mobile app, or an agent over MCP (which client).
- Steps that reproduce it, starting from a new canvas if possible. Run them yourself before writing them down;
  say so in the issue if you could not reproduce it.
- What happened and what they expected.
- The error itself: the lines from the server log or the browser console, not a description of them.

For a feature, collect what they are trying to do, what they do today instead, and what they would expect doop
to do. One request per issue.

## 4. Take out what must not be public

Read everything you are about to paste. Remove API keys, agent keys (`dpk_…`), sync keys (`dk_…`), session
cookies, bearer tokens, the contents of `.env`, email addresses and the HTML of private designs. Replace canvas
and frame ids from a real deployment with placeholders. If a log line cannot be cleaned, leave it out and say a
line was removed.

## 5. Draft it

Title: what is wrong, in plain words, without a prefix. "Frame stays blank after `set_frame_html` on a canvas
with two pages", not "Bug: frames".

Body for a bug:

```markdown
## What happens

## Steps to reproduce

1.

## Expected

## Environment

- doop: <version> (<commit>), run with <bun run dev | Docker | own deployment | doop.design>
- Bun <version>, Node <version>, <OS>
- <browser or client and its version>

## Logs
```

Body for a feature: `## What I am trying to do`, `## What I do today`, `## What I would expect`.

Add a last line naming the kind and the area in words (for example "Kind: bug. Area: MCP"), taken from the
repository's `type:` and `area:` labels. Reporters cannot set labels themselves; maintainers apply them.

## 6. Show it, then file it

Show the person the title and the full body, and ask whether to file it. Only after a yes:

```bash
gh issue create --repo doop-design/doop --title "<title>" --body-file <file with the body>
```

Without `gh`, or if they would rather post it themselves, give them the text and the link
https://github.com/doop-design/doop/issues/new. Afterwards, give them the issue's URL.

## Not the same thing

The MCP tools `report_issue` and `share_feedback` send a note to the admins of the doop server the agent is
connected to. On a self-hosted server that is the person's own team, not the doop maintainers, so a bug in doop
itself still needs a GitHub issue.
