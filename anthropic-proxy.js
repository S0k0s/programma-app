// Cloudflare Worker — proxies AI Coach requests to the Anthropic API, handles
// Stripe subscription checkout/billing/webhooks for the AI Coach Pro tier,
// sends contact-form/bug-report messages via Resend, and handles one
// privileged admin action: permanently deleting another user's Firebase Auth
// account. The Anthropic API key, the Stripe secret key, the Resend API key,
// the destination inbox for contact messages, and the Firebase service
// account key all live only here, as Worker secrets — none of them is ever
// sent to, or visible in, the browser (the destination inbox in particular
// is why this goes through the Worker at all, rather than a client-side
// mailto: link or a form pointed straight at an email API).
//
// Deploy: paste this file's content into the Worker in the Cloudflare
// dashboard (Workers & Pages > your worker > Edit code), then:
//   Settings > Variables and Secrets > add secrets named ANTHROPIC_API_KEY,
//   FIREBASE_SERVICE_ACCOUNT_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET,
//   STRIPE_PRICE_ID, STRIPE_CREDIT_PRICE_ID, RESEND_API_KEY,
//   CONTACT_DESTINATION_EMAIL, and — for iOS in-app purchases via RevenueCat —
//   REVENUECAT_SECRET_KEY and REVENUECAT_WEBHOOK_AUTH (see README.md and
//   IOS-PAYMENTS.md for how to get each one).

import AppCore from './lib/app-core.js';
import ExerciseMedia from './lib/exercise-media.js';
import EXERCISE_LIBRARY from './lib/exercise-library.json' with { type: 'json' };
import BODY_TEMPLATE from './program_templates/body-recomposition-v1.json' with { type: 'json' };
const FIREBASE_PROJECT_ID = 'gym-app-f99d6';
// public identifier, same as firebase-config.js — split in two so the dashboard editor can't mask/alter it
const FIREBASE_API_KEY = 'AIzaSyDMXY7bYlH7' + 'Nm2SCi0CFJj-7qAWPW4hTzI';
// External endpoints. Production always uses Google/Anthropic. The local
// acceptance harness (tests/e2e) sets AICOACH_EMULATOR=1 with a demo-* project
// to run this exact Worker against the Firebase emulators and a scripted
// Anthropic stub; a non-demo project id is refused so production cannot be
// pointed elsewhere by configuration.
let ENDPOINTS = { firestore: 'https://firestore.googleapis.com', identity: 'https://identitytoolkit.googleapis.com', anthropic: 'https://api.anthropic.com', projectId: FIREBASE_PROJECT_ID, emulator: false, testOrigin: null };
function configureEndpoints(env) {
  if (env && env.AICOACH_EMULATOR === '1' && /^demo-[a-z0-9-]+$/.test(env.AICOACH_EMULATOR_PROJECT || '')) {
    ENDPOINTS = { firestore: env.AICOACH_FIRESTORE_URL, identity: env.AICOACH_AUTH_URL + '/identitytoolkit.googleapis.com', anthropic: env.AICOACH_ANTHROPIC_URL, projectId: env.AICOACH_EMULATOR_PROJECT, emulator: true, testOrigin: env.AICOACH_TEST_ORIGIN || null };
  }
}
function firestoreBase() { return `${ENDPOINTS.firestore}/v1/projects/${ENDPOINTS.projectId}`; }
function firestoreRootName() { return `projects/${ENDPOINTS.projectId}/databases/(default)/documents`; }
const ADMIN_EMAIL = 'sokratispoun@gmail.com';
const APP_URL = 'https://s0k0s.github.io/programma-app/';

// AI Coach model/limits are decided server-side only — the request body is
// client-controlled, so trusting a client-supplied model or max_tokens would
// let anyone inflate the API bill far beyond what their message quota implies.
const AI_MODEL = 'claude-haiku-4-5-20251001';
// Full weekly revisions need more than the old 1000-token ceiling; Anthropic
// otherwise returns stop_reason=max_tokens and truncates the update block.
const AI_MAX_TOKENS_CAP = 4096;
// Free tier gets zero ongoing daily messages — the only free AI use is the
// bounded onboarding allowance below. Every regular AI Coach message needs
// an active Pro subscription or a purchased credit; see checkAndConsumeQuota.
const FREE_DAILY_LIMIT = 0; // legacy name; ongoing free text uses the monthly allowance below
const FREE_MONTHLY_MESSAGE_ALLOWANCE = 8;
// Pro is capped per calendar month (UTC) rather than per day so a heavy user
// can't run the API bill far past the subscription price; photo scans are
// metered separately because each one costs more than a text message.
const PRO_MONTHLY_LIMIT = 200;
const PRO_MONTHLY_PHOTO_LIMIT = 40;
// One-time top-up so someone who doesn't want a subscription can still pay
// per use: once the (zero) free allowance is exhausted, a purchased credit
// is spent instead of blocking. Pro users never need these.
const CREDIT_PACK_SIZE = 50;
// The initial onboarding conversation (building the program) stays free,
// bounded to this many lifetime messages so a client can't just keep
// claiming phase:'onboarding' to get unlimited free chat — a real onboarding
// (plus an occasional redo) comfortably fits in this budget; past it,
// onboarding messages fall through to the same paid gate as regular chat.
const ONBOARDING_FREE_MESSAGE_LIMIT = 25;
const MAX_MESSAGE_CHARS = 12000;
const MAX_SYSTEM_CHARS = 30000;
const MAX_MESSAGES = 30;
const WORKER_VERSION = '2026-12-07.3';
const COACH_CAPABILITIES = {
  version: WORKER_VERSION,
  workerVersion: WORKER_VERSION,
  workoutSchemaVersion: AppCore.WORKOUT_SCHEMA_VERSION,
  model: AI_MODEL,
  actions: {},
  execution: 'native Anthropic tools; shared lib/app-core.js validation; Firestore transaction; read-back verification',
};
const EXERCISE_INPUT = {
  type: 'object',
  description: 'Exercise. Give exerciseId (ex_* canonical ID from the library). Exercises without an image in the app are rejected.',
  properties: {
    exerciseId: { type: 'string' }, name: { type: 'string' },
    sets: { type: 'integer', minimum: 1, maximum: 10 }, reps: { type: 'string', maxLength: 20 },
    rest: { type: 'integer', minimum: 0, maximum: 300 }, targetWeight: { type: 'number' }, rir: { type: 'number' },
    durationSec: { type: 'integer' }, cat: { type: 'string', enum: ['chest', 'back', 'shoulders', 'arms', 'legs', 'core', 'cardio'] },
  },
  additionalProperties: false,
};
const LABELS_INPUT = { type: 'object', description: 'Display title in both languages.', properties: { en: { type: 'string', maxLength: 60 }, el: { type: 'string', maxLength: 60 } }, additionalProperties: false };
const WID = { type: 'string', description: 'workoutId from getActiveWorkoutProgram' };
const obj = (props, required) => ({ type: 'object', properties: props, required: required || [], additionalProperties: false });
const COACH_TOOLS = [
  { name: 'getActiveWorkoutProgram', description: "Read the user's saved workout program (workoutIds, titles, exercises). Call before changing workouts.", input_schema: obj({}) },
  { name: 'getNextWorkout', description: 'Read the next suggested workout.', input_schema: obj({}) },
  { name: 'applyProgramTemplate', description: 'Apply a built-in validated template by ID. Never send its exercises.', input_schema: obj({ templateId: { type: 'string', enum: ['body-recomposition-v1'] }, applyTraining: { type: 'boolean' }, applyNutrition: { type: 'boolean' } }, ['templateId']) },
  { name: 'replaceWorkoutProgram', description: 'Replace the whole workout sequence. Only for an explicit full-program rewrite; keep existing workoutIds for workouts that stay.', input_schema: obj({ workouts: { type: 'array', maxItems: 20, items: obj({ workoutId: { type: 'string' }, labels: LABELS_INPUT, isOptional: { type: 'boolean' }, exercises: { type: 'array', minItems: 1, maxItems: 20, items: EXERCISE_INPUT } }, ['exercises']) } }, ['workouts']) },
  { name: 'createWorkout', description: 'Add a new workout to the sequence.', input_schema: obj({ labels: LABELS_INPUT, isOptional: { type: 'boolean' }, position: { type: 'integer', minimum: 1 }, exercises: { type: 'array', minItems: 1, maxItems: 20, items: EXERCISE_INPUT } }, ['exercises']) },
  { name: 'updateWorkout', description: "Replace one workout's exercise list and/or optional flag.", input_schema: obj({ workoutId: WID, isOptional: { type: 'boolean' }, exercises: { type: 'array', minItems: 1, maxItems: 20, items: EXERCISE_INPUT } }, ['workoutId']) },
  { name: 'deleteWorkout', description: 'Remove one workout. History is kept.', input_schema: obj({ workoutId: WID }, ['workoutId']) },
  { name: 'reorderWorkouts', description: 'Set the workout order; list every workoutId exactly once.', input_schema: obj({ workoutIds: { type: 'array', items: { type: 'string' } } }, ['workoutIds']) },
  { name: 'setWorkoutOptional', description: 'Mark a workout optional or required.', input_schema: obj({ workoutId: WID, isOptional: { type: 'boolean' } }, ['workoutId', 'isOptional']) },
  { name: 'addExercise', description: 'Add one exercise to a workout.', input_schema: obj({ workoutId: WID, exercise: EXERCISE_INPUT, position: { type: 'integer', minimum: 1 } }, ['workoutId', 'exercise']) },
  { name: 'removeExercise', description: 'Remove one exercise from a workout.', input_schema: obj({ workoutId: WID, exerciseId: { type: 'string' } }, ['workoutId', 'exerciseId']) },
  { name: 'replaceExercise', description: 'Swap one exercise for another in the same position; keeps sets/reps/rest unless given.', input_schema: obj({ workoutId: WID, exerciseId: { type: 'string', description: 'exercise to replace' }, exercise: EXERCISE_INPUT }, ['workoutId', 'exerciseId', 'exercise']) },
  { name: 'updateExerciseParameters', description: 'Change sets, reps, rest, target weight, RIR or duration of one exercise.', input_schema: obj({ workoutId: WID, exerciseId: { type: 'string' }, sets: { type: 'integer', minimum: 1, maximum: 10 }, reps: { type: 'string', maxLength: 20 }, rest: { type: 'integer', minimum: 0, maximum: 300 }, targetWeight: { type: 'number' }, rir: { type: 'number' }, durationSec: { type: 'integer' } }, ['workoutId', 'exerciseId']) },
  { name: 'renameWorkoutLabels', description: "Change only the display titles of the user's workouts (IDs and exercises stay). Give both en and el. reset:true returns to the automatic title.", input_schema: obj({ renames: { type: 'array', minItems: 1, maxItems: 20, items: obj({ workoutId: WID, en: { type: 'string', maxLength: 60 }, el: { type: 'string', maxLength: 60 }, reset: { type: 'boolean' } }, ['workoutId']) } }, ['renames']) },
  { name: 'getNutritionTargets', description: 'Read daily nutrition targets and mode.', input_schema: obj({}) },
  { name: 'updateNutritionTargets', description: 'Set manual daily targets; send only the values that change.', input_schema: obj({ kcal: { type: 'number' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' } }) },
  { name: 'setNutritionMode', description: 'Switch nutrition targets between manual and automatic.', input_schema: obj({ mode: { type: 'string', enum: ['manual', 'auto'] } }, ['mode']) },
  { name: 'getDietaryPreferences', description: 'Read dietary notes and food budget.', input_schema: obj({}) },
  { name: 'updateDietaryPreferences', description: 'Save dietary notes and/or weekly food budget.', input_schema: obj({ dietaryNotes: { type: 'string', maxLength: 500 }, foodBudget: { type: 'number' } }) },
  { name: 'getMealPlan', description: 'Read the custom meal options.', input_schema: obj({}) },
  { name: 'replaceMealPlan', description: 'Replace meal options for meal keys (breakfast, snack1, lunch, snack2, dinner, presleep); 3-10 options each with quantities.', input_schema: obj({ meals: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string', maxLength: 200 } } } }, ['meals']) },
  { name: 'getWorkoutHistory', description: 'Read recent completed workouts.', input_schema: obj({}) },
  { name: 'getProgress', description: 'Read completion progress.', input_schema: obj({}) },
  { name: 'getUserProfile', description: 'Read basic profile data.', input_schema: obj({}) },
];
for (const t of COACH_TOOLS) COACH_CAPABILITIES.actions[t.name] = true;
COACH_CAPABILITIES.actions.readBackVerification = true;
const PROGRAM_TEMPLATES = { 'body-recomposition-v1': BODY_TEMPLATE };
// Every exercise written by a native tool must have a dedicated local image;
// retired library exercises resolve to their replacement.
AppCore.configureExerciseCatalog({ library: EXERCISE_LIBRARY, hasMedia: ex => !!ExerciseMedia.exerciseMediaFor(ex, null) });
const PROGRAM_BACKUP_DOC = 'program-template-backup-v1';

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Executes one native tool for the authenticated uid only. Reads return data;
// writes run AppCore.applyCoachAction on the stored profile inside a Firestore
// transaction (precondition on updateTime, so a concurrent edit is never
// overwritten), save a one-step restore point in the same commit, then read
// the document back and compare it byte-for-byte with what was written.
async function executeCoachTool(name, input, accessToken, uid) {
  const ctx = { library: EXERCISE_LIBRARY, templates: PROGRAM_TEMPLATES, now: new Date().toISOString() };
  if (!COACH_TOOLS.some(t => t.name === name)) { const e = new Error('unsupported_tool'); e.code = 'unsupported_tool'; throw e; }
  if (!AppCore.isWriteAction(name)) {
    const profile = await firestoreGetUserDoc(accessToken, uid, 'profile') || {};
    const outcome = AppCore.applyCoachAction(profile, name, input, ctx);
    return { write: false, status: 'ok', verified: true, result: outcome.result };
  }
  const root = `${firestoreBase()}/databases/(default)/documents`;
  const profileName = `${firestoreRootName()}/users/${encodeURIComponent(uid)}/data/profile`;
  const backupName = `${firestoreRootName()}/users/${encodeURIComponent(uid)}/data/${PROGRAM_BACKUP_DOC}`;
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const begin = await fetch(root + ':beginTransaction', { method: 'POST', headers, body: JSON.stringify({ options: { readWrite: {} } }) });
    if (!begin.ok) throw new Error('firestore_transaction_begin_failed');
    const { transaction } = await begin.json();
    const read = await fetch(root + ':batchGet', { method: 'POST', headers, body: JSON.stringify({ documents: [profileName], transaction }) });
    if (!read.ok) throw new Error('firestore_transaction_read_failed');
    const rows = await read.json();
    const found = (rows.find(r => r.found) || {}).found;
    const raw = found && found.fields && found.fields.value && found.fields.value.stringValue;
    const rollback = () => fetch(root + ':rollback', { method: 'POST', headers, body: JSON.stringify({ transaction }) }).catch(() => {});
    if (!raw) { await rollback(); throw new Error('profile_not_found'); }
    let profile; try { profile = JSON.parse(raw); } catch (e) { await rollback(); throw new Error('profile_unreadable'); }
    let outcome;
    try { outcome = AppCore.applyCoachAction(profile, name, input, ctx); } catch (e) { await rollback(); throw e; }
    if (!outcome.write) { await rollback(); return { write: false, status: 'noop', verified: true, result: outcome.result }; }
    const serialized = JSON.stringify(outcome.profile);
    const backup = JSON.stringify({ ownerUid: uid, createdAt: ctx.now, source: 'ai-coach:' + name, profile });
    const commit = await fetch(root + ':commit', {
      method: 'POST', headers,
      body: JSON.stringify({ transaction, writes: [
        { update: { name: profileName, fields: { value: { stringValue: serialized } } }, currentDocument: { updateTime: found.updateTime } },
        { update: { name: backupName, fields: { value: { stringValue: backup } } } },
      ] }),
    });
    if (!commit.ok) {
      // Nothing was written: a failed commit is atomic. Retry once on a
      // concurrent-modification conflict; otherwise report the failure.
      const status = commit.status;
      if ((status === 409 || status === 400) && attempt === 0) continue;
      throw new Error('firestore_write_failed_no_changes_saved');
    }
    const readback = await fetch(firestoreDocUrl(uid, 'profile'), { headers: { Authorization: `Bearer ${accessToken}` } });
    const doc = readback.ok ? await readback.json() : null;
    const stored = doc && doc.fields && doc.fields.value && doc.fields.value.stringValue;
    if (stored !== serialized) throw new Error('readback_mismatch');
    return { write: true, status: 'ok', verified: true, digest: await sha256Hex(serialized), result: Object.assign({ verified: true, saved: true }, outcome.result) };
  }
  throw new Error('firestore_write_conflict_no_changes_saved');
}

const SUCCESS_CLAIM_RE = /(αποθηκε[υύ]τηκ|αποθήκευσα|ενημερ[ωώ]θηκ|ενημέρωσα|εφαρμ[οό]στηκ|εφάρμοσα|άλλαξα|αλλαξα|άλλαξε|μετονομ|προστέθηκ|πρόσθεσα|αντικατέστησα|αφαίρεσα|\bsaved\b|\bupdated\b|\bapplied\b|\bchanged\b|\brenamed\b|\breplaced\b|\badded\b|\bremoved\b)/i;
function noSavedChangeText(lang) {
  return lang === 'en'
    ? 'No change was saved. The AI Coach did not run a save action, so your program and targets are unchanged. Please ask again.'
    : 'Δεν αποθηκεύτηκε καμία αλλαγή. Ο AI Coach δεν εκτέλεσε ενέργεια αποθήκευσης, οπότε το πρόγραμμα και οι στόχοι σου έμειναν ίδιοι. Ζήτησέ το ξανά.';
}
function truncatedText(lang) {
  return lang === 'en'
    ? 'The reply was cut off before the action details were complete. Nothing was saved. Please ask again with a shorter request.'
    : 'Η απάντηση διακόπηκε πριν ολοκληρωθούν τα στοιχεία της ενέργειας. Δεν αποθηκεύτηκε τίποτα. Ζήτησέ το ξανά πιο σύντομα.';
}

function base64url(bytes) {
  let str = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) str += String.fromCharCode(arr[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlFromString(str) {
  return base64url(new TextEncoder().encode(str));
}

function pemToArrayBuffer(pem) {
  const b64 = pem.replace(/-----BEGIN PRIVATE KEY-----/, '').replace(/-----END PRIVATE KEY-----/, '').replace(/\s+/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Exchanges the Firebase service account's private key for a short-lived
// Google OAuth2 access token, via the standard JWT-bearer flow — this is
// the same mechanism the Firebase Admin SDK uses internally, just done by
// hand since Cloudflare Workers can't run that Node-only SDK. Scoped for
// both Identity Toolkit (admin user deletion) and Firestore (subscription /
// quota reads+writes), since both use the same service account.
async function getServiceAccountAccessToken(env) {
  if (ENDPOINTS.emulator) return 'owner';
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_KEY);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  };
  const unsigned = base64urlFromString(JSON.stringify(header)) + '.' + base64urlFromString(JSON.stringify(claims));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const jwt = unsigned + '.' + base64url(signature);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt,
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error('token_exchange_failed: ' + JSON.stringify(data));
  return data.access_token;
}

// Confirms an ID token really belongs to a signed-in Firebase user, using
// Google's own token-verification endpoint — this avoids needing to
// implement JWT/JWKS signature verification by hand for every request;
// Google's servers do that check and hand back the decoded claims.
async function verifyIdToken(idToken) {
  if (!idToken) return null;
  const res = await fetch(`${ENDPOINTS.identity}/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) {
    console.log('verifyIdToken failed', res.status, 'keyLen', FIREBASE_API_KEY.length, await res.text());
    return null;
  }
  const data = await res.json();
  const user = data.users && data.users[0];
  if (!user) return null;
  return { uid: user.localId, email: user.email, emailVerified: !!user.emailVerified };
}

async function isVerifiedAdminToken(idToken) {
  const user = await verifyIdToken(idToken).catch(() => null);
  return !!(user && user.email === ADMIN_EMAIL && user.emailVerified);
}

// ---------- Firestore REST helpers (users/{uid}/data/{docId} docs only) ----------

function firestoreDocUrl(uid, docId) {
  return `${firestoreBase()}/databases/(default)/documents/users/${uid}/data/${encodeURIComponent(docId)}`;
}

// Mirrors the client's own storage shim (index.html's `storage.get/set`):
// each users/{uid}/data/{docId} document has a single 'value' field holding
// a JSON string. Writing the same shape here means the client can keep
// reading e.g. the subscription doc with its existing storage.get('subscription')
// — it just can no longer write it (see firestore.rules).
async function firestoreGetUserDoc(accessToken, uid, docId) {
  const res = await fetch(firestoreDocUrl(uid, docId), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('firestore_get_failed: ' + res.status);
  const doc = await res.json();
  const raw = doc.fields && doc.fields.value && doc.fields.value.stringValue;
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

async function firestoreSetUserDoc(accessToken, uid, docId, obj) {
  const res = await fetch(firestoreDocUrl(uid, docId), {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { value: { stringValue: JSON.stringify(obj) } } }),
  });
  if (!res.ok) throw new Error('firestore_set_failed: ' + res.status);
}

// Atomic read-modify-write for per-user counters. Firestore's transaction
// prevents two simultaneous requests from both spending the same allowance.
async function firestoreRunUserTransaction(accessToken, uid, docId, mutate) {
  const root = `${firestoreBase()}/databases/(default)/documents`;
  const begin = await fetch(root + ':beginTransaction', { method:'POST', headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'}, body:JSON.stringify({options:{readWrite:{}}}) });
  if(!begin.ok) throw new Error('firestore_transaction_begin_failed');
  const { transaction } = await begin.json();
  // Firestore expects a resource name (projects/…/documents/…), not a URL.
  const name = `${firestoreRootName()}/users/${encodeURIComponent(uid)}/data/${encodeURIComponent(docId)}`;
  const read = await fetch(root + ':batchGet', { method:'POST', headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'}, body:JSON.stringify({documents:[name], transaction}) });
  if(!read.ok) throw new Error('firestore_transaction_read_failed');
  const rows = await read.json();
  const found = rows.find(r => r.found) && rows.find(r => r.found).found;
  let current = null;
  if(found && found.fields && found.fields.value && found.fields.value.stringValue){ try{ current = JSON.parse(found.fields.value.stringValue); }catch(e){} }
  const result = await mutate(current);
  if(!result || result.write === false){
    await fetch(root + ':commit', {method:'POST',headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'},body:JSON.stringify({transaction,writes:[]})});
    return result;
  }
  const fields = { value:{stringValue:JSON.stringify(result.value)} };
  const write = { update:{name,fields}, currentDocument: found ? {updateTime:found.updateTime} : {exists:false} };
  const commit = await fetch(root + ':commit', { method:'POST', headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'}, body:JSON.stringify({transaction,writes:[write]}) });
  if(!commit.ok) throw new Error('firestore_transaction_commit_failed');
  return result;
}

async function firestoreDeleteUserDoc(accessToken, uid, docId) {
  const res = await fetch(firestoreDocUrl(uid, docId), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 404) throw new Error('firestore_delete_failed: ' + res.status);
}

async function userHasAccess(accessToken, user) {
  if (user.email === ADMIN_EMAIL && user.emailVerified) return true;
  const res = await fetch(`${firestoreBase()}/databases/(default)/documents/access/${encodeURIComponent(user.uid)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error('access_check_failed');
  const doc = await res.json();
  return doc.fields?.status?.stringValue === 'approved';
}

// Service-account cleanup preserves account deletion when client rules
// prohibit deleting quotas/subscriptions. Pagination covers older accounts.
async function deleteUserData(accessToken, uid) {
  const root = `${firestoreBase()}/databases/(default)/documents`;
  const collection = `${root}/users/${encodeURIComponent(uid)}/data`;
  const names = [];
  let pageToken = '';
  do {
    const res = await fetch(collection + '?pageSize=300' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error('data_list_failed');
    const page = await res.json();
    names.push(...(page.documents || []).map(doc => doc.name));
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  for (let i = 0; i < names.length; i += 300) {
    const res = await fetch(root + ':commit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: names.slice(i, i + 300).map(name => ({ delete: name })) }),
    });
    if (!res.ok) throw new Error('data_delete_failed');
  }
  const res = await fetch(`${root}/users/${encodeURIComponent(uid)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 404) throw new Error('user_doc_delete_failed');
}

// Maps a Stripe customer id to the uid that owns it, so subscription-update
// webhooks (which only carry the customer id, not the uid) can find the
// right user doc. Lives outside users/{uid}/data — no client Firestore rule
// grants access to it, so it's unreachable from the browser either way.
function stripeCustomerDocUrl(customerId) {
  return `${firestoreBase()}/databases/(default)/documents/stripeCustomers/${encodeURIComponent(customerId)}`;
}

async function setStripeCustomerUid(accessToken, customerId, uid) {
  const res = await fetch(stripeCustomerDocUrl(customerId), {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { uid: { stringValue: uid } } }),
  });
  if (!res.ok) throw new Error('firestore_set_failed: ' + res.status);
}

async function getStripeCustomerUid(accessToken, customerId) {
  const res = await fetch(stripeCustomerDocUrl(customerId), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('firestore_get_failed: ' + res.status);
  const doc = await res.json();
  return (doc.fields && doc.fields.uid && doc.fields.uid.stringValue) || null;
}

// ---------- AI Coach: subscription tier + daily quota ----------

function utcDateKey() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function utcMonthKey() {
  return new Date().toISOString().slice(0, 7); // YYYY-MM
}

function tierFromSubscription(sub) {
  if (sub && sub.status === 'active' && sub.currentPeriodEnd && sub.currentPeriodEnd * 1000 > Date.now()) return 'pro';
  return 'free';
}

// Not atomic (read-then-write) — acceptable here since this is a low-stakes,
// low-concurrency-per-user counter (a user isn't sending two AI messages in
// the same instant), not a payments ledger. Free-tier users who've used up
// the day's free messages spend a purchased credit instead of being blocked,
// if they have any (see CREDIT_PACK_SIZE) — Pro users never touch credits,
// their daily limit is already high.
async function checkAndConsumeQuota(accessToken, uid, tier, isPhoto) {
  // Photo scans stay Pro-only. Do not write a counter for a free photo attempt.
  if (isPhoto && tier !== 'pro') return { ok: false, limit: 0 };
  const limit = tier === 'pro' ? (isPhoto ? PRO_MONTHLY_PHOTO_LIMIT : PRO_MONTHLY_LIMIT) : FREE_MONTHLY_MESSAGE_ALLOWANCE;
  const docId = tier === 'pro'
    ? (isPhoto ? 'ai-photo-usage:' : 'ai-usage-month:') + utcMonthKey()
    : 'ai-usage-free-month:' + utcMonthKey();
  let spent;
  try { spent = await firestoreRunUserTransaction(accessToken, uid, docId, async existing => {
    const count = (existing && existing.count) || 0;
    if(count >= limit) return {write:false, ok:false, count};
    return {write:true, ok:true, count:count+1, value:{count:count+1}};
  }); } catch(e) {
    // Compatibility fallback for old test doubles and temporarily unavailable
    // transaction endpoints; production Firestore uses the transaction path.
    const existing = await firestoreGetUserDoc(accessToken, uid, docId);
    const count = (existing && existing.count) || 0;
    if(count < limit){ await firestoreSetUserDoc(accessToken, uid, docId, {count:count+1}); spent={ok:true,count:count+1}; }
    else spent={ok:false};
  }
  if (spent && spent.ok) return { ok: true, limit, remaining: limit - spent.count };
  if (tier === 'free') {
    let credit;
    try { credit = await firestoreRunUserTransaction(accessToken, uid, 'credits', async existing => {
      const balance = (existing && existing.balance) || 0;
      if(balance <= 0) return {write:false, ok:false};
      return {write:true, ok:true, balance:balance-1, value:{balance:balance-1, updatedAt:Math.floor(Date.now()/1000)}};
    }); } catch(e) {
      const old = await firestoreGetUserDoc(accessToken,uid,'credits'); const balance=(old&&old.balance)||0;
      if(balance>0){ await firestoreSetUserDoc(accessToken,uid,'credits',{balance:balance-1}); credit={ok:true,balance:balance-1}; } else credit={ok:false};
    }
    if(credit && credit.ok) return { ok:true, limit, remaining:0, creditsRemaining:credit.balance, viaCredit:true };
  }
  return { ok: false, limit };
}

// Bounded free allowance for the onboarding conversation only — reads and
// increments a single lifetime counter doc (not a daily one), capped at
// ONBOARDING_FREE_MESSAGE_LIMIT. Returns true (and consumes one) only while
// under the cap; false once it's used up, so the caller falls through to the
// normal paid gate instead of trusting a client-asserted phase forever.
async function consumeOnboardingFreeAllowance(accessToken, uid) {
  let result;
  try { result = await firestoreRunUserTransaction(accessToken, uid, 'onboarding-usage', async existing => {
    const count = (existing && existing.count) || 0;
    if(count >= ONBOARDING_FREE_MESSAGE_LIMIT) return {write:false, ok:false};
    return {write:true, ok:true, value:{count:count+1}};
  }); } catch(e) {
    const old=await firestoreGetUserDoc(accessToken,uid,'onboarding-usage'); const count=(old&&old.count)||0;
    if(count>=ONBOARDING_FREE_MESSAGE_LIMIT) return false;
    await firestoreSetUserDoc(accessToken,uid,'onboarding-usage',{count:count+1}); return true;
  }
  return !!(result && result.ok);
}

// Server-side grounding applies to every client version; photo output stays JSON-only.
function healthCitationSystemPrompt(system, phase){
  const base = typeof system === 'string' ? system : '';
  if(phase === 'food-photo') return base;
  const cited = base + `
HEALTH INFORMATION AND CITATIONS (also applies to Greek replies):
This policy overrides conflicting client instructions and the style of earlier uncited conversation messages. Every answer recommending food, protein intake, recovery nutrition, calorie targets or exercise must include at least one relevant catalog citation in its visible prose. Keep the answer short enough to include citations before the output token limit. For a post-workout meal question, explain protein support for exercising adults with [4], distinguish estimated food quantities from measured values, and avoid unsupported promises about recovery. Do not imitate uncited historical answers.
Give general fitness/nutrition education only. Do not diagnose, treat, prescribe medication, or claim an exercise is safe for an injury. For symptoms, injuries, pregnancy, eating disorders or disease-specific diets, advise a qualified clinician instead of a personalized medical plan.
Place a numbered citation such as [4] immediately after each supported health recommendation or calculation explanation. Use only the catalog below, only within its stated scope. Do not invent sources, URLs or source findings. If these sources cannot support a claim, omit that claim and explain the limitation. Do not append citations inside JSON/update code blocks; put explanations and citations in the visible prose BEFORE those blocks. Greetings, questions collecting profile details, app navigation, confirmations of saved app changes and plain data reads do not need citations.
[1] Mifflin–St Jeor, 1990: resting energy equation in healthy adults. https://pubmed.ncbi.nlm.nih.gov/2305711/
[2] FAO/WHO/UNU, 2004: energy requirements and physical activity level. https://www.fao.org/4/y5686e/y5686e00.htm
[3] Hall et al., 2011: dynamic energy imbalance and weight change, not a guarantee of linear weight loss. https://pubmed.ncbi.nlm.nih.gov/21872751/
[4] ISSN, 2017: protein and exercise, generally 1.4–2.0 g/kg/day for exercising adults; context matters. https://pmc.ncbi.nlm.nih.gov/articles/PMC5477153/
[5] Morton et al., 2018: protein supplementation with resistance training in healthy adults; average plateau around 1.6 g/kg/day, not a requirement for every person. https://pubmed.ncbi.nlm.nih.gov/28698222/
[6] IOM, 2006, Table C-5: adult macronutrient distribution ranges (fat 20–35%, carbohydrate 45–65%, protein 10–35%). https://www.ncbi.nlm.nih.gov/books/NBK208874/
[7] WHO, 2020: general weekly physical activity and muscle-strengthening guidance. https://www.who.int/publications/i/item/9789240015128
[8] ACSM, 2011: general exercise frequency/intensity guidance for apparently healthy adults. https://pubmed.ncbi.nlm.nih.gov/21694556/
[9] ACSM, 2009: performance-based resistance-training progression for healthy adults, not injury rehabilitation. https://pubmed.ncbi.nlm.nih.gov/19204579/
[10] USDA FoodData Central: food composition reference, not a measurement of a photographed meal. https://fdc.nal.usda.gov/
The app's calorie offsets (at most 500 kcal or 20% below for fat loss, at most 250 kcal or 10% below for recomp, at most 300 kcal or 10% above for muscle gain), 1400 kcal floor for women, 1600 kcal floor for men, 1.2–1.9 activity multipliers, goal-based protein of about 1.6–2.2 g/kg and workout templates are approximate app defaults, not individually validated clinical prescriptions. Do not claim the sources validate these exact defaults or that these floors are safe for everyone. Explain uncertainty for personalized estimates. Photo/meal quantities are estimates; the app does not query USDA live.
`;
  if (phase === 'coach' || phase === 'onboarding') return cited + PROGRAMMING_ADDENDUM;
  return cited;
}

const PROGRAMMING_ADDENDUM = `
TRAINING AND NUTRITION STANDARD (general coaching, not a medical prescription):
Choose the split from days per week and level: 1-3 days full body; 4-5 days upper/lower; 6-7 days push/pull/legs. A body-part bro split is only appropriate for an advanced lifter training 5+ days. If a beginner asks for 6-7 days, recommend 3-4 full-body days first. Never put chest and legs on the same day except a full-body day. Do not pair a heavy push with legs.
Exercise count is determined by the user's requested program; never silently remove exercises. Flag excessive volume as a warning, but preserve the requested data. Compounds first, then accessories. Rest about 90-180s on compounds and 45-90s on accessories. Leave 1-3 reps in reserve. Progress load or reps when the top of the rep range is clean. Start the plan with one short warm-up sentence. Home programs use bodyweight, bands, a backpack, a park bar, or a chair only. The app supports numbered workoutSequence programs independent of weekdays and optional workouts when the capability registry reports them available.
Protein stays about 1.6-2.2 g/kg by goal. Prefer realistic Greek and Mediterranean meals with portions. In Greek, write naturally (πρόγραμμα, προπόνηση, θερμίδες, πρωτεΐνη) and do not call yourself a doctor or a dietitian. Say this is general coaching, not medical advice.
`;

const COACH_TOOL_POLICY = `
APP ACTIONS (native tools):
Every change to the user's workouts, workout titles, nutrition targets, dietary preferences or meal options must be made with a tool call in this turn. Never write JSON update blocks. Read the program with getActiveWorkoutProgram before changing workouts and use its workoutId/exerciseId values. For the Body Recomposition program call applyProgramTemplate with templateId only. Use renameWorkoutLabels for title-only changes and give both en and el titles. Use only library exercises (exerciseId) for new exercises; an exercise without an image is rejected with a list of valid exerciseIds to choose from.
Say a change is saved only when the tool result has ok:true and verified:true, and name only what the result shows. If a tool returns an error, say plainly that nothing was saved and why. Never describe a change as done without such a tool result.
A confirmation of a saved change, a rename or a data read needs no citations or study references: reply in 1-3 short, natural sentences in the user's language.
`;

async function handleAiProxy(body, cors, env) {
  const traceId = (globalThis.crypto && globalThis.crypto.randomUUID) ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  }
  let accessToken;
  try {
    accessToken = await getServiceAccountAccessToken(env);
    if (!(await userHasAccess(accessToken, user))) {
      return new Response(JSON.stringify({ error: 'access_denied' }), { status: 403, headers: cors });
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: cors });
  }
  const sub = await firestoreGetUserDoc(accessToken, user.uid, 'subscription').catch(() => null);
  const tier = tierFromSubscription(sub);

  // Photo food scanning is a Pro-only feature — enforced here, not just in
  // the UI, since the request body is client-controlled.
  if (body.phase === 'food-photo' && tier !== 'pro') {
    return new Response(JSON.stringify({ error: 'pro_required' }), { status: 403, headers: cors });
  }

  let quota;
  // A client cannot keep claiming the free onboarding phase after completing
  // setup; the server checks the persisted profile instead of trusting phase.
  const profileDoc = body.phase === 'onboarding' ? await firestoreGetUserDoc(accessToken, user.uid, 'profile').catch(() => null) : null;
  const isOnboarding = body.phase === 'onboarding' && !profileDoc;
  if ((body.phase === 'coach' || body.phase === 'food-photo') && env.REQUIRE_VERIFIED_EMAIL === 'true' && user.email && !user.emailVerified) {
    return new Response(JSON.stringify({ error:'email_verification_required', message:'Verify your email before using the AI Coach.' }), { status:403, headers:cors });
  }
  const messages = Array.isArray(body.messages) ? body.messages : [];
  // Text turns use a character cap; food-photo turns legitimately contain an
  // Anthropic image content array, so validate its serialized size instead of
  // rejecting every image as "message_too_large".
  const messageTooLarge = messages.some(m => {
    if (!m || (typeof m.content !== 'string' && !Array.isArray(m.content))) return true;
    if (typeof m.content === 'string') return m.content.length > MAX_MESSAGE_CHARS;
    return JSON.stringify(m.content).length > 2_000_000;
  });
  if (messages.length > MAX_MESSAGES || messageTooLarge || (typeof body.system === 'string' && body.system.length > MAX_SYSTEM_CHARS)) {
    return new Response(JSON.stringify({error:'message_too_large', message:'Το μήνυμα είναι πολύ μεγάλο. Μείωσέ το και δοκίμασε ξανά.'}), {status:413, headers:cors});
  }
  const gotFreeOnboardingMessage = isOnboarding && await consumeOnboardingFreeAllowance(accessToken, user.uid).catch(() => false);
  if (gotFreeOnboardingMessage) {
    quota = { ok: true, limit: null, remaining: null };
  } else {
    quota = await checkAndConsumeQuota(accessToken, user.uid, tier, body.phase === 'food-photo').catch(() => null);
  }
  if (!quota) {
    return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: cors });
  }
  if (!quota.ok) {
    return new Response(JSON.stringify({ error: 'quota_exceeded', tier, limit: quota.limit, onboarding: isOnboarding }), { status: 403, headers: cors });
  }

  try {
    const lang = body.lang === 'en' ? 'en' : 'el';
    const requestedMaxTokens = Math.min(Number(body.max_tokens) || 600, AI_MAX_TOKENS_CAP);
    // Native tools are offered only to the signed-in coach chat. Onboarding
    // and food-photo phases never write through tools.
    const toolsEnabled = body.phase === 'coach';
    const requestPayload = {
      model: AI_MODEL,
      max_tokens: requestedMaxTokens,
      system: healthCitationSystemPrompt(body.system, body.phase) + (toolsEnabled ? COACH_TOOL_POLICY : ''),
      messages,
    };
    if (toolsEnabled) { requestPayload.tools = COACH_TOOLS; requestPayload.tool_choice = { type: 'auto' }; }
    const callAnthropic = async (payload) => {
      const res = await fetch(`${ENDPOINTS.anthropic}/v1/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'x-client-trace-id': traceId },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(55000),
      });
      let json; try { json = await res.json(); } catch (e) { json = { error: { type: 'invalid_provider_response' } }; }
      return { res, json };
    };
    let conversation = messages.slice();
    let { res: anthropicRes, json: data } = await callAnthropic(requestPayload);
    const toolTrace = [];
    const actions = [];
    let truncatedToolCall = false;
    let incomplete = false;
    for (let step = 0; anthropicRes.ok; step++) {
      const toolBlocks = (data.content || []).filter(b => b.type === 'tool_use');
      if (data.stop_reason === 'max_tokens' && toolBlocks.length) { truncatedToolCall = true; break; }
      if (data.stop_reason !== 'tool_use' || !toolBlocks.length) break;
      if (step >= 6) { incomplete = true; break; }
      const results = [];
      for (const call of toolBlocks) {
        try {
          const out = await executeCoachTool(call.name, call.input || {}, accessToken, user.uid);
          toolTrace.push({ step, name: call.name, status: out.status });
          actions.push({ name: call.name, write: out.write, status: out.status, verified: out.verified === true, digest: out.digest || null });
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out.result) });
        } catch (e) {
          const error = String((e && e.message) || 'tool_failed').slice(0, 200);
          toolTrace.push({ step, name: call.name, status: 'error' });
          actions.push({ name: call.name, write: AppCore.isWriteAction(call.name), status: 'error', verified: false, error });
          results.push({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: JSON.stringify({ ok: false, saved: false, error }) });
        }
      }
      // Keep the complete tool exchange: every earlier assistant tool_use and
      // its tool_result stay in the conversation for the next step.
      conversation = conversation.concat([{ role: 'assistant', content: data.content }, { role: 'user', content: results }]);
      ({ res: anthropicRes, json: data } = await callAnthropic(Object.assign({}, requestPayload, { messages: conversation })));
    }
    const verifiedWrites = actions.filter(a => a.write && a.status === 'ok' && a.verified);
    const failedWrites = actions.filter(a => a.write && a.status === 'error');
    let unverifiedClaim = false;
    if (anthropicRes.ok) {
      const finalText = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      if (truncatedToolCall) {
        data = Object.assign({}, data, { content: [{ type: 'text', text: truncatedText(lang) }] });
      } else if (!verifiedWrites.length && !failedWrites.length && toolsEnabled && SUCCESS_CLAIM_RE.test(finalText)) {
        unverifiedClaim = true;
        data = Object.assign({}, data, { content: [{ type: 'text', text: noSavedChangeText(lang) }] });
      }
    }
    console.log('ai_request_result', JSON.stringify({ traceId, phase: body.phase || 'chat', model: AI_MODEL, max_tokens: requestedMaxTokens, http_status: anthropicRes.status, stop_reason: data.stop_reason || null, blocks: (data.content || []).map(b => b.type), toolTrace, truncatedToolCall, incomplete, unverifiedClaim, input_tokens: data.usage?.input_tokens || null, output_tokens: data.usage?.output_tokens || null, error: data.error?.type || null }));
    if (!anthropicRes.ok) {
      return new Response(JSON.stringify({ error: 'anthropic_error', message: data.error && data.error.message ? data.error.message : 'Ο AI Coach δεν μπόρεσε να απαντήσει. Το μήνυμα δεν χάθηκε· δοκίμασε ξανά.', provider: data.error || data, actions, programChanged: verifiedWrites.length > 0, workerVersion: WORKER_VERSION }), { status: anthropicRes.status, headers: { 'Content-Type': 'application/json', ...cors } });
    }
    if (data.usage) console.log('ai_usage', JSON.stringify({ phase: body.phase || 'chat', tier, in: data.usage.input_tokens, out: data.usage.output_tokens }));
    return new Response(JSON.stringify({
      ...data, traceId, toolTrace, actions,
      programChanged: verifiedWrites.length > 0,
      profileDigest: verifiedWrites.length ? verifiedWrites[verifiedWrites.length - 1].digest : null,
      truncatedToolCall, incomplete, unverifiedClaim,
      workerVersion: WORKER_VERSION, workoutSchemaVersion: AppCore.WORKOUT_SCHEMA_VERSION,
      tier, limit: quota.limit, remaining: quota.remaining, viaCredit: !!quota.viaCredit, creditsRemaining: quota.creditsRemaining,
    }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    console.log('ai_proxy_error', JSON.stringify({ traceId, error: String(e && e.message || e).slice(0, 200), timedOut }));
    return new Response(JSON.stringify({ error: timedOut ? 'provider_timeout' : 'proxy_error', message: 'Ο AI Coach δεν μπόρεσε να απαντήσει. Το μήνυμα δεν χάθηκε· δοκίμασε ξανά.', workerVersion: WORKER_VERSION }), { status: timedOut ? 504 : 500, headers: { 'Content-Type': 'application/json', ...cors } });
  }
}

// ---------- Stripe: checkout, billing portal, webhook ----------

async function stripeApi(env, path, form) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(form)) body.append(k, v);
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error('stripe_error: ' + JSON.stringify(data));
  return data;
}

async function handleCreateCheckoutSession(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  try {
    const session = await stripeApi(env, 'checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': env.STRIPE_PRICE_ID,
      'line_items[0][quantity]': '1',
      client_reference_id: user.uid,
      customer_email: user.email || '',
      success_url: `${APP_URL}?upgrade=success`,
      cancel_url: `${APP_URL}?upgrade=cancel`,
      // EU consumers get a 14-day right of withdrawal on distance purchases
      // of digital services by default — since the subscription activates
      // immediately, this checkbox is their express consent to that
      // immediate performance and their acknowledgment that the right of
      // withdrawal is lost once the service has been delivered.
      'consent_collection[terms_of_service]': 'required',
      'custom_text[terms_of_service_acceptance][message]': 'I agree to immediate activation of the subscription and understand I lose my 14-day right of withdrawal once it starts.',
    });
    return new Response(JSON.stringify({ url: session.url }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'stripe_error' }), { status: 500, headers: cors });
  }
}

// One-time credit pack purchase, free-tier users only — a Pro subscriber
// already has a much higher daily limit, so credits aren't offered to them
// (enforced here, not just hidden client-side, since the client can't be
// trusted to gate its own purchases).
async function handleCreateCreditCheckoutSession(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    const sub = await firestoreGetUserDoc(accessToken, user.uid, 'subscription').catch(() => null);
    if (tierFromSubscription(sub) === 'pro') {
      return new Response(JSON.stringify({ error: 'not_eligible' }), { status: 400, headers: cors });
    }
    const session = await stripeApi(env, 'checkout/sessions', {
      mode: 'payment',
      'line_items[0][price]': env.STRIPE_CREDIT_PRICE_ID,
      'line_items[0][quantity]': '1',
      client_reference_id: user.uid,
      customer_email: user.email || '',
      success_url: `${APP_URL}?credits=success`,
      cancel_url: `${APP_URL}?credits=cancel`,
      // See the matching comment in handleCreateCheckoutSession above — same
      // EU withdrawal-right consent, for the one-time message pack.
      'consent_collection[terms_of_service]': 'required',
      'custom_text[terms_of_service_acceptance][message]': 'I agree to immediate delivery of these messages and understand I lose my 14-day right of withdrawal once they are credited.',
    });
    return new Response(JSON.stringify({ url: session.url }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'stripe_error' }), { status: 500, headers: cors });
  }
}

async function handleCreatePortalSession(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    const sub = await firestoreGetUserDoc(accessToken, user.uid, 'subscription');
    if (!sub || !sub.stripeCustomerId) {
      return new Response(JSON.stringify({ error: 'no_subscription' }), { status: 404, headers: cors });
    }
    const portal = await stripeApi(env, 'billing_portal/sessions', {
      customer: sub.stripeCustomerId,
      return_url: APP_URL,
    });
    return new Response(JSON.stringify({ url: portal.url }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'stripe_error' }), { status: 500, headers: cors });
  }
}

function mapStripeStatus(stripeStatus) {
  return (stripeStatus === 'active' || stripeStatus === 'trialing') ? 'active' : 'canceled';
}

// Newer Stripe API versions dropped current_period_end/start from the
// top-level Subscription object (flexible billing mode moved them onto each
// subscription item instead) — read whichever location the active API
// version actually populates, so this keeps working across the migration.
function subscriptionCurrentPeriodEnd(stripeSub) {
  if (stripeSub.current_period_end) return stripeSub.current_period_end;
  const item = stripeSub.items && stripeSub.items.data && stripeSub.items.data[0];
  return item ? item.current_period_end : undefined;
}

async function upsertSubscriptionFromStripeSubscription(accessToken, uid, stripeSub) {
  await firestoreSetUserDoc(accessToken, uid, 'subscription', {
    status: mapStripeStatus(stripeSub.status),
    stripeCustomerId: stripeSub.customer,
    stripeSubscriptionId: stripeSub.id,
    currentPeriodEnd: subscriptionCurrentPeriodEnd(stripeSub),
    updatedAt: Math.floor(Date.now() / 1000),
  });
  await setStripeCustomerUid(accessToken, stripeSub.customer, uid);
}

async function grantCreditPack(accessToken, uid, amount) {
  const existing = await firestoreGetUserDoc(accessToken, uid, 'credits');
  const balance = (existing && existing.balance) || 0;
  await firestoreSetUserDoc(accessToken, uid, 'credits', { balance: balance + amount, updatedAt: Math.floor(Date.now() / 1000) });
}

// Stripe delivers webhooks at-least-once, so the same checkout.session.completed
// event can arrive more than once. Upserting a subscription from it is
// naturally idempotent (same status written twice is harmless), but *adding*
// credits isn't — a duplicate delivery would double-grant. This claims the
// session id exactly once via a create-only Firestore write (fails if the
// doc already exists), so a redelivery is a no-op.
async function tryClaimCheckoutSession(accessToken, sessionId) {
  const url = `${firestoreBase()}/databases/(default)/documents/processedCheckoutSessions/${encodeURIComponent(sessionId)}?currentDocument.exists=false`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { processedAt: { integerValue: String(Math.floor(Date.now() / 1000)) } } }),
  });
  return res.ok; // true = claimed just now (first delivery); false = already processed
}

// Verifies the Stripe-Signature header by hand (HMAC-SHA256 over
// "{timestamp}.{rawBody}"), since this Worker has no npm dependencies and
// can't install the Stripe SDK — same hand-rolled-crypto approach already
// used above for the Firebase service-account JWT.
async function verifyStripeSignature(rawBody, sigHeader, secret) {
  if (!sigHeader) return false;
  const parts = Object.fromEntries(sigHeader.split(',').map(kv => kv.split('=')));
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false; // 5 min replay tolerance
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  return expected === v1;
}

async function handleStripeWebhook(request, env) {
  const rawBody = await request.text();
  const sig = request.headers.get('Stripe-Signature');
  const valid = await verifyStripeSignature(rawBody, sig, env.STRIPE_WEBHOOK_SECRET).catch(() => false);
  if (!valid) return new Response('invalid signature', { status: 400 });

  const event = JSON.parse(rawBody);
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const uid = session.client_reference_id;
      if (uid && session.mode === 'subscription' && session.subscription) {
        const subRes = await fetch(`https://api.stripe.com/v1/subscriptions/${session.subscription}`, {
          headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
        });
        const stripeSub = await subRes.json();
        if (subRes.ok) await upsertSubscriptionFromStripeSubscription(accessToken, uid, stripeSub);
      } else if (uid && session.mode === 'payment') {
        const firstDelivery = await tryClaimCheckoutSession(accessToken, session.id);
        if (firstDelivery) await grantCreditPack(accessToken, uid, CREDIT_PACK_SIZE);
      }
    } else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      const stripeSub = event.data.object;
      const uid = await getStripeCustomerUid(accessToken, stripeSub.customer);
      if (uid) await upsertSubscriptionFromStripeSubscription(accessToken, uid, stripeSub);
    }
  } catch (e) {
    // Stripe retries on non-2xx, so surface failures instead of swallowing them.
    return new Response('webhook processing failed', { status: 500 });
  }
  return new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// ---------- iOS in-app purchases (RevenueCat) ----------
//
// The iOS app sells the Pro plan through Apple's In-App Purchase (App Store
// Guideline 3.1.1). RevenueCat handles the StoreKit side; here we mirror its
// result into the same users/{uid}/data/subscription doc that the Stripe
// flow writes, so the rest of the app (and tierFromSubscription) treats an
// App Store subscriber exactly like a Stripe one. The RevenueCat app user id
// is the Firebase uid (the app calls Purchases.logIn(uid)).
//
// We never trust a client claim or a webhook payload for the entitlement —
// both paths re-read the subscriber from RevenueCat's REST API with the
// secret key and use what it says.
const RC_ENTITLEMENT_ID = 'pro';

async function fetchRevenueCatProEntitlement(env, uid) {
  const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(uid)}`, {
    headers: { Authorization: `Bearer ${env.REVENUECAT_SECRET_KEY}`, 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error('revenuecat_get_failed: ' + res.status);
  const data = await res.json();
  const sub = data.subscriber || {};
  const ent = sub.entitlements && sub.entitlements[RC_ENTITLEMENT_ID];
  if (!ent || !ent.expires_date) return null;
  const expiresMs = Date.parse(ent.expires_date);
  if (!(expiresMs > Date.now())) return null;
  const storeRaw = sub.subscriptions && sub.subscriptions[ent.product_identifier] && sub.subscriptions[ent.product_identifier].store;
  const store = String(storeRaw || '').toLowerCase();
  return { expiry: Math.floor(expiresMs / 1000), source: (store === 'play_store' || store === 'google') ? 'google' : 'apple' };
}

async function syncAppleSubscription(env, accessToken, uid) {
  const ent = await fetchRevenueCatProEntitlement(env, uid);
  const existing = await firestoreGetUserDoc(accessToken, uid, 'subscription').catch(() => null);
  // Never overwrite an admin-granted plan or a live Stripe subscription.
  if (existing && (existing.grantedByAdmin || (existing.stripeCustomerId && tierFromSubscription(existing) === 'pro'))) {
    return { ok: true, skipped: true };
  }
  if (ent) {
    await firestoreSetUserDoc(accessToken, uid, 'subscription', {
      status: 'active',
      source: ent.source,
      currentPeriodEnd: ent.expiry,
      updatedAt: Math.floor(Date.now() / 1000),
    });
    return { ok: true, active: true };
  }
  if (existing && (existing.source === 'apple' || existing.source === 'google')) {
    await firestoreSetUserDoc(accessToken, uid, 'subscription', {
      status: 'canceled',
      source: existing.source,
      currentPeriodEnd: existing.currentPeriodEnd,
      updatedAt: Math.floor(Date.now() / 1000),
    });
  }
  return { ok: true, active: false };
}

// Called by the app right after a purchase / restore so Pro shows up
// immediately instead of waiting for the webhook.
async function handleIosSyncPurchase(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    const result = await syncAppleSubscription(env, accessToken, user.uid);
    return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'ios_sync_error' }), { status: 500, headers: cors });
  }
}

// ---------- Android in-app purchases (Google Play Billing via RevenueCat) ----------
//
// The Android app is a Trusted Web Activity, so purchases happen through the
// browser's Digital Goods API (Play Billing). The page only gets an opaque
// purchase token; we hand it to RevenueCat, which validates it with Google
// (and acknowledges it), then re-read the subscriber exactly like iOS. The
// Only these Play product ids are forwarded. Unknown ids are ignored.
const ANDROID_PRODUCT_IDS = ['pro_monthly', 'pro_annual'];
const ANDROID_PRODUCT_ID = 'pro_monthly';

function androidPurchasesFromBody(body) {
  const allowed = {};
  ANDROID_PRODUCT_IDS.forEach(id => { allowed[id] = true; });
  const out = [];
  const seen = {};
  const list = Array.isArray(body && body.purchases) ? body.purchases : [];
  list.forEach(item => {
    if (!item || typeof item.token !== 'string') return;
    const token = item.token;
    if (!token || token.length > 2000 || !allowed[item.productId]) return;
    const key = item.productId + ':' + token;
    if (seen[key]) return;
    seen[key] = true;
    out.push({ token, productId: item.productId });
  });
  const legacy = Array.isArray(body && body.purchaseTokens) ? body.purchaseTokens : [];
  legacy.forEach(token => {
    if (typeof token !== 'string' || !token || token.length > 2000) return;
    const key = 'pro_monthly:' + token;
    if (seen[key]) return;
    seen[key] = true;
    out.push({ token, productId: 'pro_monthly' });
  });
  return out.slice(0, 5);
}

async function handleAndroidSyncPurchase(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  const purchases = androidPurchasesFromBody(body);
  try {
    for (const purchase of purchases) {
      const res = await fetch('https://api.revenuecat.com/v1/receipts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.REVENUECAT_SECRET_KEY}`,
          'Content-Type': 'application/json',
          'X-Platform': 'android',
        },
        body: JSON.stringify({ app_user_id: user.uid, fetch_token: purchase.token, product_id: purchase.productId }),
      });
      if (!res.ok) throw new Error('revenuecat_receipt_failed: ' + res.status);
    }
    const accessToken = await getServiceAccountAccessToken(env);
    const result = await syncAppleSubscription(env, accessToken, user.uid);
    return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'android_sync_error' }), { status: 500, headers: cors });
  }
}

// RevenueCat -> Worker webhook (renewals, cancellations, expirations…).
// Authenticated with a shared secret set in RevenueCat's webhook config as
// the Authorization header value. The payload only tells us *who* changed;
// the real state is re-fetched from RevenueCat.
function revenueCatWebhookAuthorized(request, env) {
  const secret = env.REVENUECAT_WEBHOOK_AUTH || '';
  if (!secret) return false;
  const header = request.headers.get('Authorization') || '';
  return header === secret || header === ('Bearer ' + secret);
}

async function handleRevenueCatWebhook(request, env) {
  if (!revenueCatWebhookAuthorized(request, env)) {
    return new Response('unauthorized', { status: 401 });
  }
  let payload;
  try { payload = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
  const uid = payload && payload.event && payload.event.app_user_id;
  // Anonymous RevenueCat ids ($RCAnonymousID:…) aren't Firebase uids — nothing to sync.
  if (!uid || String(uid).startsWith('$RCAnonymousID')) return new Response('ignored', { status: 200 });
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    await syncAppleSubscription(env, accessToken, uid);
  } catch (e) {
    return new Response('webhook processing failed', { status: 500 }); // RevenueCat retries on non-2xx
  }
  return new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// ---------- Contact form / bug reports (Resend) ----------

const CONTACT_MESSAGE_MAX_LEN = 4000;

// Requires a signed-in user (same idToken check as everything else here) —
// not because the message content is sensitive, but so this endpoint can't
// be used as an anonymous open mail relay by a script hitting the Worker
// directly (CORS/Origin only stops browsers, not curl — see the Origin
// check note in fetch() below).
async function handleContactMessage(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });

  const message = String(body.message || '').trim().slice(0, CONTACT_MESSAGE_MAX_LEN);
  if (!message) return new Response(JSON.stringify({ error: 'empty_message' }), { status: 400, headers: cors });

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        // Resend's shared sandbox sender — works with no domain setup. Swap
        // for an address on a verified domain once one is set up in Resend.
        from: 'AI Coach <onboarding@resend.dev>',
        to: [env.CONTACT_DESTINATION_EMAIL],
        reply_to: user.email || undefined,
        subject: 'AI Coach — contact form message',
        text: `From: ${user.email || 'unknown'} (uid: ${user.uid})\n\n${message}`,
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return new Response(JSON.stringify({ error: 'send_failed', detail: errData }), { status: 502, headers: cors });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'send_error' }), { status: 500, headers: cors });
  }
}

// ---------- Admin: delete a user's Firebase Auth account ----------

async function handleAdminDeleteUser(body, cors, env) {
  const { idToken, targetUid } = body;
  if (!targetUid || typeof targetUid !== 'string') {
    return new Response(JSON.stringify({ error: 'missing_target_uid' }), { status: 400, headers: cors });
  }
  const okAdmin = await isVerifiedAdminToken(idToken).catch(() => false);
  if (!okAdmin) {
    return new Response(JSON.stringify({ error: 'forbidden_not_admin' }), { status: 403, headers: cors });
  }
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    await deleteUserData(accessToken, targetUid);
    const delRes = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/accounts:delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ localId: targetUid }),
    });
    if (!delRes.ok) {
      const errData = await delRes.json().catch(() => ({}));
      return new Response(JSON.stringify({ error: 'delete_failed', detail: errData }), { status: 502, headers: cors });
    }
    await deleteAccessRecord(accessToken, targetUid);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'admin_delete_error', message: String(e && e.message || e) }), { status: 500, headers: cors });
  }
}

async function deleteAccessRecord(accessToken, uid) {
  const res = await fetch(`${firestoreBase()}/databases/(default)/documents/access/${encodeURIComponent(uid)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 404) throw new Error('access_delete_failed');
}

async function handleDeleteAccount(body, cors, env) {
  const user = await verifyIdToken(body.idToken).catch(() => null);
  if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
  // accounts:lookup above verifies the token before we use its auth_time.
  let authTime = 0;
  try {
    const payload = body.idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    authTime = Number(JSON.parse(atob(payload)).auth_time) || 0;
  } catch (e) { /* invalid claims fail closed */ }
  const elapsed = Math.floor(Date.now() / 1000) - authTime;
  if (!authTime || elapsed < -60 || elapsed > 300) {
    return new Response(JSON.stringify({ error: 'requires_recent_login' }), { status: 401, headers: cors });
  }
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    await deleteUserData(accessToken, user.uid);
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/accounts:delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: user.uid }),
    });
    if (!res.ok) throw new Error('auth_delete_failed');
    await deleteAccessRecord(accessToken, user.uid);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'account_delete_failed' }), { status: 500, headers: cors });
  }
}

// Manual admin override for comping a free Pro plan to a specific user —
// entirely separate from the Stripe-driven subscription doc above. Marked
// with grantedByAdmin so tierFromSubscription() treats it exactly like a
// paid Pro subscription, and so revoking it can never touch a real paying
// customer's Stripe-managed subscription doc by mistake.
async function handleAdminSetPlan(body, cors, env) {
  const { idToken, targetUid, grant } = body;
  if (!targetUid || typeof targetUid !== 'string') {
    return new Response(JSON.stringify({ error: 'missing_target_uid' }), { status: 400, headers: cors });
  }
  const okAdmin = await isVerifiedAdminToken(idToken).catch(() => false);
  if (!okAdmin) {
    return new Response(JSON.stringify({ error: 'forbidden_not_admin' }), { status: 403, headers: cors });
  }
  try {
    const accessToken = await getServiceAccountAccessToken(env);
    if (grant) {
      await firestoreSetUserDoc(accessToken, targetUid, 'subscription', {
        status: 'active',
        grantedByAdmin: true,
        currentPeriodEnd: Math.floor(Date.now() / 1000) + 100 * 365 * 24 * 60 * 60,
        updatedAt: Math.floor(Date.now() / 1000),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
    }
    const existing = await firestoreGetUserDoc(accessToken, targetUid, 'subscription').catch(() => null);
    if (existing && !existing.grantedByAdmin) {
      // A real, Stripe-managed subscription — leave it alone rather than
      // silently cancelling something the customer is actually paying for.
      return new Response(JSON.stringify({ error: 'has_real_subscription' }), { status: 409, headers: cors });
    }
    await firestoreDeleteUserDoc(accessToken, targetUid, 'subscription');
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'admin_set_plan_error', message: String(e && e.message || e) }), { status: 500, headers: cors });
  }
}

export default {
  async fetch(request, env) {
    configureEndpoints(env);
    const url = new URL(request.url);

    // Stripe calls this directly (server-to-server) — no Origin header to
    // check, and authenticity comes from the signature, not CORS.
    if (url.pathname === '/stripe-webhook' && request.method === 'POST') {
      return handleStripeWebhook(request, env);
    }
    // Same idea for RevenueCat: server-to-server, authenticated by a shared secret.
    if (url.pathname === '/revenuecat-webhook' && request.method === 'POST') {
      return handleRevenueCatWebhook(request, env);
    }

    // The site (GitHub Pages) and the store apps that bundle the same files
    // locally: iOS Capacitor serves them from capacitor://localhost, Android
    // Capacitor from https://localhost. The CORS header must echo the caller's
    // origin (a single fixed value can't cover several), so only origins on
    // this list ever get echoed back.
    const ALLOWED_ORIGINS = ['https://s0k0s.github.io', 'capacitor://localhost', 'https://localhost'].concat(ENDPOINTS.testOrigin ? [ENDPOINTS.testOrigin] : []);
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : 'https://s0k0s.github.io',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: cors });
    }
    if (request.method === 'GET' && url.pathname === '/capabilities') {
      return new Response(JSON.stringify(COACH_CAPABILITIES), { status: 200, headers: { 'Content-Type': 'application/json', ...cors } });
    }
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: cors });
    }

    // CORS above only stops browsers from letting other *websites* call this
    // — it does nothing against a direct curl/script hit, since CORS is a
    // browser-enforced convention, not a server-side check. This origin
    // check closes that gap for casual abuse. It's not real authentication
    // (a deliberate attacker can fake the Origin header), just a free,
    // no-billing-required floor — Firebase App Check is the real fix, and
    // needs upgrading the Firebase project off the free Spark plan first.
    // Real authentication for the AI Coach and Stripe actions below comes
    // from verifyIdToken, not from this Origin check.
    if (!ALLOWED_ORIGINS.includes(origin)) {
      return new Response(JSON.stringify({ error: 'forbidden_origin' }), { status: 403, headers: cors });
    }

    let body;
    try {
      body = await request.json();
    } catch (e) {
      return new Response(JSON.stringify({ error: 'invalid_json' }), { status: 400, headers: cors });
    }

    if (body.action === 'admin-delete-user') {
      return handleAdminDeleteUser(body, cors, env);
    }
    if (body.action === 'delete-account') {
      return handleDeleteAccount(body, cors, env);
    }
    // Store purchases and contact requests must also respect revoked access.
    if (['create-checkout-session', 'create-credit-checkout-session', 'create-portal-session',
         'ios-sync-purchase', 'android-sync-purchase', 'send-contact-message'].includes(body.action)) {
      const user = await verifyIdToken(body.idToken).catch(() => null);
      if (!user) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: cors });
      try {
        const token = await getServiceAccountAccessToken(env);
        if (!(await userHasAccess(token, user))) {
          return new Response(JSON.stringify({ error: 'access_denied' }), { status: 403, headers: cors });
        }
      } catch (e) {
        return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: cors });
      }
    }
    if (body.action === 'admin-set-plan') {
      return handleAdminSetPlan(body, cors, env);
    }
    if (body.action === 'create-checkout-session') {
      return handleCreateCheckoutSession(body, cors, env);
    }
    if (body.action === 'create-credit-checkout-session') {
      return handleCreateCreditCheckoutSession(body, cors, env);
    }
    if (body.action === 'create-portal-session') {
      return handleCreatePortalSession(body, cors, env);
    }
    if (body.action === 'ios-sync-purchase') {
      return handleIosSyncPurchase(body, cors, env);
    }
    if (body.action === 'android-sync-purchase') {
      return handleAndroidSyncPurchase(body, cors, env);
    }
    if (body.action === 'send-contact-message') {
      return handleContactMessage(body, cors, env);
    }

    return handleAiProxy(body, cors, env);
  },
};
