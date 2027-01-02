# Doop for Claude

Design a mobile screen or a landing page in Claude and keep the result on a [Doop](https://doop.design) canvas.
Each screen is an editable HTML frame. Ask Claude to change the headline, adjust the spacing, or try another
color. Follow the frame link to keep working in Doop with your team.

## Connect Doop Cloud

This plugin requires the seven-tool connector at `https://doop.design/mcp/claude`. If that endpoint is unavailable,
the plugin cannot connect. The general `/mcp` connector offers a wider set of tools and requires separate authorization.
Enable only the intended Doop connection in your chat.

1. In Claude on the web or desktop, open **Plugins**. For a local build, choose **Add → Upload plugin** and select the
   plugin ZIP.
2. Open **Doop → Connectors**, add or connect Doop, then sign in to Doop Cloud and review the permissions. On a managed
   plan, an organization owner may need to add the connector first.
3. Start a new chat with Doop enabled. Try the prompts below in order.

For a custom connection, enter `https://doop.design/mcp/claude` in Claude’s connector form.
Confirm the account and return address on the Doop approval screen. The design connector lets Claude find,
preview, create and update designs. If the prompt includes deleting canvases, cancel and check the address.
Doop's existing **Add to Claude** shortcut fills in the general endpoint.
If an older registration lacks the design scope, add a fresh connection to the design URL.

## Try a design

> Create a Doop canvas called North Pier. Design a 390 × 844 welcome screen for a coffee subscription. Use a cream
> background, navy type and a button labeled Join. Show me the preview.

> Change Join to Choose my roast and make the button coral. Keep the rest of the screen unchanged.

> Show me the saved frame and link to it in Doop. Make no further changes.

In web and desktop chat, look for a preview card. If it fails to load, ask Claude for a screenshot or use the frame
link. If a canvas is missing, check the connected Doop account and your access to the canvas.

New screens use self-contained HTML, CSS and inline SVG. Keep them within 64,000 characters and
4,096 × 4,096 pixels. Use literal characters and local fragment links. Edits require the whole frame to
meet the static markup rules. Edit screens that contain scripts, linked assets, forms or shared components
in Doop to preserve their behavior. The preview disables scripts and remote assets. For large canvases,
ask for a specific screen by name.
If someone edits the screen while Claude is working, ask Claude to read the latest version before retrying.

## Claude Code

From a checkout containing the plugin, run `claude --plugin-dir ./claude-plugin` for a local, single-session test.
Once the marketplace is available on the repository’s default branch, run this in Claude Code 2.1.275 or later
to install it from GitHub.

```text
/plugin install doop --marketplace doop-design/doop
```

Use `/mcp` to authenticate and `/doop:design` to start a design. Ask for a screenshot and frame link.
If Claude Code only receives the link, open it in Doop to verify the design. The interactive card appears
in supported chat clients.

## Build a private test ZIP

Run `bun run build:claude-plugin` from the repository root after setup. Upload `claude-plugin/dist/doop.zip`
for private testing. The archive contains the plugin and its skill. The repository’s marketplace file stays
outside the archive. Building a ZIP does not publish a directory listing.

## Access and privacy

Claude can find and inspect accessible canvases, read frame HTML and screenshots, create canvases and frames, and edit
frames subject to your Doop permissions. Edits are saved immediately and visible to collaborators. The plugin offers
no tools to share, delete or publish designs.

Doop receives the tool inputs and stores designs on your account. Anyone with a frame image URL can view its current
render, including later edits. Disconnecting Doop in Claude stops further authenticated calls through that connection
but leaves saved designs and image links intact. Keep sensitive information out of previews.

[Privacy](https://doop.design/privacy) · [Terms](https://doop.design/terms) · [Support](https://github.com/doop-design/doop/issues)
