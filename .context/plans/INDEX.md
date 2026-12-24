# doop - plans Index

Complete record of `.context/plans/`. This file is NOT @-imported by CLAUDE.md; it is reached by
link from [../INDEX.md](../INDEX.md), so it costs nothing until someone opens it, which is why it
lists every file in this folder.

## Active

- [main-thread-frame-html.md](main-thread-frame-html.md) - Large frames must not freeze the server: every save, read and
  copy of a frame does its heavy HTML work on a worker, through one owner per job. Five steps, not started.
- [image-descriptions.md](image-descriptions.md) - Three phases, test-first: storage and the
  describer worker, the agent read paths (`get_canvas`, `get_frame`, the resident kickoff), the
  Settings → Agents switch.
- [canvas-performance.md](canvas-performance.md) - Smooth big canvases in the browser: a two-build benchmark in a
  real Chrome window (the sample canvas, 60 and 400 synthetic frames; quick and full modes), then Doop's wasted work
  on camera steps and drags, the camera, off-screen frames, opening a canvas and browser memory. Not started.
