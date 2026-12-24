# Large frames must not freeze the server

The server runs JavaScript on one main thread. While that thread works through a large frame's HTML, every other
request and every room waits. The editor's own saves already hand this work to a worker thread. This plan makes every
other path do the same, then removes the code that made the freeze possible.

Goal: no request or room message builds or parses a large frame's HTML on the main thread.

This builds on #1056, which fixes sending a whole canvas of large frames. The guard and the test canvas named below
come from it.

Two words used below:

- **Compact form:** a frame's HTML with each component instance as a short `<doop-use>` reference.
- **Full form:** the same frame with every instance written out. Making it from the compact form is slow on a large
  frame.

## Why it keeps happening

- **It is hidden.** `frame.html` looks like a field. On a large frame it is a getter that writes out the full form, so
  any line that reads it can freeze the server. So can `{ ...frame }` and `JSON.stringify(frame)`.
- **It is copied.** Four places save a whole document for an agent, each with its own steps around the save: the HTTP
  API, MCP `set_frame_html`, and the Doop Agent's `set_frame_html` and `commit_frame_rewrite`. A fix to one does not
  reach the others.
- **It is patched path by path.** The server has eleven worker files for frame work, each used by a single module.

So each step below gives one job one owner, moves the callers to it, and adds a check that fails if a caller goes
around it.

## What was measured

The longest time the main thread was blocked, for a made-up frame of 5 million characters (in brackets: 640,000).
Apple M4 Pro, Node 26, embedded database, one or two runs each, on the branch of #1056. Read these as sizes, not as
exact timings.

- The editor replaces the whole document: 23 ms (8 ms). This is what the other paths should cost.
- The API replaces the whole document: 1.4 s (190 ms). About 290 ms of that is making the compact form again for the
  answer, and 150 to 230 ms is looking for repeated markup to mention in it.
- The API changes one word in a frame that holds a component's main: 1.65 s (195 ms).
- The API creates a frame: 1.3 s (155 ms).
- An agent sends a whole design as the last streamed chunk: 970 ms (144 ms).
- A version is restored: 715 ms (105 ms). A version is previewed: 148 ms (33 ms).
- An element gets an id for a comment: 409 ms (53 ms). An instance is inserted: 295 ms (46 ms).
- All instances of a component are detached: about 1.6 s for each frame (162 ms).
- A component changes, and a copied page still carries the mark of that component's main: 1.68 s. The worker cannot
  tell which frame owns the main, gives up, and the main thread does the work again.
- An agent reads a frame that holds a main: 457 ms (93 ms). Other frames: 26 ms or less.
- A page is copied: 191 to 235 ms (about 40 ms).
- On a canvas of about 60 frames of 640,000 characters, renaming a token takes 750 ms and listing print colors 546 ms.

Sending 10 million characters to a worker and back takes under 2 ms of the main thread, so moving the work is cheap.

## Every place that does this work on the main thread

Saving and creating (step 1):

- `write-frame` and `create-frame` in `server/canvasWrites.ts`, through `updateFrame` / `createFrame` and
  `prepareWrite`. Callers: `agentApi.ts`, `mcp/tools/`, `resident/toolHandlers.ts`, `ingest.ts`, `githubRecon.ts`.
- The answer after a save: `compactFrameHtml` in `agentApi.ts`, `frameReuseNotes` in `reuseNotes.ts`.
- `heldForms` in `inlineData.ts`, when an agent sends inline data.
- `frameEdit.ts`, which does the work itself when the frame changed while its worker ran.

Other changes to a frame (step 2):

- Streams (`actions/streams.ts`), version restore (`actions/restore.ts`), element ids (`actions/annotations.ts`).
- Instances inserted, changed and detached, and component edits that rewrite a main (`componentActions.ts`,
  `componentCommandStore.ts`).
- Property edits (`serverPropertyEdit.ts`) and token renames (`tokenRestyle.ts`, `actions/tokens.ts`).

Reading a frame, and updating it after a component change (step 3):

- `get_frame`, `get_frame_html` and `GET /frames/:id/html`; `inspectFrameInstances` in `agentPropertyEdits.ts`.
- `frameView` in `frameViews.ts`, the version preview in `routes/frames.ts`, `renderableFrame` in `store.ts`.
- `propagateIntoFrame` in `actions/propagation.ts`, and `refreshAssetRefs` after it.

Copying (step 4):

- `copyPage` and `duplicateCanvas` in `store.ts`; `writePageCopy` and `saveCanvasCopy` in `db/persist.ts`.

Everything else (step 5):

- Looking through a canvas for a mark: `releaseMains`, `frameHoldsMain` in `components.ts`, `tokenImpact.ts`, and the
  import checks in `github.ts`, `githubRecon.ts`, `ingest.ts`, `meta.ts`, `webpageImport.ts` and `posthog/`.
- Screenshots, PDF, print and layer exports; print colors in `routes/pages.ts`; `frameFit.ts`; `isStandaloneImage`.
- Answers and broadcasts that turn a whole frame into JSON, for clients that do not compose frames themselves.

## Steps

One pull request each. Each waits for review before the next starts.

1. **Agents and the API save and create frames on a worker.** One function saves a whole document for every caller and
   returns the frame, its compact form and the notes for the answer, all from one worker job. The four copies above
   become calls to it.
2. **The other changes to a frame** use the same function's two halves: a worker prepares, the main thread checks the
   version and commits.
3. **Reading.** `renderFrame(frame)` is the one way to get the full form: asynchronous, with one cache bounded in bytes
   and one result shared by identical requests. Agent reads, frame views and component updates move to it. The worker
   is told which frame holds each main, so it no longer gives up.
4. **Copies** are made from the compact form, one frame at a time.
5. **The rest**, in small batches. Then the `frame.html` getter and the workers nobody uses are deleted.

## Decisions

- **Typing keeps a thread of its own.** All frame work shares one service, but a burst of agent saves must never delay
  someone typing in the editor.
- **No second attempt on the main thread.** If components keep changing while a very large frame is saved, the save is
  tried again on the worker, then answered with 503 and `Retry-After`.
- **Copies are stored in the compact form.** Today they are stored in the full form. Both are read already, so nothing
  is migrated and nothing looks different.
- **Not every frame has a compact form** (plain pages, streams, frames that hold a main). A frame holds one text, the
  one its row stores, and `renderFrame` returns that text at once when it is already the full form.
- **Canvas actors stay as they are**, and self-hosted Doop keeps working without them.

## What must not change

- An API or agent save replaces the whole document, starts a new history entry and refuses new inline base64 data.
- An agent's markup with an unclosed component tag is refused. The editor's worker does not check this for whole
  documents today, so step 1 adds it there first.
- A save that sent no version overwrites what is there. It must not start to fail with a conflict.
- Saves to one frame land in the order they were made. Undo, live streams and actor canvases work as now.

## Proof in every pull request

- A test that fails on the old code comes first, starting from `tests/largeCanvasOpen.server.test.ts`.
- The guard from #1056 (`server/writeOutGuard.ts`) grows to catch one large frame and parsing, not only several frames
  written out in one turn. Places not moved yet are on a list in the code. A pull request may only shorten the list,
  and it is empty at the end.
- The longest block before and after, on the same machine. The target is under 100 ms on the 54-frame test canvas and
  on one frame of 5 million characters. A path that cannot reach it says why; the limit is not raised.
- CI counts characters worked on in one turn, because timings are not steady there.
- The matching pages in [../reference/](../reference/INDEX.md) are updated in the same pull request.
