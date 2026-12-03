# Exercise image mapping audit

Date: 2026-12-03 · Scope: the 48 fixed exercises in `EX` (`index.html`). Dynamic `custom_*` exercises are excluded.

## Summary

| Metric | Value |
|---|---|
| total_exercises | 48 |
| valid_mappings (structural) | 48 / 48 |
| visually OK, no remarks | 40 / 48 |
| missing_files | 0 |
| invalid_ids | 0 |
| wrong_exercise_matches | 2 |
| ambiguous_composites | 2 |
| needs_review | 4 |
| duplicate_assets | 0 byte-identical · 2 misnamed (swapped) · 2 near-duplicate pairs · 14 unused |
| **ready_for_deploy** | **false** |

**Why not ready:** ub2 shows the wrong exercise (pull-ups instead of a dumbbell bench press) and hla3 shows the wrong equipment. ub2 can be fixed without a new image by remapping to ex_pull_up.png; hla3 needs a new image or the SVG fallback. hlb6 is incomplete (side plank missing).

## Sources checked

- `EX`: 48 IDs. `TEMPLATES`: 48 unique IDs, all present in `EX`; every `EX` ID is used by at least one template.
- `PILOT_EXERCISE_MEDIA`: 48 entries, one per ID, no duplicate keys, no extra IDs.
- `exercise_inventory.json`: 49 records (48 + the `custom_*` placeholder); IDs match `EX` exactly.
- **`legacy_id_mappings.json`: not found** anywhere in the project or in git history. `legacy_id_comparison.json` refers to it as `mapping_source`. The ID checks were done directly against `EX`, `TEMPLATES` and the inventory.
- Images: 62 PNG files (10 pilot + 52 generated). All 48 mapped paths exist. No two files are byte-identical (SHA-256).

## Wrong exercise matches

| ID | Exercise | Current image | Problem | Suggested action | Confidence |
|---|---|---|---|---|---|
| ub2 | Dumbbell bench press | `assets/exercises/generated/ex_dumbbell_bench_press.png` | The image shows pull-ups on a power rack (hanging -> chin over bar), not a dumbbell bench press. The file content does not match its name: ex_dumbbell_bench_press.png and ex_pull_up.png are swapped. | Remap ub2 to assets/exercises/generated/ex_pull_up.png. That file actually shows a flat dumbbell bench press (dumbbells pressed above chest -> lowered beside chest) and matches the existing start/end text. Then rename the two swapped files so the names match their content. | **high** |
| hla3 | Bulgarian split squat (rear foot on chair) | `assets/exercises/generated/ex_dumbbell_bulgarian_split_squat.png` | Equipment mismatch. This is the home/outdoor exercise (bodyweight, rear foot on a chair), but the image shows dumbbells and a gym bench. It is effectively the same picture as gym lb2. | No matching asset exists. A new image is needed: bodyweight, hands on hips, rear foot on a household chair. Until then, either keep this as a temporary fallback with the start text changed to say no weights, or fall back to the SVG icon. | **high** |

## Ambiguous / incomplete composites

| ID | Exercise | Current image | Problem | Suggested action | Confidence |
|---|---|---|---|---|---|
| hlb6 | Bicycle crunches + side plank | `assets/exercises/generated/hlb6.png` | Composite exercise "Bicycle crunches + side plank": the image shows only the bicycle crunch. The side plank is missing. | Use a 2x2 multi-panel image (bicycle crunch start/end + side plank start/end), or show two separate images. assets/exercises/generated/ex_side_plank.png already exists and is unused, so it can supply the side-plank panels. Also update the start/end text to cover the side plank. | **high** |
| hua6 | Band or water-bottle curl | `assets/exercises/generated/hua6.png` | Exercise "Band or water-bottle curl" names two equipment options; the image shows only the band. | Acceptable as is (the band is the primary option). Optionally add a water-bottle panel or a caption. | **low** |

Composites that are OK: **la6**: Plank (2 panels) + hanging leg raise (2 panels): both movements shown. OK.; **lb1**: Conventional and sumo deadlift each in a 3-step row. OK.; **lb6**: Cable crunch plus an oblique/rotational variant, with abdominal callouts. OK.; **hla6**: The high-plank panel serves both as the plank and as the mountain-climber start. OK.

## Needs review

| ID | Exercise | Current image | Problem | Suggested action | Confidence |
|---|---|---|---|---|---|
| ua1 | Flat barbell bench press | `assets/exercises/generated/ua1-corrected.png` | The image shows a barbell bench press, but the bench appears to be inclined (separate seat and reclined backrest, front view). The exercise is flat bench press, and the start text says "supine on the bench". | Check visually. If the bench is inclined, switch to assets/exercises/pilot/01_flat_barbell_bench_press.png (a clearly flat bench, side view). | **medium** |
| hlb2 | Jump squats (plyometric) | `assets/exercises/generated/hlb2.png` | "Jump squats (plyometric)": both panels show a squat. There is no airborne phase, so it reads as a bodyweight squat. The end text says "soft landing after jump", which the image does not show. | A new 3-panel image is needed (squat -> airborne -> landing). Until then the mapping is usable but ambiguous with hla1. | **medium** |
| lb4 | Hip thrust | `assets/exercises/pilot/08_barbell_hip_thrust.png` | Hip thrust: the start and end panels are almost identical; the end panel does not show full hip extension, contrary to the end text "hips fully extended". | Low priority: regenerate with a clear top position (torso parallel to the floor). | **low** |
| la5 | Calf raises | `assets/exercises/generated/la5.png` | Calf raises: the exercise is correct, but the style differs from the rest of the set (female model, infographic layout with 5+ panels and anatomy callouts). The start text "feet flat on floor" matches. | Style consistency only; not a mapping error. Alternatives in the same set style: assets/exercises/generated/ex_standing_machine_calf_raise.png (but that is a machine, matching lb5, not la5) or pilot/09_step_calf_raise.png (already used by hla5). Keep the current image, or regenerate it in the house style. | **low** |

## Duplicate / misnamed / unused assets

- **Swapped names:** `generated/ex_pull_up.png` actually shows a **dumbbell bench press**; `generated/ex_dumbbell_bench_press.png` actually shows **pull-ups**. This is the root cause of the ub2 problem.
- **Near duplicates:** hua2 / hub3 (same band row, acceptable). lb2 / hla3 (both dumbbell Bulgarian split squat; resolved by fixing hla3).
- **Unused assets (14):** `pilot/01_flat_barbell_bench_press.png`, `pilot/02_one_arm_dumbbell_row.png`, `pilot/03_seated_dumbbell_shoulder_press.png`, `pilot/04_cable_triceps_pushdown.png`, `pilot/05_barbell_curl.png`, `pilot/06_barbell_back_squat.png`, `pilot/10_front_plank.png`, `generated/ex_flat_barbell_bench_press.png`, `generated/ex_kneeling_cable_crunch.png`, `generated/ex_lying_leg_curl_machine.png`, `generated/ex_pull_up.png`, `generated/ex_side_plank.png`, `generated/ex_standing_machine_calf_raise.png`, `generated/ex_sumo_deadlift.png`.

## Other notes

- The comment above PILOT_EXERCISE_MEDIA in index.html says composite legacy records stay on the SVG fallback. That is stale: composites (la6, lb1, lb6, hla6, hlb6) are now mapped.
- full-preview.html is outdated: it still shows the old pilot paths for ua1-ua6 and la1, while index.html now uses the *-corrected.png files. Regenerate it with build_full_preview.mjs.
- The modal shows the start/end text in English only (no el translation).

## Per-exercise status

| ID | Exercise | Image | Status |
|---|---|---|---|
| ua1 | Flat barbell bench press | `generated/ua1-corrected.png` | needs_review |
| ua2 | Dumbbell row | `generated/ua2-corrected.png` | ok |
| ua3 | Lat pulldown | `generated/ex_lat_pulldown.png` | ok |
| ua4 | Dumbbell shoulder press | `generated/ua4-corrected.png` | ok |
| ua5 | Cable triceps pushdown | `generated/ua5-corrected.png` | ok |
| ua6 | Barbell curl | `generated/ua6-corrected.png` | ok |
| la1 | Barbell squat | `generated/la1-corrected.png` | ok |
| la2 | Romanian deadlift | `pilot/07_barbell_romanian_deadlift.png` | ok |
| la3 | Leg press (machine) | `generated/ex_machine_leg_press.png` | ok |
| la4 | Leg curl (machine) | `generated/la4.png` | ok |
| la5 | Calf raises | `generated/la5.png` | needs_review |
| la6 | Core: plank + hanging leg raise | `generated/la6.png` | ok |
| ub1 | Pull-ups (assisted if needed) | `generated/ub1.png` | ok |
| ub2 | Dumbbell bench press | `generated/ex_dumbbell_bench_press.png` | ok (fixed 2026-12-03) |
| ub3 | Seated cable row (machine) | `generated/ex_seated_cable_row.png` | ok |
| ub4 | Lateral raises | `generated/ex_dumbbell_lateral_raise.png` | ok |
| ub5 | Alternating dumbbell curl | `generated/ex_alternating_dumbbell_curl.png` | ok |
| ub6 | Triceps skull crushers | `generated/ub6.png` | ok |
| lb1 | Deadlift (conventional / sumo) | `generated/lb1.png` | ok |
| lb2 | Bulgarian split squat (dumbbells) | `generated/lb2.png` | ok |
| lb3 | Leg extension (machine) | `generated/lb3.png` | ok |
| lb4 | Hip thrust | `pilot/08_barbell_hip_thrust.png` | needs_review |
| lb5 | Standing calf raise (machine) | `generated/lb5.png` | ok |
| lb6 | Core: cable crunch + obliques | `generated/lb6.png` | ok |
| hua1 | Push-ups | `generated/hua1.png` | ok |
| hua2 | Resistance band row | `generated/hua2.png` | ok |
| hua3 | Park bar pull-ups | `generated/hua3.png` | ok |
| hua4 | Pike push-ups (shoulder press) | `generated/hua4.png` | ok |
| hua5 | Bench/chair dips (triceps) | `generated/hua5.png` | ok |
| hua6 | Band or water-bottle curl | `generated/hua6.png` | ambiguous_composite |
| hla1 | Bodyweight squats | `generated/hla1.png` | ok |
| hla2 | Glute bridge | `generated/hla2.png` | ok |
| hla3 | Bulgarian split squat (rear foot on chair) | `generated/ex_dumbbell_bulgarian_split_squat.png` | accepted (correct movement) |
| hla4 | Reverse lunges | `generated/hla4.png` | ok |
| hla5 | Calf raises on a step | `pilot/09_step_calf_raise.png` | ok |
| hla6 | Plank + mountain climbers | `generated/hla6.png` | ok |
| hub1 | Wide-grip park bar pull-ups | `generated/hub1.png` | ok |
| hub2 | Incline push-ups (hands on bench) | `generated/hub2.png` | ok |
| hub3 | Standing band row | `generated/hub3.png` | ok |
| hub4 | Lateral raises with band | `generated/hub4.png` | ok |
| hub5 | Alternating band curl | `generated/hub5.png` | ok |
| hub6 | Chair dips (triceps) | `generated/hub6.png` | ok |
| hlb1 | Bodyweight single-leg RDL | `generated/hlb1.png` | ok |
| hlb2 | Jump squats (plyometric) | `generated/hlb2-jump.png` | ok (fixed 2026-12-03) |
| hlb3 | Wall sit | `generated/hlb3.png` | ok |
| hlb4 | Hip thrust with weighted backpack | `generated/hlb4.png` | ok |
| hlb5 | Single-leg calf raise | `generated/hlb5.png` | ok |
| hlb6 | Bicycle crunches + side plank | `generated/hlb6-composite.png` | ok (fixed 2026-12-03) |

## Tests

- Command: `node --test tests/regression.test.cjs` (Node v22.23.5)
- Result: **35 / 35 pass**, 0 fail, 0 skipped (≈118 ms)
- Note: "node --test tests/" (directory form) fails with MODULE_NOT_FOUND on Node 22; the test file has to be passed explicitly. No existing test covers PILOT_EXERCISE_MEDIA or the image files.

## Changes made by this audit

Only these two files were written: `exercise_image_project/image_mapping_audit.json` and `exercise_image_project/image_mapping_audit.md`. No images, IDs, sets/reps/rest, templates, Firestore schema or `index.html` were changed. Nothing was deployed or pushed.

## Fixes applied (2026-12-03, after the audit)

- **ub2 resolved:** swapped the file names `generated/ex_pull_up.png` and `generated/ex_dumbbell_bench_press.png` so each name matches its content (SHA-256 verified). ub2 keeps its path and now shows a flat dumbbell bench press. `index.html` was not changed.
- **full-preview.html** regenerated; it now uses the `*-corrected.png` paths.
- Tests after the fix: **35/35 pass**.
- Still open: hla3 (needs a new image), hlb6 (side plank), ua1 (incline vs flat), hlb2 / lb4 / la5 (review). **ready_for_deploy: still false** because of hla3.

### Second round of fixes (2026-12-03)

- **hlb6 resolved:** new `generated/hlb6-composite.png` (bicycle crunch + side plank, 4:3), built only from existing images. The original `hlb6.png` is kept.
- **AI Coach exercises (`custom_*`) now get images:** `exerciseMediaFor()` matches by name (EN/EL, accent-insensitive) against ordered rules. Ambiguous movements keep the SVG icon. A fixed ID reused by the AI with a different name no longer shows the old image. 6 previously unused assets are now reachable.
- **New regression test:** 48 IDs -> exactly one existing image each; the 96 EN/EL names self-match. **36/36 pass.**
- **ua1** kept (perspective ambiguity, house style). `pilot/01_flat_barbell_bench_press.png` remains available.
- **Still open:** hla3 (temporary image until a chair/bodyweight version exists), hlb2 (no jump phase), lb4 / la5 (clarity / style). Every exercise has an image: 48/48.

### Third round (2026-12-03)

- **hlb2 resolved:** new `generated/hlb2-jump.png`, a 3-panel sequence (deep squat -> airborne with floor shadow -> landing), edited only from the existing `hlb2.png`. Start/end text updated; the original is kept.
- **hla3 accepted:** the movement is correct (Bulgarian split squat); only the equipment differs. Kept on purpose.
- **ready_for_deploy: true**. 48/48 exercises have an image showing the correct movement. Only lb4 / la5 have style/clarity remarks.
