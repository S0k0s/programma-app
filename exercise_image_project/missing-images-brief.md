# Missing exercise images: generation brief

**Status (2026-12-07):** resolved by substitution. The three exercises are retired in `lib/exercise-library.json` and replaced everywhere:
- Cable Fly → Machine Chest Press
- Hanging Knee Raise → Hanging Leg Raise (new image `ex_hanging_leg_raise.png`)
- Moderate Cardio → Mountain Climbers (new image `ex_mountain_climber.png`)

The new images are crops of existing renders. No user sees an exercise without an image. The brief below is kept in case dedicated renders of the original three are made later; un-retire an exercise only after its image exists.

## Original brief

Three library exercises had no dedicated image.

| Library ID | File to create | Primary (red) | Secondary (orange) |
|---|---|---|---|
| `ex_cable_fly` | `assets/exercises/generated/ex_cable_fly.png` | chest (pectoralis major) | front deltoids |
| `ex_hanging_knee_raise` | `assets/exercises/generated/ex_hanging_knee_raise.png` | rectus abdominis, lower abs | hip flexors, obliques |
| `ex_moderate_cardio` | `assets/exercises/generated/ex_moderate_cardio.png` | quadriceps, glutes (stationary bike) | calves, hamstrings |

## Format (match the existing set exactly)

- 724 × 543 px PNG with a pure white background.
- Two figures side by side: start position on the left, end position on the right.
- Grayscale 3D-rendered male anatomy model in a black tank top and black shorts, with gray training shoes.
- Primary working muscles tinted red and secondary muscles orange. Nothing else is colored.
- Equipment is rendered in neutral gray.
- No text, labels, arrows, logos, watermark or background scene.
- Reference images for style: `ex_reverse_pec_deck.png`, `ex_triceps_kickback.png`, `ex_reverse_crunch.png`.

## Prompts

1. **Cable Fly:** "Two side-by-side 3D renders on pure white background of the same grayscale anatomical male model in black tank top and shorts performing a standing cable crossover fly between two cable towers. Left: arms open wide at shoulder height, slight elbow bend, handles in hands. Right: hands meeting in front of the lower chest. Pectoralis major highlighted red, front deltoids orange, everything else grayscale. Clean studio lighting, no text, no watermark."
2. **Hanging Knee Raise:** "Two side-by-side 3D renders on pure white background of the same grayscale anatomical male model in black tank top and shorts hanging from a pull-up bar with straight arms. Left: dead hang, legs straight down. Right: knees raised to hip height, thighs parallel to the floor. Rectus abdominis highlighted red, hip flexors and obliques orange, everything else grayscale. No text, no watermark."
3. **Moderate Cardio:** "Two side-by-side 3D renders on pure white background of the same grayscale anatomical male model in black tank top and shorts on an upright stationary exercise bike. Left: right pedal at the top of the stroke. Right: right pedal at the bottom, leg nearly extended. Quadriceps and glutes highlighted red, calves and hamstrings orange, everything else grayscale. No text, no watermark."

## Integration (after the PNGs are added)

In `lib/exercise-media.js`:

1. Add three `EXTRA_EXERCISE_MEDIA` entries:
   - `cable_fly`
   - `hanging_knee_raise`
   - `moderate_cardio`

   Each entry needs `src`, plus `start`/`end` text.
2. Change the three `null` entries in `CANONICAL_EXERCISE_MEDIA` to `'x:cable_fly'`, `'x:hanging_knee_raise'` and `'x:moderate_cardio'`.
3. Change the three matching `EXERCISE_MEDIA_NAME_RULES` from `null` to the same targets.

In `tests/regression.test.cjs`:

4. Remove the three IDs from `explicitNone`.
5. Move the names out of the "must keep the SVG fallback" list.
6. Run `npm run verify:upgrade`. The tests confirm that each file exists and that no two exercises share an image.
