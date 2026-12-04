# AI Coach & Workout Upgrade Status

Updated: 2026-12-04

| Requirement | Status | Evidence / files | Remaining |
|---|---|---|---|
| Native Anthropic tools | Partial | `anthropic-proxy.js`, Worker `58e23093-9bfa-411b-a486-d371fa92afbd` | Full schema validation for all tools |
| Authenticated execution/read-back | Partial | `executeCoachTool()` | Dedicated integration fixture |
| Dynamic exercise count | Complete | `lib/app-core.js`, commit `83c43d4` | — |
| workoutSequence data model | Partial | `lib/app-core.js`, `index.html` migration | Full UI and cycle persistence |
| Workout sequence UI | Not started | Legacy day picker remains | Implement numbered editor |
| Nutrition manual mode | Partial | `index.html`, commit `d998919` | Wire all nutrition actions |
| Personal template | Prepared | `program_templates/body-recomposition-v1.json` | Preview/apply UI and validation |
| History preservation | Existing | workout history storage | Sequence acceptance tests |
| Emulator authenticated E2E | Not started | — | Configure Firebase emulators |
| Mobile builds | Pending | Existing iOS/Android projects | New build after UI completion |
| Production frontend | Live through GitHub Pages | `main` | Verify final release commit |

Rollback: revert the feature commit(s) and redeploy Worker; existing legacy profile fields remain intact.
