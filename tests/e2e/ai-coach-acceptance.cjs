// Authenticated end-to-end acceptance for the AI Coach native-action path:
//   browser (index.html) → real Worker module (anthropic-proxy.js, run in Node)
//   → scripted Anthropic stub (no live API cost) → native tools → Firestore
//   emulator → read-back → frontend hydration → rendered Training/Home/Nutrition.
//
// Success is never taken from the AI reply: every check compares Firestore
// (read with the Admin SDK) against what the page actually renders.
// Run with: firebase emulators:exec --project demo-aicoach-upgrade --only auth,firestore "node tests/e2e/ai-coach-acceptance.cjs"
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { chromium } = require('playwright');
const AppCore = require('../../lib/app-core.js');
const library = require('../../lib/exercise-library.json').exercises;

const projectId = 'demo-aicoach-upgrade';
const root = path.resolve(__dirname, '../..');
const outDir = path.join(root, 'work');
const PROD_WORKER = 'https://programma-ai.sokratispoun.workers.dev';
const users = {
  a: { uid: 'synthetic-ai-user-a', email: 'synthetic-ai-a@example.test', password: 'SyntheticAI-A-Only-2026!', name: 'Synthetic AI A' },
  b: { uid: 'synthetic-ai-user-b', email: 'synthetic-ai-b@example.test', password: 'SyntheticAI-B-Only-2026!', name: 'Synthetic AI B' }
};
const OWNER_TITLES = { workout01: { en: 'Chest & Triceps', el: 'Στήθος & Τρικέφαλοι' }, workout02: { en: 'Legs — Strength', el: 'Πόδια — Δύναμη' } };
const TEMPLATE_TITLES = ['Chest & Back', 'Legs & Abs', 'Biceps, Triceps & Shoulders', 'Upper Body, Abs & Conditioning'];
const report = { schemaVersion: 1, environment: 'firebase-emulators + local Worker + scripted Anthropic stub', projectId, result: 'NOT_RUN', checks: {}, startedAt: new Date().toISOString() };
function record(name, state, details) {
  report.checks[name] = { state, ...(details ? { details } : {}) };
  process.stdout.write(`${state} ${name}${details ? `: ${details}` : ''}\n`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function unusedPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(e => e ? reject(e) : resolve(p)); });
  });
}
const localDateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---------------- Scripted Anthropic stub ----------------
// The scenario is chosen by a "#scenario=name" marker in the user's question.
const stub = { requests: [], conversationSizes: [] };
function scenarioOf(messages) {
  const q = [...messages].reverse().find(m => m.role === 'user' && typeof m.content === 'string');
  const m = q && q.content.match(/#scenario=([a-z_]+)/);
  return m ? m[1] : 'chat';
}
function toolResults(messages) {
  const out = [];
  for (const m of messages) if (m.role === 'user' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_result') out.push(b);
  return out;
}
const msg = (content, stop_reason) => ({ id: 'msg_stub', type: 'message', role: 'assistant', model: 'stub', content, stop_reason, usage: { input_tokens: 10, output_tokens: 10 } });
const toolUse = (name, input, n) => msg([{ type: 'text', text: 'Working on it.' }, { type: 'tool_use', id: `toolu_${name}_${n}`, name, input }], 'tool_use');
const text = t => msg([{ type: 'text', text: t }], 'end_turn');
function anthropicReply(body) {
  const messages = body.messages || [];
  const step = toolResults(messages).length;
  const scenario = scenarioOf(messages);
  stub.conversationSizes.push({ scenario, step, messages: messages.length });
  switch (scenario) {
    case 'apply':
      return step === 0 ? toolUse('applyProgramTemplate', { templateId: 'body-recomposition-v1', applyTraining: true, applyNutrition: true }, 0) : text('Το πρόγραμμα Body Recomposition είναι έτοιμο.');
    case 'rename':
      return step === 0 ? toolUse('renameWorkoutLabels', { renames: Object.entries(OWNER_TITLES).map(([workoutId, labels]) => ({ workoutId, labels })) }, 0) : text('Οι τίτλοι άλλαξαν.');
    case 'replace': {
      if (step === 0) return toolUse('getActiveWorkoutProgram', {}, 0);
      if (step === 1) {
        const program = JSON.parse(toolResults(messages)[0].content);
        const w2 = program.workouts.find(w => w.workoutId === 'workout02');
        const present = new Set(w2.exercises.map(e => e.id));
        const isLeg = e => (e.primaryMuscles || []).some(m => /quad|glute|hamstring|calf|calves/.test(m));
        const swapIn = library.find(e => !e.retired && !present.has(e.id) && isLeg(e) && e.tracking !== 'cardio') || library.find(e => !e.retired && !present.has(e.id) && e.tracking !== 'cardio');
        stub.replaced = { from: w2.exercises[0].id, to: swapIn.id };
        return toolUse('replaceExercise', { workoutId: 'workout02', exerciseId: w2.exercises[0].id, exercise: { exerciseId: swapIn.id } }, 1);
      }
      return text('Η άσκηση αντικαταστάθηκε.');
    }
    case 'nutrition':
      return step === 0 ? toolUse('updateNutritionTargets', { kcal: 2300, protein: 175, carbs: 240, fat: 70 }, 0) : text('Οι στόχοι διατροφής άλλαξαν.');
    case 'tools': {
      // Every remaining native tool in one assistant turn, executed in order by the Worker.
      if (step > 0) return text('Όλες οι αλλαγές ολοκληρώθηκαν.');
      const calls = [
        ['createWorkout', { labels: { en: 'Mobility', el: 'Κινητικότητα' }, isOptional: true, exercises: [{ exerciseId: 'ex_plank', sets: 3, reps: '30 s', rest: 45 }] }],
        ['addExercise', { workoutId: 'workout05', exercise: { exerciseId: 'ex_cable_crunch', sets: 3, reps: '12', rest: 60 } }],
        ['updateExerciseParameters', { workoutId: 'workout05', exerciseId: 'ex_plank', sets: 4, rest: 60 }],
        ['removeExercise', { workoutId: 'workout05', exerciseId: 'ex_cable_crunch' }],
        ['updateWorkout', { workoutId: 'workout05', isOptional: true, exercises: [{ exerciseId: 'ex_plank', sets: 4, reps: '30 s', rest: 60 }, { exerciseId: 'ex_reverse_crunch', sets: 3, reps: '12', rest: 60 }] }],
        ['createWorkout', { labels: { en: 'Temporary', el: 'Προσωρινή' }, exercises: [{ exerciseId: 'ex_plank', sets: 2, reps: '20 s', rest: 30 }] }],
        ['deleteWorkout', { workoutId: 'workout06' }],
        ['setWorkoutOptional', { workoutId: 'workout04', isOptional: false }],
        ['reorderWorkouts', { workoutIds: ['workout02', 'workout01', 'workout03', 'workout04', 'workout05'] }],
        ['getNextWorkout', {}],
        ['getNutritionTargets', {}],
        ['setNutritionMode', { mode: 'manual' }],
        ['updateDietaryPreferences', { dietaryNotes: 'No shellfish', foodBudget: 300 }],
        ['replaceMealPlan', { meals: { breakfast: ['Oats 60 g with milk', 'Greek yogurt 200 g with honey', 'Eggs x3 with bread'] } }],
        ['getActiveWorkoutProgram', {}]
      ];
      return msg([{ type: 'text', text: 'Working on it.' }, ...calls.map(([name, input], i) => ({ type: 'tool_use', id: `toolu_all_${i}`, name, input }))], 'tool_use');
    }
    case 'replaceprogram':
      return step === 0 ? toolUse('replaceWorkoutProgram', { workouts: [
        { workoutId: 'workout01', exercises: [{ exerciseId: 'ex_barbell_bench_press', sets: 3, reps: '8', rest: 120 }, { exerciseId: 'ex_seated_cable_row', sets: 3, reps: '10', rest: 90 }] },
        { workoutId: 'workout02', labels: { en: 'Legs Day', el: 'Ημέρα ποδιών' }, exercises: [{ exerciseId: 'ex_leg_press', sets: 4, reps: '10', rest: 120 }] }
      ] }, 0) : text('Το νέο πρόγραμμα αποθηκεύτηκε.');
    case 'noimage':
      return step === 0 ? toolUse('addExercise', { workoutId: 'workout02', exercise: { name: 'Goblet squat', sets: 3, reps: '10', rest: 90 } }, 0) : text('Goblet squat has no image, so it was not added.');
    case 'fake':
      return text('Done! I updated your program and saved the new workout titles.');
    case 'truncated':
      return msg([{ type: 'text', text: 'Renaming' }, { type: 'tool_use', id: 'toolu_trunc', name: 'renameWorkoutLabels', input: { renames: [{ workoutId: 'workout01' }] } }], 'max_tokens');
    case 'invalid':
      return step === 0 ? toolUse('replaceExercise', { workoutId: 'workout02', exerciseId: 'ex_does_not_exist', exercise: { exerciseId: 'ex_plank' } }, 0) : text('That exercise is not in this workout, so nothing changed.');
    case 'commitfail':
      return step === 0 ? toolUse('renameWorkoutLabels', { renames: [{ workoutId: 'workout03', labels: { en: 'Should Not Save', el: 'Δεν πρέπει να αποθηκευτεί' } }] }, 0) : text('The save failed, nothing changed.');
    default:
      return text('OK');
  }
}
function startAnthropicStub(port) {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      stub.requests.push({ model: body.model, max_tokens: body.max_tokens, tools: (body.tools || []).map(t => t.name), system: body.system, messages: body.messages });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(anthropicReply(body)));
    });
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}

// ---------------- Firestore helpers ----------------
async function readDoc(db, uid, docId) {
  const snap = await db.doc(`users/${uid}/data/${docId}`).get();
  return snap.exists ? snap.data().value : null;
}
async function readProfile(db, uid) { return JSON.parse(await readDoc(db, uid, 'profile')); }
const ordered = p => p.workoutSequence.slice().sort((x, y) => x.workoutOrder - y.workoutOrder);

// Compares the rendered Training/Home/Nutrition views to the stored profile.
// Throws (fails the run) whenever the screen differs from Firestore.
async function assertUiMatchesStore(page, profile, langCode) {
  const seq = ordered(profile);
  const labels = AppCore.workoutLabelMap(seq);
  await page.locator('[data-tab="training"]').click();
  const shown = await page.$$eval('#daypicker button[data-day]', bs => bs.map(b => ({ id: b.dataset.day, title: (b.querySelector('.lbl') || {}).textContent })));
  assert.deepEqual(shown, seq.map(w => ({ id: w.workoutId, title: labels[w.workoutId][langCode] })), 'Training tabs must match stored workoutSequence titles/order');
  for (const w of seq) {
    await page.locator(`#daypicker button[data-day="${w.workoutId}"]`).click();
    const cards = await page.$$eval('#exerciseList .exercise-card', cs => cs.map(c => ({ img: !!c.querySelector('.exercise-image-trigger img'), name: (c.querySelector('.name') || c).textContent.trim().slice(0, 40) })));
    assert.equal(cards.length, w.exercises.length, `${w.workoutId} must render ${w.exercises.length} exercise cards`);
    const noImage = cards.filter(c => !c.img).map(c => c.name);
    assert.deepEqual(noImage, [], `${w.workoutId}: every exercise must show an image`);
  }
  const state = await page.evaluate(() => ({ currentDay, hero: document.getElementById('heroTitle').textContent, status: document.getElementById('sequenceStatus').textContent, rendered: verifyRenderedProgram() }));
  assert.equal(state.hero, labels[state.currentDay][langCode], 'Home hero title must use the stored title');
  assert.ok(state.rendered.ok, 'in-app verifyRenderedProgram: ' + state.rendered.reason);
  const next = profile.nextWorkout && labels[profile.nextWorkout];
  if (next) assert.ok(state.status.includes(next[langCode]), 'Next Workout must show the stored title: ' + next[langCode]);
  await page.locator('[data-tab="nutrition"]').click();
  const kcal = await page.locator('#targetsGrid .v').first().textContent();
  assert.equal(kcal, String(profile.targets.kcal), 'Nutrition must show stored kcal target');
  await page.locator('[data-tab="training"]').click();
}

async function signIn(page, user) {
  await page.locator('#emailAuthEmail').fill(user.email);
  await page.locator('#emailAuthPassword').fill(user.password);
  await page.locator('#emailSignInBtn').click();
  await page.locator('#appShell').waitFor({ state: 'visible', timeout: 30000 });
  await page.addStyleTag({ content: '.firebase-emulator-warning{display:none!important;pointer-events:none!important}' });
}
async function signOut(page) {
  await page.locator('[data-tab="dashboard"]').click();
  await page.locator('#profileBtn').click();
  await page.locator('#profileSignOutBtn').click();
  await page.locator('#signin-gate').waitFor({ state: 'visible' });
}
async function ask(page, question) {
  await page.locator('[data-tab="ai"]').click();
  const before = await page.locator('#aiChatThread .msg').count();
  await page.locator('#aiQuestion').fill(question);
  await page.locator('#askAiBtn').click();
  // Done = the request epoch is released and a non-loading assistant reply exists.
  await page.waitForFunction(n => aiRequestEpoch === null && [...document.querySelectorAll('#aiChatThread .msg')].slice(n).some(m => m.classList.contains('assistant') && !m.classList.contains('loading')), before, { timeout: 60000 });
  return page.$$eval('#aiChatThread .msg', (ms, n) => ms.slice(n).map(m => ({ cls: m.className, text: m.textContent })), before);
}

async function main() {
  if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== projectId) throw new Error('Wrong emulator project id');
  process.env.GCLOUD_PROJECT = projectId;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  fs.mkdirSync(outDir, { recursive: true });
  const adminApp = initializeApp({ projectId }, 'ai-coach-acceptance');
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp);

  const priorDate = localDateKey(new Date(Date.now() - 86400000));
  const priorLog = JSON.stringify({ day: 'upperA', checked: ['ua1'], updatedAt: `${priorDate}T12:00:00.000Z` });
  const weights = JSON.stringify({ ex_barbell_bench_press: 70, ua1: 60 });
  const legacy = (name, customDays, splitKey) => ({
    schemaVersion: 2, name, trainingLocation: 'gym', goal: 'recomp', sex: 'male', age: 36, heightCm: 178, weightKg: 82,
    activityLevel: 'moderate', daysPerWeek: 4, experience: 'intermediate', splitKey,
    nutritionMode: 'manual', targets: { kcal: 2400, protein: 150, carbs: 270, fat: 80 }, manualTargets: { kcal: 2400, protein: 150, carbs: 270, fat: 80 },
    nextWorkout: 'lowerA', lastCompletedWorkout: 'upperA', currentCycle: 2,
    completionHistory: [{ workoutId: 'upperA', cycle: 1, completedAt: `${priorDate}T10:00:00.000Z` }], customDays
  });
  const profiles = {
    a: legacy('Synthetic AI A', {
      upperA: [{ id: 'ua1', name: { en: 'Incline dumbbell press', el: 'Πιέσεις επικλινούς με αλτήρες' }, cat: 'chest', sets: 3, reps: '8-10', rest: 90 },
        { id: 'ex_cable_fly', name: { en: 'Cable Fly', el: 'Ανοίγματα στο cable' }, cat: 'chest', sets: 3, reps: '12-15', rest: 75 }],
      lowerA: [{ id: 'la1', name: { en: 'Back squat', el: 'Καθίσματα' }, cat: 'legs', sets: 3, reps: '6-8', rest: 120 },
        { id: 'custom_goblet_squat', name: 'Goblet squat', cat: 'legs', sets: 3, reps: '10', rest: 90 }]
    }, 'gym_upperLower4'),
    b: legacy('Synthetic AI B', {
      upperA: [{ id: 'ub1', name: { en: 'Seated cable row', el: 'Κωπηλατική καθιστή' }, cat: 'back', sets: 3, reps: '10-12', rest: 75 }],
      lowerA: [{ id: 'lb1', name: { en: 'Romanian deadlift', el: 'Ρουμανικές άρσεις' }, cat: 'legs', sets: 3, reps: '8-10', rest: 120 }]
    }, 'gym_upperLower4')
  };
  for (const key of ['a', 'b']) {
    const u = users[key];
    try { await adminAuth.deleteUser(u.uid); } catch {}
    await adminAuth.createUser({ uid: u.uid, email: u.email, password: u.password, displayName: u.name, emailVerified: true });
    await db.doc(`access/${u.uid}`).set({ status: 'approved', email: u.email, name: u.name });
    const data = db.collection(`users/${u.uid}/data`);
    for (const snap of (await data.get()).docs) await snap.ref.delete();
    await data.doc('consent').set({ value: JSON.stringify({ health: true, age18: true, at: new Date().toISOString(), version: 1 }) });
    await data.doc('profile').set({ value: JSON.stringify(profiles[key]) });
    await data.doc('subscription').set({ value: JSON.stringify({ status: 'active', tier: 'pro', currentPeriodEnd: Math.floor(Date.now() / 1000) + 30 * 86400 }) });
    await data.doc('workout-history-index').set({ value: JSON.stringify([priorDate]) });
    await data.doc(`workout-log:${priorDate}`).set({ value: priorLog });
    await data.doc('exercise-weights').set({ value: weights });
  }
  record('seed_two_legacy_users_with_history_prs_and_pro', 'PASS');

  // ---- Real Worker module in Node, pointed at the emulators and the stub ----
  const stubPort = await unusedPort();
  const stubServer = await startAnthropicStub(stubPort);
  const webPort = await unusedPort();
  const origin = `http://127.0.0.1:${webPort}`;
  const worker = (await import(pathToFileURL(path.join(root, 'anthropic-proxy.js')).href)).default;
  const workerEnv = {
    AICOACH_EMULATOR: '1', AICOACH_EMULATOR_PROJECT: projectId,
    AICOACH_FIRESTORE_URL: 'http://127.0.0.1:8080', AICOACH_AUTH_URL: 'http://127.0.0.1:9099',
    AICOACH_ANTHROPIC_URL: `http://127.0.0.1:${stubPort}`, AICOACH_TEST_ORIGIN: origin, ANTHROPIC_API_KEY: 'stub-key-not-real'
  };
  // Fault injection: fail the next Worker profile commit (atomic, no partial write).
  const realFetch = globalThis.fetch;
  let failNextProfileCommit = false;
  globalThis.fetch = async (url, opts) => {
    if (failNextProfileCommit && String(url).startsWith('http://127.0.0.1:8080') && String(url).endsWith(':commit') && String(opts && opts.body).includes('/data/profile')) {
      failNextProfileCommit = false;
      return new Response(JSON.stringify({ error: { code: 503, message: 'injected' } }), { status: 503 });
    }
    return realFetch(url, opts);
  };
  const workerRequests = [];
  const caps = await (await worker.fetch(new Request(`${origin}/capabilities`, { headers: { Origin: origin } }), workerEnv)).json();
  assert.equal(caps.workoutSchemaVersion, AppCore.WORKOUT_SCHEMA_VERSION);
  assert.ok(caps.actions.renameWorkoutLabels, 'Worker must expose renameWorkoutLabels');
  assert.equal(caps.model, 'claude-haiku-4-5-20251001', 'AI model must stay unchanged');

  const server = spawn(process.execPath, [path.join(__dirname, 'serve-emulator.cjs')], { cwd: root, env: { ...process.env, AICOACH_E2E_PORT: String(webPort) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverOutput = '';
  server.stdout.on('data', c => { serverOutput += c; }); server.stderr.on('data', c => { serverOutput += c; });
  let browser;
  try {
    for (let i = 0; i < 50; i++) { try { if ((await realFetch(origin + '/')).ok) break; } catch {} await sleep(200); }
    const exe = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(p => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    // Every Worker call from the page goes to the real Worker code running here.
    await context.route(`${PROD_WORKER}/**`, async route => {
      const r = route.request();
      const req = new Request(r.url().replace(PROD_WORKER, origin), { method: r.method(), headers: r.headers(), body: ['GET', 'HEAD'].includes(r.method()) ? undefined : r.postData() });
      workerRequests.push({ method: r.method(), path: new URL(r.url()).pathname });
      const res = await worker.fetch(req, workerEnv);
      await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', e => consoleErrors.push(e.message));
    await page.goto(`${origin}/?lang=en`, { waitUntil: 'domcontentloaded' });
    await signIn(page, users.a);

    // 1-3: legacy program renders, migration to schema v4 keeps history/PRs.
    await page.locator('[data-tab="training"]').click();
    await page.locator('#sequenceStatus').waitFor({ state: 'visible' });
    let profile = await readProfile(db, users.a.uid);
    assert.equal(profile.schemaVersion, AppCore.WORKOUT_SCHEMA_VERSION);
    assert.equal(profile.workoutSequence.length, 4);
    assert.deepEqual(profile.completionHistory, profiles.a.completionHistory);
    assert.equal(await readDoc(db, users.a.uid, 'exercise-weights'), weights);
    assert.equal(await readDoc(db, users.a.uid, `workout-log:${priorDate}`), priorLog);
    const upperA = profile.workoutSequence.find(w => w.workoutId === 'upperA').exercises.map(e => e.id);
    const lowerA = profile.workoutSequence.find(w => w.workoutId === 'lowerA').exercises.map(e => e.id);
    assert.deepEqual(upperA, ['ua1', 'ex_machine_chest_press'], 'retired Cable Fly swapped, other IDs kept');
    assert.equal(lowerA[0], 'la1');
    assert.ok(!lowerA.includes('custom_goblet_squat') && lowerA.length === 2, 'image-less custom exercise swapped: ' + lowerA);
    await assertUiMatchesStore(page, profile, 'en');
    const legacyTitles = Object.values(AppCore.workoutLabelMap(ordered(profile))).map(l => l.en);
    assert.ok(!legacyTitles.some(t => ['Chest & Triceps', 'Legs — Strength', 'Back & Shoulders', 'Legs — Volume'].includes(t)), 'owner-only names must not be global defaults: ' + legacyTitles);
    record('legacy_program_migrated_v4_history_prs_preserved_ui_matches', 'PASS', legacyTitles.join(' | '));

    // 4-8: template applied through the native tool, read back, rendered.
    const reply = await ask(page, 'Apply the Body Recomposition program #scenario=apply');
    profile = await readProfile(db, users.a.uid);
    assert.deepEqual(ordered(profile).map(w => w.exercises.length), [6, 8, 9, 7]);
    assert.equal(ordered(profile).reduce((n, w) => n + w.exercises.length, 0), 30);
    assert.equal(ordered(profile)[3].isOptional, true);
    assert.deepEqual(Object.values(AppCore.workoutLabelMap(ordered(profile))).map(l => l.en), TEMPLATE_TITLES);
    assert.ok(reply.some(m => m.cls.includes('success') && m.text.includes('Saved and verified')), 'success bubble only after verified read-back: ' + JSON.stringify(reply));
    assert.equal(await readDoc(db, users.a.uid, `workout-log:${priorDate}`), priorLog);
    assert.equal(await readDoc(db, users.a.uid, 'exercise-weights'), weights);
    assert.deepEqual(profile.completionHistory, profiles.a.completionHistory);
    assert.ok(await readDoc(db, users.a.uid, 'program-template-backup-v1'), 'restore point must exist');
    await assertUiMatchesStore(page, profile, 'en');
    const last = stub.requests.at(-1);
    assert.equal(last.model, 'claude-haiku-4-5-20251001');
    assert.ok(last.max_tokens <= 3200, 'max_tokens unchanged');
    assert.ok(last.tools.includes('renameWorkoutLabels') && last.tools.includes('applyProgramTemplate'));
    record('template_applied_by_native_tool_6_8_9_7_readback_and_ui', 'PASS');

    // Re-applying is a no-op (no rewrite, no new backup).
    const backupBefore = await readDoc(db, users.a.uid, 'program-template-backup-v1');
    const profileBefore = await readDoc(db, users.a.uid, 'profile');
    await ask(page, 'Apply it again #scenario=apply');
    assert.equal(await readDoc(db, users.a.uid, 'profile'), profileBefore);
    assert.equal(await readDoc(db, users.a.uid, 'program-template-backup-v1'), backupBefore);
    record('template_reapply_is_noop', 'PASS');

    // 9-11: rename through renameWorkoutLabels; IDs and exercises unchanged; AI context sees the titles.
    const beforeRename = await readProfile(db, users.a.uid);
    const renameReply = await ask(page, 'Rename my first two workouts #scenario=rename');
    profile = await readProfile(db, users.a.uid);
    assert.deepEqual(ordered(profile).map(w => [w.workoutId, w.exercises]), ordered(beforeRename).map(w => [w.workoutId, w.exercises]));
    const labels = AppCore.workoutLabelMap(ordered(profile));
    assert.deepEqual({ en: labels.workout01.en, el: labels.workout01.el }, OWNER_TITLES.workout01);
    assert.deepEqual({ en: labels.workout02.en, el: labels.workout02.el }, OWNER_TITLES.workout02);
    assert.equal(labels.workout03.en, TEMPLATE_TITLES[2]);
    assert.ok(renameReply.some(m => m.cls.includes('success')));
    await assertUiMatchesStore(page, profile, 'en');
    await ask(page, 'What is my program? #scenario=chat');
    assert.ok(stub.requests.at(-1).system.includes('workout01: Chest & Triceps'), 'AI context must carry the stored titles');
    record('rename_via_native_tool_ids_exercises_kept_ui_and_ai_context', 'PASS');

    // 12: exercise change via AI, multi-step tool loop keeps every earlier exchange.
    const replaceReply = await ask(page, 'Swap the first exercise of workout 2 #scenario=replace');
    profile = await readProfile(db, users.a.uid);
    assert.equal(ordered(profile)[1].exercises[0].id, stub.replaced.to);
    assert.ok(!ordered(profile)[1].exercises.some(e => e.id === stub.replaced.from));
    assert.equal(ordered(profile)[1].exercises.length, 8);
    const steps = stub.conversationSizes.filter(s => s.scenario === 'replace');
    assert.deepEqual(steps.map(s => s.step), [0, 1, 2]);
    assert.equal(steps[2].messages, steps[0].messages + 4, 'the Worker must keep both earlier tool exchanges');
    assert.ok(replaceReply.some(m => m.cls.includes('success')));
    await assertUiMatchesStore(page, profile, 'en');
    record('exercise_replaced_via_ai_multistep_tool_loop_ui_updated', 'PASS', `${stub.replaced.from} -> ${stub.replaced.to}`);

    // 13: nutrition change via AI, rendered without re-login.
    await ask(page, 'Set my calories to 2300 #scenario=nutrition');
    profile = await readProfile(db, users.a.uid);
    assert.deepEqual(profile.targets, { kcal: 2300, protein: 175, carbs: 240, fat: 70 });
    assert.equal(profile.nutritionMode, 'manual');
    await assertUiMatchesStore(page, profile, 'en');
    record('nutrition_targets_via_ai_ui_updated_without_relogin', 'PASS');

    // 13b: every remaining native tool through the real Worker, read back and rendered.
    const toolsReply = await ask(page, 'Add a mobility day and tidy my plan #scenario=tools');
    profile = await readProfile(db, users.a.uid);
    let seqNow = ordered(profile);
    assert.deepEqual(seqNow.map(w => w.workoutId), ['workout02', 'workout01', 'workout03', 'workout04', 'workout05']);
    const w5 = seqNow.find(w => w.workoutId === 'workout05');
    assert.equal(w5.isOptional, true);
    assert.deepEqual(w5.exercises.map(e => [e.id, e.sets, e.rest]), [['ex_plank', 4, 60], ['ex_reverse_crunch', 3, 60]]);
    assert.equal(seqNow.find(w => w.workoutId === 'workout04').isOptional, false);
    assert.deepEqual(AppCore.workoutLabelMap(seqNow).workout05, { en: 'Mobility', el: 'Κινητικότητα', source: 'user' });
    assert.equal(profile.dietaryNotes, 'No shellfish');
    assert.equal(profile.foodBudget, 300);
    assert.equal(profile.customMeals.breakfast.length, 3);
    assert.deepEqual(profile.targets, { kcal: 2300, protein: 175, carbs: 240, fat: 70 }, 'setNutritionMode manual keeps targets');
    const toolStep = stub.requests.at(-1).messages.at(-1).content;
    assert.equal(toolStep.length, 15, 'all 15 tool results returned to the model');
    assert.ok(!seqNow.some(w => w.workoutId === 'workout06'), 'deleteWorkout removed the temporary workout');
    assert.ok(toolStep.every(r => !r.is_error), 'no tool failed: ' + JSON.stringify(toolStep.filter(r => r.is_error)));
    assert.ok(toolsReply.some(m => m.cls.includes('success')), JSON.stringify(toolsReply));
    await assertUiMatchesStore(page, profile, 'en');
    // getNextWorkout/getActiveWorkoutProgram returned the stored program, not a cached one.
    const activeResult = JSON.parse(toolStep[14].content);
    assert.deepEqual(activeResult.workouts.map(w => w.workoutId), seqNow.map(w => w.workoutId));
    record('all_native_workout_and_nutrition_tools_persist_and_render', 'PASS', '15 tool calls in one turn');

    // replaceWorkoutProgram, then re-apply the template (writes again because it changed).
    await ask(page, 'Replace my program #scenario=replaceprogram');
    profile = await readProfile(db, users.a.uid);
    assert.deepEqual(ordered(profile).map(w => [w.workoutId, w.exercises.length]), [['workout01', 2], ['workout02', 1]]);
    assert.equal(AppCore.workoutLabelMap(ordered(profile)).workout02.en, 'Legs Day');
    await assertUiMatchesStore(page, profile, 'en');
    await ask(page, 'Apply the Body Recomposition program again #scenario=apply');
    profile = await readProfile(db, users.a.uid);
    assert.deepEqual(ordered(profile).map(w => w.exercises.length), [6, 8, 9, 7]);
    await assertUiMatchesStore(page, profile, 'en');
    await ask(page, 'Rename my first two workouts #scenario=rename');
    record('replace_program_and_template_reapply', 'PASS');

    // 14: text-only "success" is replaced, nothing written, no success bubble.
    let stable = await readDoc(db, users.a.uid, 'profile');
    const fake = await ask(page, 'Rename everything #scenario=fake');
    assert.equal(await readDoc(db, users.a.uid, 'profile'), stable);
    assert.ok(!fake.some(m => m.cls.includes('success')), 'no success bubble without a verified write');
    assert.ok(fake.some(m => m.text.includes('No change was saved')), JSON.stringify(fake));
    record('text_only_success_claim_blocked', 'PASS');

    // 15: truncated tool call (max_tokens) is not executed.
    const trunc = await ask(page, 'Rename #scenario=truncated');
    assert.equal(await readDoc(db, users.a.uid, 'profile'), stable);
    assert.ok(trunc.some(m => m.text.includes('Nothing was saved')), JSON.stringify(trunc));
    assert.ok(!trunc.some(m => m.cls.includes('success')));
    record('truncated_tool_call_not_executed', 'PASS');

    // 16: invalid tool input → visible "Not saved", no change.
    const invalid = await ask(page, 'Replace a missing exercise #scenario=invalid');
    assert.equal(await readDoc(db, users.a.uid, 'profile'), stable);
    assert.ok(invalid.some(m => m.text.startsWith('Not saved')), JSON.stringify(invalid));
    record('invalid_tool_input_reports_not_saved', 'PASS');

    // 16b: an exercise without an image is rejected by the Worker, nothing saved.
    const noImage = await ask(page, 'Add goblet squats #scenario=noimage');
    assert.equal(await readDoc(db, users.a.uid, 'profile'), stable);
    assert.ok(noImage.some(m => m.text.startsWith('Not saved')) && !noImage.some(m => m.cls.includes('success')), JSON.stringify(noImage));
    assert.match(JSON.stringify(stub.requests.at(-1).messages.at(-1).content), /exercise_has_no_image/);
    record('exercise_without_image_rejected', 'PASS');

    // 17: failed Firestore commit → atomic rollback, backup untouched, failure shown.
    const backupStable = await readDoc(db, users.a.uid, 'program-template-backup-v1');
    failNextProfileCommit = true;
    const failed = await ask(page, 'Rename workout 3 #scenario=commitfail');
    assert.equal(failNextProfileCommit, false, 'fault must have been injected');
    assert.equal(await readDoc(db, users.a.uid, 'profile'), stable, 'failed commit must not change the profile');
    assert.equal(await readDoc(db, users.a.uid, 'program-template-backup-v1'), backupStable, 'failed commit must not replace the backup');
    assert.ok(failed.some(m => m.text.startsWith('Not saved')) && !failed.some(m => m.cls.includes('success')), JSON.stringify(failed));
    await assertUiMatchesStore(page, await readProfile(db, users.a.uid), 'en');
    record('failed_write_rolls_back_and_reports_failure', 'PASS');

    // 18: the checker fails when the UI differs from Firestore (guards against false PASS).
    await page.evaluate(() => { document.querySelector('#daypicker button[data-day="workout01"] .lbl').textContent = 'Stale title'; });
    let mismatchCaught = false;
    try { await assertUiMatchesStore(page, await readProfile(db, users.a.uid), 'en'); } catch { mismatchCaught = true; }
    assert.ok(mismatchCaught, 'UI/Firestore mismatch must fail the check');
    // A stored change the page has not rendered must also be detected in-app.
    const drift = await page.evaluate(() => { const s = activeWorkoutSequence(); s[0].exercises.pop(); const r = verifyRenderedProgram(); s[0].exercises.length; return r; });
    assert.equal(drift.ok, false);
    record('ui_store_mismatch_detection', 'PASS');

    // 19: images — dedicated local PNGs, none shared across exercises, modal alt text.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#appShell').waitFor({ state: 'visible', timeout: 30000 });
    await page.addStyleTag({ content: '.firebase-emulator-warning{display:none!important;pointer-events:none!important}' });
    profile = await readProfile(db, users.a.uid);
    await assertUiMatchesStore(page, profile, 'en');
    const srcById = new Map();
    for (const w of ordered(profile)) {
      await page.locator(`#daypicker button[data-day="${w.workoutId}"]`).click();
      const imgs = await page.$$eval('#exerciseList .exercise-image-trigger', bs => bs.map(b => { const i = b.querySelector('img'); return { id: b.dataset.mediaId, src: i.getAttribute('src'), alt: i.alt, w: i.naturalWidth, complete: i.complete }; }));
      for (const img of imgs) {
        assert.ok(/^assets\/exercises\//.test(img.src), 'image must be local: ' + img.src);
        assert.ok(fs.existsSync(path.join(root, img.src)), 'image file missing: ' + img.src);
        assert.ok(img.alt.length > 10, 'alt text required');
        if (srcById.has(img.src)) assert.equal(srcById.get(img.src), img.id, `${img.src} reused for ${img.id} and ${srcById.get(img.src)}`);
        srcById.set(img.src, img.id);
      }
    }
    await page.locator(`#daypicker button[data-day="workout01"]`).click();
    await page.locator('#exerciseList .exercise-image-trigger').first().click();
    const modal = await page.locator('.exercise-media-modal.open img').getAttribute('alt');
    assert.ok(modal && modal.includes(':'), 'modal alt text');
    await page.screenshot({ path: path.join(outDir, 'e2e-ai-training-en.png'), fullPage: false });
    await page.locator('.exercise-media-close').click();
    record('exercise_images_local_unique_with_alt', 'PASS', `${srcById.size} distinct images`);

    // Greek UI: Greek titles only, no English mixed in for the same workout.
    await page.goto(`${origin}/?lang=el`, { waitUntil: 'domcontentloaded' });
    await page.locator('#appShell').waitFor({ state: 'visible', timeout: 30000 });
    await page.addStyleTag({ content: '.firebase-emulator-warning{display:none!important;pointer-events:none!important}' });
    await page.evaluate(() => { if (typeof setLang === 'function' && lang !== 'el') setLang('el'); });
    const langNow = await page.evaluate(() => lang);
    await assertUiMatchesStore(page, profile, langNow);
    if (langNow === 'el') {
      const elTitles = await page.$$eval('#daypicker button[data-day] .lbl', ls => ls.map(l => l.textContent));
      assert.ok(elTitles.every(t => !/[A-Za-z]{3,}/.test(t)), 'Greek titles must not mix English: ' + elTitles);
    }
    await page.screenshot({ path: path.join(outDir, 'e2e-ai-training-el.png'), fullPage: false });
    await page.locator('[data-tab="dashboard"]').click();
    await page.screenshot({ path: path.join(outDir, 'e2e-ai-home-el.png'), fullPage: false });
    record('refresh_restart_and_greek_titles', 'PASS', 'lang=' + langNow);

    // 20: logout/login and user isolation.
    await signOut(page);
    await page.goto(`${origin}/?lang=en`, { waitUntil: 'domcontentloaded' });
    await signIn(page, users.b);
    await page.locator('[data-tab="training"]').click();
    await page.locator('#sequenceStatus').waitFor({ state: 'visible' });
    const profileB = await readProfile(db, users.b.uid);
    assert.equal(profileB.programTemplateApplied, undefined, 'user B never applied the template');
    assert.deepEqual(profileB.targets, profiles.b.targets);
    await assertUiMatchesStore(page, profileB, 'en');
    const bTitles = await page.$$eval('#daypicker button[data-day] .lbl', ls => ls.map(l => l.textContent));
    for (const t of [OWNER_TITLES.workout01.en, OWNER_TITLES.workout02.en]) assert.ok(!bTitles.includes(t), `user B must not see "${t}"`);
    const bSources = Object.values(AppCore.workoutLabelMap(ordered(profileB))).map(l => l.source);
    assert.ok(bSources.every(src => src === 'auto'), 'user B titles must be derived from B\'s own workouts only: ' + bSources);
    assert.ok(!bTitles.includes('Biceps, Triceps & Shoulders') && !bTitles.includes('Upper Body, Abs & Conditioning'), 'template-only titles must not appear for B');
    const crossRead = await page.evaluate(async uidA => { try { await firebase.firestore().collection('users').doc(uidA).collection('data').doc('profile').get(); return 'allowed'; } catch (e) { return e.code; } }, users.a.uid);
    assert.equal(crossRead, 'permission-denied');
    await signOut(page);
    await signIn(page, users.a);
    await assertUiMatchesStore(page, await readProfile(db, users.a.uid), await page.evaluate(() => lang));
    record('logout_login_and_user_isolation', 'PASS', 'B titles: ' + bTitles.join(' | '));

    assert.deepEqual(consoleErrors, [], 'no uncaught page errors');
    assert.ok(workerRequests.some(r => r.path === '/capabilities'), 'page talked to the local Worker');
    report.result = 'PASS';
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    stubServer.close();
    globalThis.fetch = realFetch;
    await deleteApp(adminApp);
    if (report.result !== 'PASS' && serverOutput) process.stderr.write(serverOutput.slice(-800));
  }
}

main().catch(error => {
  report.result = 'FAIL';
  report.failure = { message: error.message, name: error.name };
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
}).finally(() => {
  report.finishedAt = new Date().toISOString();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'ai-coach-e2e-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`AI_COACH_E2E_RESULT=${report.result}\n`);
});
