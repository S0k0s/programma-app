# AI Coach & Workout Upgrade Status

Updated: 2026-12-07
Worker: `2026-12-07.1` (Cloudflare version `082b192e-8151-42ea-a90e-4fc18663c4de`), workout schema v4, model `claude-haiku-4-5-20251001` (unchanged).

## Single source of truth

`profile.workoutSequence` (schema v4) is the only program model. Training, Home, Next Workout, the editor, completion, history, the AI context and the Worker tools all read it through `lib/app-core.js`. Legacy `upperA/lowerA/customDays` data is read only when no valid sequence exists, and migration keeps IDs, history, weights, PRs and personal data.

The Worker imports the same `lib/app-core.js`. Each native write runs as one Firestore transaction: an `updateTime` precondition, a backup document in the same commit, then a byte-exact read-back and a SHA-256 digest. The browser re-reads the profile, compares the digest and checks the rendered DOM before it shows "Saved and verified". When the model claims a save in text but no tool ran, or when a tool call is truncated, the reply is replaced with "No change was saved".

## Workout titles

Titles are per user: `labels {en, el}` plus `labelSource` (`auto` | `user` | `template`).
- **`auto` titles** are derived from each user's own muscle groups.
- **`template` titles** appear only after that user applies body-recomposition-v1.
- **`user` titles** come from the editor or the `renameWorkoutLabels` native tool, which changes titles only and never IDs or exercises.

The four names introduced globally in `e253fe1` (Chest & Triceps, Legs — Strength, Back & Shoulders, Legs — Volume) are now treated as derived titles. The owner can set them on their own account with `renameWorkoutLabels`.

## Verification

| Suite | Result |
|---|---|
| `npm run test:unit` (template validation, regression incl. real Worker code, program engine) | 59/59 pass |
| `tests/e2e/acceptance.cjs` (emulators, Playwright) | 11/11 pass |
| `tests/e2e/ai-coach-acceptance.cjs` (emulators + real Worker module + scripted Anthropic stub) | 15/15 pass |

The AI E2E covers the following, and every check compares Firestore with the rendered UI:
- legacy migration to v4 with history, PRs and logs preserved;
- template apply through the native tool (6/8/9/7 = 30 entries, optional 4th workout), including a no-op re-apply;
- rename through the tool, with the AI context carrying the titles;
- a multi-step exercise replace;
- a nutrition change shown without re-login;
- a blocked text-only success claim, a truncated tool call, invalid input, and an injected commit failure with rollback;
- detection of a UI/store mismatch;
- exercise images: local, not shared between exercises, with alt text;
- refresh, Greek titles, logout/login, and user isolation.

Screenshots and JSON reports go to `work/`, which is gitignored.

Run everything with Java 21+ on PATH: `npm run verify:upgrade`.

## Not run / blockers

- **Live Anthropic:** no request was made (cost). The tool loop is exercised against a scripted stub with the real Worker code.
- **Missing images:** `ex_cable_fly`, `ex_hanging_knee_raise` and `ex_moderate_cardio` have no dedicated image. They show the SVG icon instead of a substitute.
- **iOS / Android:** the web bundle is local (`webDir: www`), so a new native build is required for store users. iOS is 1.1.2 (12). The Android SDK is not installed. No store submission was made.
