# Doop for Claude Desktop

Use this extension to connect Claude Desktop on macOS or Windows to a Doop server your computer can reach, including
localhost or a private server. Claude Desktop runs a local proxy and opens your browser for Doop sign-in. You don’t
need a terminal, an API key or a separate Node installation.

## Choose a connection

- **Doop Cloud or a public HTTPS server.** In the Doop web app, choose **Connect AI → Claude → Connect → Add to Claude**.
  Review the remote connector, select **Connect** and approve the Doop sign-in. This account connection works in
  Claude web and desktop chat without the extension.
- **Local or private server.** Install the Desktop extension below. Claude on the web cannot use this local proxy.

The general Doop Cloud connection at `https://doop.design/mcp` is the extension default. It exposes the full Doop
tool set, including deletion on canvases where you have permission. Review the access requested before connecting.

For a narrower workflow, the [Doop plugin](https://github.com/doop-design/doop/tree/main/claude-plugin) uses
`https://doop.design/mcp/claude`. Once your server supports that endpoint, you can also enter its full URL in
**Doop server URL** and authorize it separately. Its seven tools let you find and read canvases, read frame HTML,
preview a screen, create canvases and frames, and edit existing frames. Enable just one Doop connection per chat to
avoid duplicate tools.

## Install the Desktop extension

In the Doop desktop app, **Add to Claude** opens Claude’s install prompt and fills in the current server URL.
If the app lacks that option, install the extension manually.

1. In Doop, choose **Connect AI → Claude → Connect → Desktop app → Install manually → Download extension**.
2. Open `doop.mcpb` in Claude Desktop. Alternatively, choose **Settings → Extensions → Advanced settings →
   Install Extension** and select the file. Your organization may restrict local extensions.
3. Check **Doop server URL**. For a self-hosted instance, use its MCP URL, such as `https://design.example.com/mcp`
   or `http://localhost:4300/mcp`. Use HTTPS except on loopback. Only connect to a server you trust.
4. Enable the extension. In the browser, check the Doop account and permissions, then approve the connection.
5. Start a new Claude Desktop chat, enable Doop and ask it to read a test canvas. For example, paste the canvas
   link and ask “Which frames are here? Make no edits.”

If sign-in fails, check that the server is running, its configured public URL matches the address you entered and
your browser can reach it. If Claude can read a frame but the card is blank, request a screenshot. A private
server may be reachable from the extension while its images are inaccessible to the embedded preview.

## Data and disconnection

The proxy sends tool inputs to the chosen server and returns results, including designs and screenshots, to
Claude. Changes are saved to your canvas and visible to collaborators. Anyone with a Doop Cloud frame image URL can
see the current render, including later edits. Disconnecting does not invalidate that URL. See
[Doop Cloud’s privacy policy](https://doop.design/privacy). For self-hosted data handling, consult the operator.

The proxy caches OAuth credentials locally under `~/.mcp-auth` by default. Disable or remove the extension in
Claude’s settings to stop it connecting. Removing it leaves the proxy’s separate sign-in cache in place. Revoke the
connection in Doop’s settings to end its access.

## Build and validate

```sh
bun install --frozen-lockfile
bun run build:claude-extension
bun run test tests/claudeExtension.server.test.ts tests/claudeConnection.test.ts tests/connectModal.test.tsx
```

The build writes `public/claude-extension/doop.mcpb`. Both `bun run dev` and `bun run build` include it automatically.
The ZIP contains the manifest, logo, license and pinned `mcp-remote` proxy with its runtime dependencies and licenses.
Claude Desktop supplies Node 20.18.1 or newer. No packages are fetched when Claude installs or starts the extension.

The smoke test extracts the download, runs the proxy against a local test server, and checks OAuth consent and reuse
after restarting. Before distributing it, verify a native installation, sign-in, frame creation and reconnection on
both macOS and Windows. Test a private instance too. Keep this file available for direct installation.
[Claude’s directory no longer accepts standalone MCPB submissions](https://claude.com/docs/connectors/building/mcpb#distribute-your-mcpb).

[Manifest specification](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md) ·
[Proxy](https://github.com/punkpeye/mcp-remote) ·
[Support](https://github.com/doop-design/doop/issues)
