# Console audit

Reviewed on 2026-12-24 against `4512d43`. The [journey and screen checks](ui-tour.md#file-sync-journey) cover the operator flow. This audit covers the web console, Mac icon build and a static review of the sync engine.

## Journey

| Task | Risk found | Change and check |
| --- | --- | --- |
| Unlock | A locked session offered actions it could not perform. | Put access before troubleshooting. Hide link commands until the server accepts the session. |
| Pair | Reloading lost an outgoing request. Two pending requests could share the same focused Confirm button. | Restore active requests. Move focus to the new peer, discard clicks that straddle requests and ignore superseded responses. Display the result before refreshing links. |
| Check a copy | A new schedule could obscure the last outcome. One failed recipient could make a finished copy look incomplete. | Show the finish time with the outcome, then the next run if scheduled. On the host, match each recipient to its own result. Show the local device even in a condensed diagram. |
| Investigate | An operator could miss the reason for a failure. | Open transfer details for a new problem. Keep a manual collapse when the explanation arrives later. Query local explanations only. Back off for 30 seconds after an unsuccessful lookup for the same run. |
| Edit and return | Repeated renders could discard a draft or replay motion. | Build controls on first open. Preserve visited forms and focus across status updates. A control opened during a save unlocks to its own initial state. Restore focus on Back. |

The web folder uses the same build-time Lucide outline family as the tabs. The Mac app uses the system folder symbol. The Mac target includes the layered Icon Composer document. XcodeGen produced the expected resource phase and asset name, and the asset compiler emitted a macOS icon and asset catalog. The browser and Unraid use PNG exports. These checks do not cover installation of a signed Mac build.

## Browser measurements

Headless Chrome 159 on Apple Silicon, macOS 27.2. Use one two-recipient scheduled link, replicate its records with unique folder and offer IDs and measure the Links list with no detail selected. Force layout after each render. Count list descendants, then take the median of nine unchanged refreshes and observe list mutations. Event listener counts cover the whole page. Timing samples include layout and exclude network time. Small timing differences vary across runs.

| Links | First render, ms | Median refresh, ms | List elements | Mutations per unchanged refresh |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1.3 → 1.6 | 0.1 → 0.1 | 100 → 24 | 14 → 0 |
| 20 | 8.1 → 6.3 | 0.8 → 0.2 | 2,000 → 480 | 280 → 0 |
| 100 | 33.9 → 19.0 | 4.1 → 0.5 | 10,000 → 2,400 | 1,400 → 0 |

- At 100 links, page listeners fell from 1,268 to 68. The overview skips unvisited forms and reuses a card when its visible data is unchanged. Opening more links retains their forms to preserve drafts.
- Open and close the same detail and refresh its list 200 times, collecting garbage every 50 cycles. The revised page held 1,130 DOM nodes and 81 listeners at all four samples. JS heap readings were 2,147, 2,147, 2,149 and 2,149 KiB. This short test cannot establish long-term memory safety.
- The embedded browser PNG fell from 23,993 to 11,225 bytes. HTML fell from 90,709 to 57,119 bytes, or 32,936 to 19,567 bytes using local gzip compression.
- Two idle servers returned seven sync status reads in 120–185 ms, including network time. Responses were 854–924 bytes. These samples say little about a busy transfer.
- Browser checks used read-only server data, synthetic pairing swaps and an offline kit. Checks covered light and dark layouts from 320 to 1,440 px, focus return, keyboard tabs, history, live polling during an edit, 200% text, forced colors, reduced motion and selected axe checks. Manual checks with assistive technology remain useful.

## Engine follow-up

The following items are code-review findings. Reproduce them with disposable folders and isolated nodes before changing scheduling, verification or recovery behavior.

| Priority | Code path and concern | Measurement to make |
| --- | --- | --- |
| 1 | `sync_engine/sharing/link_settings.rs`, `service.rs`, `controller.rs`. Changing active batch links can rebuild shared settings. Session shutdown aborts outstanding jobs. | Start and finish link B during a large copy on A. Check job cancellation, recovery state and file integrity on A. Verify explicit pause and revocation still interrupt the intended link. |
| 2 | `sync_engine/rclone.rs`. Hashing, inventory copies and persisted pending state may scale with total files and destinations. | Compare one changed file in trees of 10k and 50k files with one and three recipients. Record peak resident memory, bytes read, manifest size and time spent hashing. Preserve post-copy verification. |
| 3 | `sync_engine/controller.rs`. Due folders can create concurrent jobs at multiple entry points. | Compare one and five simultaneous schedules. Measure child processes, aggregate memory, disk throughput and completion time before choosing a concurrency limit. |
| 4 | `sync_api.rs` and `sync_engine/service.rs`. Status reads refresh rosters and share service state. Polling can delay recognition of completion. | During the same runs, measure status latency, busy responses, response size and time from Run Now to first transfer and reported completion. Separate polling delay from transfer time. |

No live schedule, trust decision, file, transfer limit or engine recovery rule was changed for these measurements.
