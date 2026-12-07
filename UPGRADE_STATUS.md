# AI Coach & Workout Upgrade Status

Updated: 2026-12-07 (second pass)
Worker: `2026-12-07.3` (deployed with `--keep-vars`), workout schema v4, model `claude-haiku-4-5-20251001` (unchanged).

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
| `npm run test:unit` (template validation, regression incl. real Worker code, program engine, split titles) | 63/63 pass |
| `tests/e2e/acceptance.cjs` (emulators, Playwright) | 11/11 pass |
| `tests/e2e/ai-coach-acceptance.cjs` (emulators + real Worker module + scripted Anthropic stub, every native tool, image guarantee) | 18/18 pass |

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
- **Images:** no user sees an exercise without an image.
  - Cable Fly, Hanging Knee Raise and Moderate Cardio are retired and replaced by Machine Chest Press, Hanging Leg Raise and Mountain Climbers. The two new images are dedicated crops of existing renders.
  - Stored programs are migrated: retired or image-less exercises are swapped for a same-muscle exercise with an image (home exercises for home users), keeping the dose.
  - New exercises without an image are rejected by the Worker and are not offered in the editor.
- **iOS:** archive `~/Library/Developer/Xcode/Archives/2026-12-07/AICoach-1.1.2-12.xcarchive` was built. It contains web commit `7d6c81a` and all assets. App Store Connect rejected the upload because build 12 is already uploaded. A new upload needs build 13 or higher.
- **Android:**
  - The TWA loads the live site, so web changes already reach Android users without a new build.
  - The SDK exists at `/opt/homebrew/share/android-commandlinetools`.
  - No release was built or uploaded. A second upload keystore and an upload certificate were created on 2026-12-03 next to the original `android.keystore`, which suggests an upload-key reset is pending in Play Console. The owner must confirm which key Play accepts.
- **No store submission** for review was made.
