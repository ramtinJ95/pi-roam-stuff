# Whiteboard

A Whiteboard is a native, named Roam thing with the real Excalidraw 0.18.1 editor. Create as many as you want in a project. Create one in a session instead for session-scoped work. This is separate from Pi's built-in Canvas.

## Drawing and sharing

1. Click the **Whiteboard** drawing icon beside the chat composer to open or close the current board. Closing waits for pending edits to save. Click the adjacent arrow to choose another board or create one. For a project-wide board, in the intended project add a **Whiteboard**, name it and open it. Try R for a rectangle, A for an arrow, T for text and P for free draw. Wait for **Saving…** to disappear before closing or sending a mention.
2. Mention the drawing in chat with **@**. An authorized agent gets a visual preview when available and the elements' IDs, positions and text. Try: “Explain this flow, then mark the missing step in red.”
3. For another project, open **Share** on the drawing itself. Give the target session's agents **Viewer** to see the sketch or **Participant** to draw. Then mention the canvas there, or use **Copy canvas ID** and tell the agent to read that Whiteboard ID. Knowing an ID doesn't grant access. People can use the same Share sheet.
4. Revoke in Share. Inherited workspace permissions still apply; removing a direct grant doesn't erase existing chat snapshots or other copies.

Editors can make canvases; participants and above can draw. Share is controlled by Roam. No public Excalidraw room or third-party storage is involved.

## Storage and collaboration

Roam owns a persistent, versioned thing value per canvas, including live elements, referenced images, background/grid settings, a revision and an optional JPEG. No second database or credentials. Pan, zoom, selection and undo history are local. The scene limit is 8 MiB (including inline files) and 20,000 elements. The JPEG is bounded separately to 1 MiB encoded. The revision is a concurrency token, not a history browser.

Changes autosave after a short pause. Clean views refresh on another writer's save. Simultaneous edits **don't merge**: a stale save is rejected, and the editor keeps the local drawing available to download as an editable .excalidraw file before reloading. Wait for saving to finish before leaving. Remote revisions preserve your view on a nonempty canvas but reset undo history. There are no live cursors or offline write queue.

The editor follows the active Pi Roam theme, including live changes. Its static page contains no drawing data: only the authorized parent view passes scene data to its isolated frame. The editor is bundled locally in a sandbox, with network embeds, external links and remote fonts blocked. System fonts substitute for the large CJK fallback. Browser clipboard, file picker and third-party library features can be restricted in this sandbox. Use the in-editor tools or drag a file onto the canvas.

## Agent interface

The ramtin.whiteboard.canvas kind supplies make (name and optional workspace), read (canvas and optional start), and draw (canvas, revision, add and/or remove). Use the tool names from the session's API. Read first. The response contains a compact JSON items string, revision, optional next offset and optional image. A drawing produced by a tool has no JPEG until a writable editor renders it. Long freehand paths include up to 64 sampled points even when there is no preview. A mention is a snapshot, not a subscription.

Example draw arguments after reading a canvas:

~~~json
{
  "canvas": "<canvas id>",
  "revision": 0,
  "add": [
    {"type":"rectangle","x":20,"y":20,"width":150,"height":70,"fill":"#d3f9d8"},
    {"type":"text","x":52,"y":42,"text":"Review"},
    {"type":"arrow","x":175,"y":55,"width":100,"height":0}
  ]
}
~~~

Up to 200 additions and 200 removals by ID per call. Shapes: rectangle, ellipse, diamond, text, line, arrow. For lines/arrows width and height are signed deltas. Use the returned revision or read again. If someone else saved, re-read rather than replaying blindly.

## Build and install

Use Node >=26.15.1 and npm. From this folder:

~~~sh
npm ci --ignore-scripts
npm run build
npm run check
npm test
npm run test:page
npm run test:editor
npm run test:roam
npm run test:persistence
~~~

The persistence test draws on four boards in two disposable projects, restarts the private server twice, and checks exact scene restoration, isolation, sharing and revocation. It does not restart the installed Pi.

The browser tests need Chrome (set CHROMIUM_BIN to a Chromium executable if needed). Server tests use isolated Pi instances, including a scripted model. Build outputs are ignored by Git. The self-contained plugin folder to install is **dist/whiteboard**, not the source root. Rebuild before applying source changes.

For a chosen running Pi, with owner authorization, install that folder as a local plugin source using Pi's plugin manager, or run:

~~~sh
pi-roam plugin install "$PWD/dist/whiteboard" --dir /path/to/your/private-pi
~~~

Apply the plugin change on that Pi. Keep this folder in place while linked. The plugin uses the Pi Roam 1.12 v1 API. Upstream editor: [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT).
