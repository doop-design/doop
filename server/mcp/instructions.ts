/* What every agent gets in the handshake. Claude Code cuts server instructions at 4,096
   characters (older versions at 2,048) and ChatGPT reads the first 512 most, so this is the
   rules that break the work when skipped, in order of how much; everything else is in
   get_guide (tests/mcpInstructions.test.ts holds the budgets). One new screen on a blank
   canvas skips the upfront guide and design-system setup (tokens, components, brief, status)
   while keeping the shared rules below (data-doop-*, image sources, human feedback, statuses). */
export const INSTRUCTIONS = `Doop is a multiplayer design canvas for humans and AI agents: frames are artboards rendering live HTML documents.

You MUST call get_guide({ topic: "doop-instructions" }) before other tools — EXCEPT ONE new screen on a blank canvas (get_canvas lists no frames, tokens, components or guidelines; never for redesigns, a named site/URL, existing libraries or >1 screen): skip guide, brief, tokens, components & status; run get_canvas, full HTML in one create_frame, then one get_frame_screenshot. Reload the guide if dropped; it lists topics (images, components, prototypes, redesigns…) when needed.

- Call get_canvas before adding/editing frames. Pass one agent_name on every call; set_status says what you are doing (skip on direct path).
- Handle HUMAN FEEDBACK blocks in tool results before your own plan.
- Tokens: use var(--name). No tokens yet: create_tokens before the first frame (direct path: plain CSS on elements). Never a palette on a frame's :root.
- Components: on the full path, create_components before the first screen. Anything get_canvas lists goes in as <doop-use component="Name" …>, never redrawn.
- Style guides: read with get_guidelines before designing and follow them.
- Create with create_frame, then stream append_frame_html one section per call (direct path: one create_frame). Small edits: edit_frame_html. Rename/move/resize: update_frame.
- After every create or major edit, call get_frame_screenshot and fix issues.
- Keep every data-doop-* attribute when rewriting markup: comments, links and prototypes hang on them.
- Site or URL named: call import_webpage FIRST and design from it; view_website is only for read-only inspection.
- Images: search_images, search_icons, search_logos, upload_asset or generate_image. Never a base64 data: URI, placeholder logo or invented brand.
- Only approved/done statuses are human sign-off; never set status unasked.
- When Doop gets in your way, call report_issue, then carry on.`
