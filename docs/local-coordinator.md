# Local batch coordinator

Run `npm run coordinate -- --input examples/games.local.json --workers 3` from this repository. Pass `--plan` to inspect the batch without launching a browser or model. Input accepts `{games:[{id,url}],spec:{...}}`, a JSON array of public demo URLs, or a text file with one URL per line. Defaults: one normal spin, one Ante spin when available, all purchases, normal speed. Change them in `spec`.

The coordinator owns a local SQLite queue and one local MCP runner. Each worker claims a different game; each game uses a separate Playwright BrowserContext. Known controls execute without model calls. Only `needs_input` starts a Codex CLI visual session with a screenshot and a short brief. There is no model polling during loading, spins, animations or free spins. Logs print only state changes. These are automatic CLI sessions, not desktop chat windows.

## Context and usage

Every visual decision is a fresh session, so transcripts do not accumulate and no model-generated compaction summaries are needed. Workers share verified controls for the same game and compact provider-wide control hints through SQLite. Cross-game hints contain no coordinates. Only facts backed by completed actions are published. Past coordinates are hints, never automatically replayed on a different screen. Shared text is limited to 2400 characters; the whole text prompt must fit within 6000 characters. These are character bounds, not exact token counts. Images and the model's own instructions add tokens. Classifier images are resized locally to at most 768 pixels wide, preserving aspect ratio; full-resolution evidence stays untouched.

The classifier has a dedicated local Codex home, minimal base instructions, no user MCP catalog, and shell, browsing, other agents and app tools disabled. Its local `auth.json` is a same-machine hard-link reference to the existing file login; no credential content is printed or added to prompts. Managed account policy still applies. The current desktop runtime is preferred over an older npm CLI; set `CODEX_BIN` explicitly if needed. It receives an image and returns a single structured decision. The coordinator validates its output and a fresh observation before issuing a browser command. It cannot mark a game completed: completion must come from the runner's coverage planner.

Provider-reported input, output and cached-input tokens, session ID, model and duration are stored per call. Reports also include game durations and totals per worker. Unknown usage is `null`, not zero. A batch with no visual decisions has zero model calls. Cached input is included in input totals and must not be added twice. `--max-tokens N` stops admitting new calls after measured input+output reaches N; simultaneous calls may overshoot it. This is not a provider-enforced token cap or a billing estimate. Default model: `gpt-6-luna`, low reasoning; change `--model` or `--reasoning` explicitly.

## Resume and stop

`npm run coordinate -- --status` reads the latest report from local SQLite without opening a browser or calling a model. The full report lists game results, worker assignments and token usage. Files live below `work/coordinator/` and are ignored by Git.

Reusing the same normalized input resumes only queued games. Completed games are skipped. An interrupted running game becomes `needs_review` and is never automatically repeated, even if the previous command reply was lost. Original job IDs, command IDs and local browser evidence are retained. A process lock refuses a second coordinator on the same queue. Ctrl+C stops the batch and closes its browser process; uncertain actions remain for review. Existing session renewal applies inside each game; it does not restart a pending round.

## Pi

`--engine pi --model PROVIDER/MODEL` selects the optional Pi adapter. Set `PI_BIN` to its installed CLI `.js` or executable if needed. Pi must be installed and authenticated separately; the coordinator does not copy Codex credentials. It uses one-shot JSON mode with no tools, extensions, skills, prompt templates or session history. Selecting an unavailable engine fails before any game is opened, with no silent fallback to a paid provider.

Pi may reduce the harness prompt overhead. It does not make screenshots or generated tokens free. Use reported tokens to compare the same screenshot/model/provider; there is no measured Pi saving until that comparison has run. Codex and Pi adapters use the same shared local queue and facts.
