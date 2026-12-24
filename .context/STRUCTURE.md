# STRUCTURE - doop

Where code goes, when to share it, and how to fix a bug so it stays fixed. Read it before adding a module, a worker, a
cache or a second way to do something. The short version is in [CODESTYLE.md](CODESTYLE.md#structure).

These rules are for new code and for code a change already reworks. Nothing is moved just to match them.

## The three parts of a server feature

1. **Entry points** receive a request: `server/routes/`, `server/mcp/tools/`, `server/resident/toolHandlers.ts`,
   `server/agentApi.ts`, `server/realtime/`. An entry point checks access, reads the input, calls one operation and
   words the answer for its caller. It makes no product decisions.
2. **Operations** do one thing a person or an agent can ask for: save a frame, duplicate a page, rename a token. An
   operation loads what it needs, applies the rules and commits. There is one per job, whoever asks. Canvas writes go
   through `runCanvasWrite`; tools shared by MCP and the Doop Agent live in `server/sharedToolHandlers.ts`.
3. **Rules** decide: may this write land, what does the frame look like after it. They live in `shared/`, take values
   and return values, and touch no store, database, network or clock (pass the time in). That is what makes them easy
   to test and lets the browser and the canvas actor use them too.

A quick test: if a new kind of caller would have to copy lines out of an entry point, those lines belong in an
operation.

## Sharing code

- **One owner per job.** The second caller uses the first one's function. If it does not quite fit, change or split it;
  do not copy it.
- **Share what must change together, not what looks alike.** If a change to one always means the same change to the
  other, they are one thing. Two pieces that only happen to look the same stay apart: joining them ends in a function
  full of flags.
- **A new mechanism explains itself.** A new worker, cache, queue or registry says in its header comment which existing
  one it could not use, and why.
- **Slow work looks slow.** Work that grows with the size of a frame or a canvas is a function named with a verb, never
  a getter or a field. On the server, a new operation calls it through an async function that runs it on a worker.
- **The rules in `shared/` stay synchronous.** A component command reads and writes in one step that nothing may
  interrupt (`ComponentCommandStore`, `withinRevision`), and the worker, the browser and the canvas actor call the same
  functions directly.

## Where a file goes

- A new server module goes in its area's folder (`server/actions/`, `server/realtime/`, …), or in a new folder when the
  area has none, not directly in `server/`.
- Files directly in `server/` move to a folder when a pull request reworks their area. No big move for its own sake.
- When a module starts to do a second job, that job gets its own module. `server/store.ts` and `server/db/persist.ts`
  are already too big: move the part you are changing out, rather than adding to them.

## Fixing a bug

1. **Find the cause, not the place it showed.** Ask what made the bug possible and where else the same thing can
   happen. Say both in the pull request.
2. **Fix it in the owner.** If the same cause sits in several callers, give the job one owner first, then fix it once.
3. **Make it hard to come back.** Add the strongest check that fits: a type that rules it out, then a lint rule, then a
   guard that throws in tests, then a test of the one case.
4. **Too many places to fix at once?** Turn the check on now, with a list of the places not fixed yet. A pull request
   may shorten the list, never lengthen it.

A quick patch is fine when something is broken for people right now. Its comment names the cause, and the real fix is
the next pull request, not a someday.

## Pull requests

- One change each. Moving code and changing what it does are separate pull requests, the move first.
- Leave the area you touch a little better, but only that area.

## Where this has worked here

- **Rate limits:** eleven copies of one time window became `server/rateLimit.ts`.
- **`data-doop-*` names:** one list in `shared/doopAttrs.ts`.
- **Canvas writes:** one entry, `runCanvasWrite`, and a store write outside an operation throws in the tests.
- **Buttons, fields and sizes:** `src/components/ui`, with a lint rule against drawing your own.
- **Layers:** `boundaries/layers` fails lint when a layer imports one it should not.

The last three also have a check that fails when someone goes around them. That is the part to copy.
