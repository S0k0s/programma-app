# Exercise image project — existing app analysis

## Architecture

- Single-page web app in `index.html`, deployed as GitHub Pages and wrapped by Android Trusted Web Activity; iOS uses Capacitor/WKWebView.
- Firebase Auth and Firestore use the compat web SDK. Local/offline storage is used for logs and a sync outbox; the Cloudflare Worker (`anthropic-proxy.js`) handles AI requests and server-side limits.
- The exercise catalog is an inline JavaScript object (`EX`) and the program templates (`TEMPLATES`) reference its IDs. It is not currently a separate database collection.

## Exercise data

- 48 fixed catalog records: 24 gym records (`ua*`, `ub*`, `la*`, `lb*`) and 24 home/outdoor records (`hua*`, `hub*`, `hla*`, `hlb*`).
- Each fixed record has a stable ID, bilingual name, sets, reps, rest, and category. Program selection chooses gym/home plus Full Body, Upper/Lower, or Push/Pull/Legs templates.
- The AI Coach can emit `exercise-update` blocks containing `custom_*` IDs or arbitrary exercise objects. These are dynamic and are not present in the fixed catalog; the inventory contains a `custom_*` placeholder record.

## Muscle groups and duplicates

- Categories are `chest`, `back`, `shoulders`, `arms`, `legs`, and `core`; the inventory adds primary and secondary muscle fields for image planning.
- `duplicate_group` marks movement-equivalent variants (for example horizontal press, row, vertical pull, squat pattern, calf raise, curl, and core combo). They are not necessarily data errors: most differ by equipment or setting.

## Existing visual assets and sources

- The app has inline hand-drawn SVG exercise icons in `index.html` plus a generic `FALLBACK_ICON` for AI-created exercises.
- No exercise photographs or GIF URLs are referenced by the fixed catalog. The only external visual assets found are app UI fonts/icons and store artwork; no third-party exercise image source is used.
- New anatomical images should therefore be created as original assets and mapped to the proposed filenames in the inventory. Anatomy and movement descriptions are provisional and require trainer/anatomist review before publication.

## Current UI

- `renderExercises()` renders a card with the inline icon, bilingual exercise name, category, sets/reps/rest, a completion checkbox, weight input, and progress state.
- AI-generated exercises fall back to the generic SVG icon. There is no current anatomical image/GIF slot in the production exercise card.
