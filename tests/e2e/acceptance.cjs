const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { chromium } = require('playwright');

const projectId = 'demo-aicoach-upgrade';
const uid = 'synthetic-upgrade-user';
const email = 'synthetic-upgrade@example.test';
const password = 'SyntheticUpgrade-Only-2026!';
const root = path.resolve(__dirname, '../..');
const report = {
  schemaVersion: 1,
  environment: 'firebase-auth-and-firestore-emulators',
  projectId,
  result: 'NOT_RUN',
  checks: {
    localUnitRegression: {
      state: process.env.AICOACH_UNIT_STATUS || 'NOT_RUN',
      details: process.env.AICOACH_UNIT_STATUS === 'PASS' ? 'npm run test:unit' : undefined
    }
  },
  external: { anthropicLive: 'NOT_RUN', productionSmoke: 'NOT_RUN', mobileRuntime: 'NOT_RUN' },
  startedAt: new Date().toISOString()
};

function record(name, state, details) {
  report.checks[name] = { state, ...(details ? { details } : {}) };
  process.stdout.write(`${state} ${name}${details ? `: ${details}` : ''}\n`);
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

async function unusedPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(url) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try { const response = await fetch(url); if (response.ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Local acceptance web server did not start');
}

async function readProfile(db) {
  const snap = await db.doc(`users/${uid}/data/profile`).get();
  assert.ok(snap.exists, 'synthetic profile must remain present');
  return JSON.parse(snap.data().value);
}

async function waitForProfile(db, predicate) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const profile = await readProfile(db);
    if (predicate(profile)) return profile;
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  throw new Error('Timed out waiting for the synthetic profile to reach the expected state');
}

async function clickModalOk(page) {
  await page.locator('#customModalOverlay:not(.hidden)').waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('#modalOkBtn').click();
}

async function completeVisibleWorkout(page) {
  await page.locator('#exerciseList input[type="checkbox"]').evaluateAll(nodes => nodes.forEach(node => {
    node.checked = true;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }));
  await page.evaluate(() => saveTodayWorkout());
  await page.locator('#finishBtn').click();
}

async function main() {
  if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== projectId) throw new Error('Wrong emulator project id');
  process.env.GCLOUD_PROJECT = projectId;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';

  const adminApp = initializeApp({ projectId }, 'upgrade-acceptance');
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp);
  const oldDate = new Date(); oldDate.setDate(oldDate.getDate() - 1);
  const priorDate = localDateKey(oldDate);
  const priorWorkoutIndex = [priorDate];
  const priorFoodIndex = [priorDate];
  const priorWorkout = { day: 'upperA', checked: ['ua1'], updatedAt: `${priorDate}T12:00:00.000Z` };
  const priorFood = [{ id: 'synthetic-food-1', name: 'Test meal', kcal: 400, protein: 25, carbs: 45, fat: 12 }];
  const legacyProfile = {
    schemaVersion: 2,
    name: 'Synthetic Upgrade User',
    trainingLocation: 'gym',
    goal: 'recomp',
    sex: 'male',
    age: 36,
    heightCm: 178,
    weightKg: 82,
    activityLevel: 'moderate',
    daysPerWeek: 4,
    experience: 'intermediate',
    splitKey: 'gym_upperLower4',
    nutritionMode: 'manual',
    targets: { kcal: 2400, protein: 150, carbs: 270, fat: 80 },
    manualTargets: { kcal: 2400, protein: 150, carbs: 270, fat: 80, water: 2500 },
    dietaryNotes: 'Synthetic testing only',
    foodBudget: 360,
    mealCount: 4,
    nextWorkout: 'lowerA',
    lastCompletedWorkout: 'upperA',
    currentCycle: 2,
    completionHistory: [{ workoutId: 'upperA', cycle: 1, completedAt: `${priorDate}T10:00:00.000Z` }],
    customDays: {
      upperA: [{ id: 'ua1', name: { en: 'Flat barbell bench press', el: 'Πάγκος με μπάρα (flat bench press)' }, cat: 'chest', sets: 3, reps: '8-10', rest: 90 }],
      lowerA: [{ id: 'la1', name: { en: 'Barbell squat', el: 'Squat με μπάρα' }, cat: 'legs', sets: 3, reps: '8-10', rest: 120 }],
      upperB: [{ id: 'ub1', name: { en: 'Pull-ups (assisted if needed)', el: 'Έλξεις στη μπάρα (pull-ups / assisted)' }, cat: 'back', sets: 3, reps: '8-10', rest: 90 }],
      lowerB: [{ id: 'lb1', name: { en: 'Deadlift (conventional / sumo)', el: 'Deadlift (συμβατικό / sumo)' }, cat: 'legs', sets: 3, reps: '8-10', rest: 120 }]
    }
  };

  try {
    try { await adminAuth.deleteUser(uid); } catch {}
    const syntheticUser = await adminAuth.createUser({ uid, email, password, displayName: 'Synthetic Upgrade User', emailVerified: true });
    await db.doc(`access/${syntheticUser.uid}`).set({ status: 'approved', email, name: syntheticUser.displayName });
    const userData = db.collection(`users/${syntheticUser.uid}/data`);
    await userData.doc('consent').set({ value: JSON.stringify({ health: true, age18: true, at: new Date().toISOString(), version: 1 }) });
    await userData.doc('profile').set({ value: JSON.stringify(legacyProfile) });
    await userData.doc('workout-history-index').set({ value: JSON.stringify(priorWorkoutIndex) });
    await userData.doc(`workout-log:${priorDate}`).set({ value: JSON.stringify(priorWorkout) });
    await userData.doc('food-history-index').set({ value: JSON.stringify(priorFoodIndex) });
    await userData.doc(`food-log:${priorDate}`).set({ value: JSON.stringify(priorFood) });
    await userData.doc('exercise-weights').set({ value: JSON.stringify({ synthetic_lift: 45 }) });
    await userData.doc('exercise-weight-history').set({ value: JSON.stringify({ synthetic_lift: { [priorDate.slice(0, 7)]: { sum: 45, count: 1 } } }) });
    record('synthetic_auth_and_history_seed', 'PASS');

    const port = await unusedPort();
    const server = spawn(process.execPath, [path.join(__dirname, 'serve-emulator.cjs')], {
      cwd: root,
      env: { ...process.env, AICOACH_E2E_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let serverOutput = '';
    server.stdout.on('data', chunk => { serverOutput += chunk.toString(); });
    server.stderr.on('data', chunk => { serverOutput += chunk.toString(); });
    let browser;
    try {
      const url = `http://127.0.0.1:${port}/?lang=en`;
      try { await waitForServer(url); }
      catch (error) { throw new Error(`${error.message}${serverOutput ? `: ${serverOutput.slice(-800)}` : ''}`); }
      const candidates = [
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
      ].filter(Boolean);
      const executablePath = candidates.find(candidate => fs.existsSync(candidate));
      browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await context.addInitScript(() => {
        const RealDate = Date;
        let offsetMs = 0;
        class AcceptanceDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [RealDate.now() + offsetMs])); }
          static now() { return RealDate.now() + offsetMs; }
        }
        globalThis.Date = AcceptanceDate;
        globalThis.setAcceptanceDateOffset = days => { offsetMs = Number(days) * 86400000; };
      });
      const page = await context.newPage();
      const productionRequests = [];
      await page.route('https://programma-ai.sokratispoun.workers.dev/**', async route => {
        productionRequests.push(route.request().url());
        await route.abort('blockedbyclient');
      });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.addStyleTag({ content: '.firebase-emulator-warning{display:none!important;pointer-events:none!important}' });
      await page.locator('#emailAuthEmail').fill(email);
      await page.locator('#emailAuthPassword').fill(password);
      await page.locator('#emailSignInBtn').click();
      await page.locator('#appShell').waitFor({ state: 'visible', timeout: 30000 });
      await page.locator('[data-tab="training"]').click();
      await page.locator('#sequenceStatus').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#daypicker .sequence-number').count(), 4, 'four numbered legacy workouts should render');
      await page.locator('#sequenceStatus').getByText(/Cycle 2/).waitFor();
      const migrated = await readProfile(db);
      assert.equal(migrated.schemaVersion, 4);
      assert.equal(migrated.workoutSequence.length, 4);
      assert.equal(migrated.nextWorkout, 'lowerA');
      assert.equal(migrated.workoutSequence.find(row => row.workoutId === 'upperA').exercises[0].id, 'ua1');
      assert.deepEqual(migrated.targets, legacyProfile.targets);
      assert.equal(migrated.weightKg, 82);
      record('authenticated_legacy_migration_and_manual_targets', 'PASS');

      await page.locator('#sequenceManageSummary').click();
      await page.locator('#sequenceAddBtn').click();
      await page.locator('#sequenceWorkoutName').fill('Synthetic Extra');
      await page.locator('#sequenceAddExerciseBtn').click();
      assert.equal(await page.locator('#sequenceExerciseRows > div').count(), 1);
      await page.locator('#sequenceSaveBtn').click();
      let editedSequence = await waitForProfile(db, profile => profile.workoutSequence.length === 5);
      const addedWorkout = editedSequence.workoutSequence.find(row => row.workoutName === 'Synthetic Extra');
      assert.ok(addedWorkout);
      assert.equal(addedWorkout.exercises.length, 1);
      assert.ok(addedWorkout.exercises[0].id.startsWith('ex_'));
      await page.locator('#sequenceDeleteBtn').click();
      await clickModalOk(page);
      editedSequence = await waitForProfile(db, profile => profile.workoutSequence.length === 4);
      assert.equal(editedSequence.workoutSequence.some(row => row.workoutId === addedWorkout.workoutId), false);
      assert.equal(await page.locator('#daypicker [data-day]').count(), 4);
      record('sequence_editor_add_delete_and_canonical_exercise', 'PASS');

      const expectedWorkoutIndex = JSON.stringify(priorWorkoutIndex);
      const expectedWorkout = JSON.stringify(priorWorkout);
      const expectedFoodIndex = JSON.stringify(priorFoodIndex);
      const expectedFood = JSON.stringify(priorFood);
      await page.locator('#previewTemplateBtn').click();
      await page.locator('#templatePreviewModal').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#templatePreviewContent li').count(), 30, 'preview should show all 30 exercises');
      await page.locator('#applyTemplateCompleteBtn').click();
      await clickModalOk(page);
      await page.getByText('Program applied and verified.').waitFor({ timeout: 15000 });
      await clickModalOk(page);
      let applied = await readProfile(db);
      assert.deepEqual(applied.workoutSequence.map(row => row.exercises.length), [6, 8, 9, 7]);
      assert.equal(applied.workoutSequence.filter(row => row.isOptional).length, 1);
      assert.equal(applied.workoutSequence[3].isOptional, true);
      assert.deepEqual(applied.targets, { kcal: 2500, protein: 160, carbs: 285, fat: 80 });
      assert.equal(applied.nutritionMode, 'manual');
      assert.equal(applied.weightKg, 82);
      assert.equal((await userData.doc('workout-history-index').get()).data().value, expectedWorkoutIndex);
      assert.equal((await userData.doc(`workout-log:${priorDate}`).get()).data().value, expectedWorkout);
      assert.equal((await userData.doc('food-history-index').get()).data().value, expectedFoodIndex);
      assert.equal((await userData.doc(`food-log:${priorDate}`).get()).data().value, expectedFood);
      assert.equal((await userData.doc('program-template-backup-v1').get()).exists, true);
      record('template_preview_apply_and_history_preservation', 'PASS');

      const forbiddenReadDenied = await page.evaluate(async () => {
        try {
          await firebase.firestore().collection('users').doc('another-synthetic-user').collection('data').doc('profile').get();
          return false;
        } catch (error) { return error.code === 'permission-denied'; }
      });
      assert.equal(forbiddenReadDenied, true, 'Firestore rules must deny a signed-in non-admin user access to another uid');
      record('cross_account_firestore_access_denied', 'PASS');

      await page.locator('#sequenceStartBtn').click();
      await waitForProfile(db, profile => profile.activeWorkoutId === 'workout01');
      await completeVisibleWorkout(page);
      await page.waitForFunction(() => document.getElementById('sequenceStatus').textContent.includes('Cycle 1: 1/3'));
      let sequenceState = await waitForProfile(db, profile => profile.nextWorkout === 'workout02');
      assert.equal(sequenceState.nextWorkout, 'workout02');
      assert.equal(sequenceState.currentCycle, 1);
      await page.locator('#daypicker [data-day="workout04"]').click();
      await page.locator('#sequenceSkipBtn').click();
      await page.getByText('Skipped. Your cycle is ready for the next workout.').waitFor();
      await clickModalOk(page);
      sequenceState = await readProfile(db);
      assert.equal(sequenceState.nextWorkout, 'workout02', 'skipping the optional workout must not move or block the required cursor');

      await page.evaluate(() => setAcceptanceDateOffset(1));
      for (const [step, workoutId] of [['B', 'workout02'], ['C', 'workout03']]) {
        await page.locator(`#daypicker [data-day="${workoutId}"]`).click();
        await page.locator('#sequenceStartSelectedBtn').click();
        await waitForProfile(db, profile => profile.activeWorkoutId === workoutId);
        await completeVisibleWorkout(page);
        if (step === 'B') {
          await waitForProfile(db, profile => profile.nextWorkout === 'workout03');
          await page.evaluate(() => setAcceptanceDateOffset(2));
        } else {
          await waitForProfile(db, profile => profile.nextWorkout === 'workout01' && profile.currentCycle === 2);
        }
      }
      sequenceState = await readProfile(db);
      assert.equal(sequenceState.nextWorkout, 'workout01');
      assert.equal(sequenceState.currentCycle, 2, 'the cycle should wrap after the last required workout, regardless of date rollover');
      const completionCount = sequenceState.completionHistory.length;
      await page.evaluate(() => setAcceptanceDateOffset(3));
      await page.locator('#sequenceRepeatBtn').click();
      await waitForProfile(db, profile => profile.activeWorkoutId === 'workout03' && profile.activeWorkoutIsRepeat === true);
      await completeVisibleWorkout(page);
      sequenceState = await waitForProfile(db, profile => profile.completionHistory.length === completionCount + 1);
      assert.equal(sequenceState.currentCycle, 2, 'repeating the last workout must not advance the cycle a second time');
      assert.equal(sequenceState.nextWorkout, 'workout01');
      assert.equal(sequenceState.completionHistory.length, completionCount + 1);
      assert.equal(sequenceState.completionHistory.at(-1).isRepeat, true);
      record('start_complete_skip_cycle_repeat_and_date_rollover', 'PASS');

      const profileUpdateResult = await page.evaluate(() => applyProfileUpdate(JSON.stringify({ weightKg: 80 })));
      assert.equal(profileUpdateResult, true);
      applied = await readProfile(db);
      assert.equal(applied.weightKg, 80);
      assert.deepEqual(applied.targets, { kcal: 2500, protein: 160, carbs: 285, fat: 80 }, 'manual targets must survive profile recalculation');
      await page.locator('[data-tab="nutrition"]').click();
      await page.locator('#foodBudgetInput').fill('425');
      await page.locator('#dietaryNotesInput').fill('Synthetic no-shellfish preference');
      await page.locator('#saveNutritionPreferences').click();
      await page.getByText('Nutrition preferences saved and verified.').waitFor();
      applied = await readProfile(db);
      assert.equal(applied.foodBudget, 425);
      assert.equal(applied.dietaryNotes.includes('Synthetic no-shellfish preference'), true);

      const concurrentProfile = Object.assign({}, applied, { weightKg: 79 });
      await userData.doc('profile').set({ value: JSON.stringify(concurrentProfile) });
      const staleUpdateResult = await page.evaluate(() => applyProfileUpdate(JSON.stringify({ weightKg: 81 })));
      assert.equal(staleUpdateResult, false, 'a stale client must reject a concurrent profile edit');
      assert.equal((await readProfile(db)).weightKg, 79, 'a stale client must not overwrite the concurrent profile edit');
      record('concurrent_profile_edit_conflict_protection', 'PASS');

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#appShell').waitFor({ state: 'visible', timeout: 30000 });
      await page.addStyleTag({ content: '.firebase-emulator-warning{display:none!important;pointer-events:none!important}' });
      assert.equal((await readProfile(db)).targets.kcal, 2500);
      await page.locator('#profileBtn').click();
      await page.locator('#profileSignOutBtn').click();
      await page.locator('#signin-gate').waitFor({ state: 'visible' });
      await page.locator('#emailAuthEmail').fill(email);
      await page.locator('#emailAuthPassword').fill(password);
      await page.locator('#emailSignInBtn').click();
      await page.locator('#appShell').waitFor({ state: 'visible', timeout: 30000 });
      assert.equal((await readProfile(db)).targets.protein, 160);
      record('manual_nutrition_profile_update_refresh_logout_login', 'PASS');

      const historyBeforeRestore = JSON.parse((await userData.doc('profile').get()).data().value).completionHistory;
      await page.locator('[data-tab="training"]').click();
      await page.locator('#restorePreviousProgramBtn').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('#restorePreviousProgramBtn').click();
      await clickModalOk(page);
      await page.getByText('Previous program restored and verified.').waitFor({ timeout: 15000 });
      await clickModalOk(page);
      const restored = await readProfile(db);
      assert.equal(restored.weightKg, 79, 'rollback must preserve the newer body weight');
      assert.deepEqual(restored.targets, legacyProfile.targets);
      assert.deepEqual(restored.completionHistory, historyBeforeRestore, 'rollback must preserve workout sequence history recorded since apply');
      assert.equal((await userData.doc('workout-history-index').get()).data().value.includes(priorDate), true);
      assert.equal((await userData.doc(`workout-log:${priorDate}`).get()).data().value, expectedWorkout);
      record('program_restore_preserves_new_weight_and_all_history', 'PASS');

      assert.equal(productionRequests.filter(url => !url.endsWith('/capabilities')).length, 0, 'no production AI or account operation may be requested');
      const appWidth = await page.locator('#sequencePanel').evaluate(el => ({ width: el.getBoundingClientRect().width, viewport: innerWidth }));
      assert.ok(appWidth.width <= appWidth.viewport, 'sequence controls should fit the mobile viewport');
      record('mobile_layout_and_production_network_isolation', 'PASS');

      const profileBeforeOutage = (await userData.doc('profile').get()).data().value;
      const backupBeforeOutage = (await userData.doc('program-template-backup-v1').get()).data().value;
      await context.setOffline(true);
      await page.locator('#previewTemplateBtn').click();
      await page.locator('#templatePreviewModal').waitFor({ state: 'visible' });
      await page.locator('#applyTemplateCompleteBtn').click();
      await page.locator('#customModalOverlay:not(.hidden)').waitFor({ state: 'visible' });
      await page.locator('#modalOkBtn').click();
      await page.getByText('The program was not confirmed as saved. No success is being reported. Check your connection and try again.').waitFor({ timeout: 15000 });
      await clickModalOk(page);
      let offlineUpdateResult;
      try {
        offlineUpdateResult = await page.evaluate(() => applyProfileUpdate(JSON.stringify({ weightKg: 81 })));
      } finally {
        await context.setOffline(false);
      }
      assert.equal(offlineUpdateResult, false, 'offline profile updates must report failure');
      assert.equal((await userData.doc('profile').get()).data().value, profileBeforeOutage, 'offline writes must not partially change the profile');
      assert.equal((await userData.doc('program-template-backup-v1').get()).data().value, backupBeforeOutage, 'failed template apply must not replace the restore point');
      record('template_apply_and_profile_offline_failure_are_atomic', 'PASS');
      await context.close();
      report.result = 'PASS_WITH_EXTERNAL_GATES_NOT_RUN';
    } finally {
      if (browser) await browser.close();
      server.kill('SIGTERM');
    }
  } finally {
    await deleteApp(adminApp);
  }
}

main().catch(error => {
  report.result = 'FAIL';
  report.failure = { message: error.message, name: error.name };
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
}).finally(() => {
  report.finishedAt = new Date().toISOString();
  const reportDir = path.join(root, 'work');
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(path.join(reportDir, 'upgrade-verification.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`UPGRADE_ACCEPTANCE_REPORT_JSON=${JSON.stringify(report)}\n`);
});
