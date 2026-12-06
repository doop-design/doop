# Canva on a local Doop instance

Doop uses the [official Canva CLI](https://www.canva.dev/docs/apps/canva-cli/) and the Canva Connect API
to exchange editable designs through PowerPoint. Keep the CLI signed in under the same OS account
that runs the Doop server.

1. Install the Canva CLI and run `canva login`.
2. Sign in to your local Doop account. Get its ID from the `user.id` field of the signed-in
   `GET /api/auth/get-session` response. The local browser's Network panel can show this response.
3. Set `HOST=127.0.0.1` and `DOOP_CANVA_LOCAL_USER_ID=<your Doop user ID>` in the server's `.env`,
   then restart the server. IPv6 loopback (`::1`) is also supported.
4. On a canvas, choose **Import → Canva**, then enter a full Canva design URL or its design ID.
   In **Export**, select the Doop frames to send and choose **Export to Canva**. The result links to
   a new Canva design in your signed-in Canva account.

The server restricts this connection to one Doop account on a loopback listener. The Canva CLI
uses a single OS user's credentials, so keep this configuration on your local machine and outside
any public reverse proxy. Other Doop users cannot use this connection. The CLI owns authentication
and Doop never copies the login token. Imported images follow Doop’s existing asset policy: files are
served by opaque asset URL without a session.

## Editable content and format limits

- Use the Canva page picker or page ranges in Doop to transfer up to 40 pages at a time. Doop reads
  the editable PowerPoint representation that Canva makes available for the design.
- Export up to 40 frames of the same dimensions per Canva design. The export follows the selection
  list order. The original Canva design stays available as a separate file.
- The converter keeps supported text, photos, and simple shapes as distinct elements. CSS effects,
  complex or overlapping graphics, Canva-specific effects, animations, and fonts unavailable on the
  other side can change the result. Export warnings identify frames that require rasterized artwork.
- Some Canva design types don't support PowerPoint export or support only selected pages. If Canva
  refuses the starting design, try a supported page selection or Canva Presentation.
  [Canva export formats](https://www.canva.dev/docs/apps/rest-apis/reference/exports/)

## MCP and HTTP

The authenticated Doop account configured above also has the `import_from_canva` and
`export_to_canva` MCP tools. HTTP clients can POST to `/api/canvases/:id/canva/import` with
`{ "design": "DA…", "pages": [1, 2] }` or to `/api/canvases/:id/canva/export` with
`{ "frameIds": ["…"], "title": "Design name" }`. Import optionally accepts a destination `pageId`.
Canvas permissions still apply.
