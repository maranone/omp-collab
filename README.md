# OMP Collab · maranone

Static, customized OMP Collab browser client, built from the source in [`collab-web/`](collab-web/). The compiled site is in the repository root for GitHub Pages branch publishing.

## Use it

After GitHub Pages finishes deploying, point OMP at this browser UI:

```sh
omp config set collab.webUrl https://maranone.github.io/omp-collab
```

Start a session and use `/collab view` for the read-only link. The relay remains `wss://my.omp.sh`.

## Voice narration

`collab-web/` adds an optional spoken monitor of the live session. It observes the frames the page already receives (a read-only frame observer inside `GuestClient`); nothing is added to OMP or to the relay, and upstream behaviour is untouched.

- Narration speaks the session's own text as it is — assistant messages, user messages, tool output. Only events the protocol does not carry in words get short fixed wording: `Reading notes.txt`, `Command finished. output, 44 lines; first errors: …`, `Subagent started scout.`, `OMP started context compaction.`, `Connection lost. Reconnecting.`
- Long tool payloads, JSON dumps, fenced code, ANSI and markdown are shortened for speech; the full recorded content stays in the session registry and is reachable through **Read in detail**.
- Verbosity has four tiers, remembered per browser: **replies only** — the default, only the agent's real replies (the final text closing each turn) plus errors; intermediate messages, tool transitions and progress stay recorded; **normal (transitions)** — every state change; **detailed (progress)** — adds tool updates, subagent progress and reasoning-level changes; **milestones only** — each turn closes with its verdict headline (`Turn complete. verdict: the first sentence of what the agent finally said`, capped at 200 characters) and only errors, warnings, compaction, subagent lifecycle, reconnection and answer requests are spoken on top. The gated tiers are playback-only: everything is still recorded, **Read in detail** speaks what they silenced, and switching tier drops queued chatter (recorded as skipped) without cutting the utterance in progress.
- Controls: **Enable voice** plus a settings panel in the header, and a compact HUD above the composer — pause/resume, skip, read last again, read history, clear queue, verbosity, rate, voice, read user messages, read visible reasoning.
- The queue is FIFO and nothing is dropped when events arrive faster than speech; the pending count and approximate delay are shown. Compaction and subagent activity are narrated in order while the backlog drains.
- Identifiers OMP reuses — the same `toolCallId` in a later turn, retry attempt numbers that restart each turn, a subagent returning to a status — narrate again. Dedup only absorbs snapshot replays *inside* a turn, so a reused id can never silence a later turn.
- A browser that refuses an utterance (a selected voice that disappeared, a failed synthesis) is contained: the item is recorded as failed and the queue keeps draining. After four consecutive failures the engine stops rather than hammering a broken backend; re-enabling voice resumes it.
- Arming needs one click (browser autoplay policy). Once armed, new events narrate automatically; reconnecting never re-recites the transcript, only the number of events recovered during the gap.
- If the browser has no `speechSynthesis`, the monitor reports **No speech in this browser** and still records events.

## Guest images & feed audio

The composer accepts image attachments — paste, the picture button, or drag-and-drop, up to four per prompt. Oversized images are resized in the browser (longest side 1600 px, JPEG ladder) so they stay under the host's 1 MB replication ceiling and survive the round trip into the transcript; rejected files surface as toasts. Attachments ride the collab prompt frame's existing `images` field, so the host model receives them as image blocks with no OMP-side change.

The feed renders audio inline: ```` ```mp3 ````/```` ```wav ````/```` ```audio ```` fences (magic-number sniffing for bare ```` ```audio ````) and `![…](…)` links with `data:audio/*` or `http(s)` audio URLs play in a native `<audio>` player. Videos and multi-megabyte media never travel as bytes through the relay — the host replicates text and small images only — so host them at a URL (the page already embeds `http(s)` image/video links) and paste the link.

## Voice input (dictation)

The composer has a mic button: tap it and speak, and the transcript lands in the prompt textarea for review before sending (interim results appear live; the committed text is kept if recognition ends mid-sentence). It uses the browser's Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`), so support varies — Chrome and Edge have it, Firefox does not; where it is missing the button is disabled with a clear title. Recognition is entirely browser-vendor-dependent (Chrome may process audio server-side); nothing here adds an OMP-side audio channel — dictation becomes ordinary prompt text.

## Privacy

This repository and the static app are public. The app does not upload session transcripts to GitHub Pages: the browser connects to OMP's relay, and Collab encrypts session content before sending it. Keep the generated Collab link private; the room key is in its URL fragment and the link grants the access level it was created with. The custom page does not load OMP's analytics script.

Voice narration keeps its event registry in memory only. Voice preferences — verbosity tier, rate, selected voice, the user-message and reasoning switches — are remembered in this browser's `localStorage`, never sent anywhere. **Save history in this browser** is opt-in (off by default) and stores settled records in IndexedDB under a session-scoped key, expiring after 72 h; **Clear history** removes them. Room credentials and Collab links are never used as storage keys or values.

## Publishing

GitHub Pages should be set to **Deploy from a branch → `main` → `/(root)`**. The root `index.html` and hashed assets are the compiled site.

Rebuild from a checkout of the pinned upstream OMP workspace (`96e4d8eb5ba1212d2d6018f242de266284cffab9`) with Bun 1.4.4 — the monorepo is required because the client resolves `@oh-my-pi/*` through the workspace catalog. Copy `collab-web/src` and `collab-web/test` over `packages/collab-web/`, then in `packages/collab-web`:

```sh
bun install                                # once; bun.lock regenerates if the catalog drifted
bun run gen:export-viewer --write          # after component changes; writes packages/coding-agent/export-assets
bun test voice                           # 120 voice tests (251 across the package)
bun x tsc --noEmit -p tsconfig.json      # not `bun run check:types`: it recurses into `check` on Bun 1.4.4
bun x oxlint src test
bun build ./index.html --outdir=dist --minify --define 'process.env.NODE_ENV="production"' \
  --entry-naming=[hash].[ext] --chunk-naming=[hash].[ext] --asset-naming=[hash].[ext]
mv dist/*.html dist/index.html && cp -R public/. dist/
```

`bun run build` is the same chain, but it fails on Windows (`refusing to pass argument with cmd.exe special characters to a batch file`), so call `bun build` directly there. Asset names are content hashes: copy `packages/collab-web/dist/*` into this repository root, remove the root files whose hashes no longer appear in `index.html`, and commit the generated files.

The source is based on the MIT-licensed [OMP Collab web package](https://github.com/can1357/oh-my-pi/tree/96e4d8eb5ba1212d2d6018f242de266284cffab9/packages/collab-web).
