// Unit tests for the shared program engine (lib/app-core.js) used by the
// browser UI and by the Cloudflare Worker native tools.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AppCore = require('../lib/app-core.js');
const library = require('../lib/exercise-library.json');
const template = require('../program_templates/body-recomposition-v1.json');
const ctx = { library, templates: { [template.templateId]: template }, now: '2026-12-07T10:00:00.000Z' };

const legacyProfile = () => AppCore.migrateWorkoutSequence({
  weightKg: 84, goal: 'fat_loss', completionHistory: [{ workoutId: 'upperA', date: '2026-11-30' }],
  prs: { ua1: 60 }, measurements: [{ date: '2026-11-01', waist: 90 }]
}, [
  { workoutId: 'upperA', legacyKey: 'upperA', workoutName: 'Chest & Triceps', workoutOrder: 1, exercises: [{ id: 'ua1', name: 'Incline dumbbell press', cat: 'chest', sets: 3, reps: '8-10', rest: 75 }] },
  { workoutId: 'lowerA', legacyKey: 'lowerA', workoutName: 'Legs — Strength', workoutOrder: 2, exercises: [{ id: 'la1', name: 'Squat', cat: 'legs', sets: 4, reps: '6-8', rest: 120 }] }
]);
const applied = () => AppCore.applyCoachAction(legacyProfile(), 'applyProgramTemplate', { templateId: template.templateId }, ctx).profile;

test('legacy migration is idempotent and keeps history, PRs and measurements', () => {
  const once = legacyProfile();
  const twice = AppCore.migrateWorkoutSequence(once, []);
  assert.deepEqual(twice.workoutSequence, once.workoutSequence);
  assert.equal(once.schemaVersion, AppCore.WORKOUT_SCHEMA_VERSION);
  assert.deepEqual(once.prs, { ua1: 60 });
  assert.equal(once.completionHistory.length, 1);
  assert.equal(once.measurements.length, 1);
});

test('the four names from one account are not global: they are treated as auto titles derived from muscles', () => {
  const map = AppCore.workoutLabelMap(legacyProfile().workoutSequence);
  assert.equal(map.upperA.source, 'auto');
  assert.notEqual(map.upperA.en, 'Chest & Triceps');
  assert.equal(map.lowerA.source, 'auto');
  for (const id of ['upperA', 'lowerA']) {
    assert.ok(!/[Α-Ωα-ω]/.test(map[id].en), 'English title must not contain Greek: ' + map[id].en);
    assert.ok(/[Α-Ωα-ω]/.test(map[id].el), 'Greek title must be Greek: ' + map[id].el);
  }
});

test('different users get titles derived from their own sequence', () => {
  const a = AppCore.workoutLabelMap([{ workoutId: 'w1', workoutOrder: 1, exercises: [{ id: 'x', cat: 'chest', sets: 3 }, { id: 'y', cat: 'back', sets: 3 }] }]);
  const b = AppCore.workoutLabelMap([{ workoutId: 'w1', workoutOrder: 1, exercises: [{ id: 'x', cat: 'legs', sets: 4 }, { id: 'y', cat: 'core', sets: 3 }] }]);
  assert.equal(a.w1.en, 'Chest & Back');
  assert.equal(a.w1.el, 'Στήθος & Πλάτη');
  assert.equal(b.w1.en, 'Legs & Abs');
  assert.equal(b.w1.el, 'Πόδια & Κοιλιακοί');
});

test('template apply is deterministic: 4 workouts with 6/8/9/7 = 30 entries, canonical IDs, template titles', () => {
  const p = applied();
  assert.deepEqual(p.workoutSequence.map(w => w.exercises.length), [6, 8, 9, 7]);
  assert.equal(p.workoutSequence.reduce((n, w) => n + w.exercises.length, 0), 30);
  assert.deepEqual(p.workoutSequence.map(w => w.isOptional), [false, false, false, true]);
  const ids = new Set(library.exercises.map(e => e.id));
  for (const w of p.workoutSequence) for (const ex of w.exercises) assert.ok(ids.has(ex.id), 'non-canonical id ' + ex.id);
  const map = AppCore.workoutLabelMap(p.workoutSequence);
  assert.deepEqual(Object.values(map).map(l => l.en), ['Chest & Back', 'Legs & Abs', 'Biceps, Triceps & Shoulders', 'Upper Body, Abs & Conditioning']);
  assert.ok(Object.values(map).every(l => l.source === 'template'));
  for (const w of template.workouts) assert.deepEqual(AppCore.TEMPLATE_WORKOUT_LABELS[template.templateId][w.workoutId], w.labels);
  // History, PRs and personal data survive.
  assert.equal(p.weightKg, 84);
  assert.deepEqual(p.prs, { ua1: 60 });
  assert.equal(p.completionHistory.length, 1);
  assert.equal(p.programTemplateApplied.templateId, template.templateId);
  assert.equal(p.nextWorkout, 'workout01');
  // Deterministic: same input, same output.
  assert.deepEqual(applied(), p);
});

test('re-applying an active template writes nothing', () => {
  const res = AppCore.applyCoachAction(applied(), 'applyProgramTemplate', { templateId: template.templateId }, ctx);
  assert.equal(res.write, false);
  assert.equal(res.result.alreadyActive, true);
});

test('template titles do not leak to users who did not apply the template', () => {
  const map = AppCore.workoutLabelMap(legacyProfile().workoutSequence);
  assert.ok(Object.values(map).every(l => l.source !== 'template'));
});

test('renameWorkoutLabels changes only titles: IDs, order and exercises stay identical', () => {
  const before = applied();
  const res = AppCore.applyCoachAction(before, 'renameWorkoutLabels', { renames: [
    { workoutId: 'workout01', labels: { en: 'Chest & Triceps', el: 'Στήθος & Τρικέφαλοι' } },
    { workoutId: 'workout02', labels: { en: 'Legs — Strength', el: 'Πόδια — Δύναμη' } }
  ] }, ctx);
  assert.equal(res.write, true);
  const after = res.profile;
  assert.deepEqual(after.workoutSequence.map(w => [w.workoutId, w.workoutOrder, w.isOptional, w.exercises]), before.workoutSequence.map(w => [w.workoutId, w.workoutOrder, w.isOptional, w.exercises]));
  const map = AppCore.workoutLabelMap(after.workoutSequence);
  assert.equal(map.workout01.en, 'Chest & Triceps');
  assert.equal(map.workout01.el, 'Στήθος & Τρικέφαλοι');
  assert.equal(map.workout01.source, 'user');
  assert.equal(map.workout03.source, 'template');
  assert.throws(() => AppCore.applyCoachAction(before, 'renameWorkoutLabels', { renames: [{ workoutId: 'nope', labels: { en: 'X' } }] }, ctx), /workout_not_found/);
  const reset = AppCore.applyCoachAction(after, 'renameWorkoutLabels', { renames: [{ workoutId: 'workout01', reset: true }] }, ctx).profile;
  assert.equal(AppCore.workoutLabelMap(reset.workoutSequence).workout01.source, 'auto');
});

test('exercise actions edit only the targeted workout and keep dose on replace', () => {
  const p = applied();
  const w1 = p.workoutSequence[0];
  const target = w1.exercises[0];
  const present = new Set(w1.exercises.map(e => e.id));
  const swapIn = library.exercises.find(e => !e.retired && !present.has(e.id) && e.tracking !== 'cardio').id;
  const replaced = AppCore.applyCoachAction(p, 'replaceExercise', { workoutId: 'workout01', exerciseId: target.id, exercise: { exerciseId: swapIn } }, ctx);
  const nw1 = replaced.profile.workoutSequence[0];
  assert.equal(nw1.exercises[0].id, swapIn);
  assert.equal(nw1.exercises.length, w1.exercises.length);
  assert.throws(() => AppCore.applyCoachAction(p, 'replaceExercise', { workoutId: 'workout01', exerciseId: target.id, exercise: { exerciseId: w1.exercises[1].id } }, ctx), /exercise_already_in_workout/);
  assert.equal(nw1.exercises[0].sets, target.sets);
  assert.deepEqual(replaced.profile.workoutSequence.slice(1), p.workoutSequence.slice(1));
  const added = AppCore.applyCoachAction(p, 'addExercise', { workoutId: 'workout02', exercise: { name: 'Sled push', sets: 3, reps: '20 m', rest: 90 } }, ctx).profile;
  assert.equal(added.workoutSequence[1].exercises.length, 9);
  assert.match(added.workoutSequence[1].exercises[8].id, /^custom_/);
  const removed = AppCore.applyCoachAction(p, 'removeExercise', { workoutId: 'workout03', exerciseId: p.workoutSequence[2].exercises[0].id }, ctx).profile;
  assert.equal(removed.workoutSequence[2].exercises.length, 8);
  const params = AppCore.applyCoachAction(p, 'updateExerciseParameters', { workoutId: 'workout01', exerciseId: target.id, parameters: { sets: 5, rest: 75 } }, ctx).profile;
  assert.equal(params.workoutSequence[0].exercises[0].sets, 5);
  assert.equal(params.workoutSequence[0].exercises[0].rest, 75);
  assert.throws(() => AppCore.applyCoachAction(p, 'updateExerciseParameters', { workoutId: 'workout01', exerciseId: target.id, parameters: { sets: 0 } }, ctx), /invalid_exercise_dose/);
  assert.throws(() => AppCore.applyCoachAction(p, 'removeExercise', { workoutId: 'workout01', exerciseId: 'ex_nope' }, ctx), /exercise_not_found/);
});

test('workout structure actions keep IDs and validate input', () => {
  const p = applied();
  const created = AppCore.applyCoachAction(p, 'createWorkout', { titleEn: 'Mobility', titleEl: 'Κινητικότητα', isOptional: true, exercises: [{ exerciseId: 'ex_plank', sets: 3, reps: '30 s', rest: 45 }] }, ctx).profile;
  assert.equal(created.workoutSequence.length, 5);
  assert.equal(created.workoutSequence[4].workoutId, 'workout05');
  const reordered = AppCore.applyCoachAction(p, 'reorderWorkouts', { workoutIds: ['workout02', 'workout01', 'workout03', 'workout04'] }, ctx).profile;
  assert.deepEqual(reordered.workoutSequence.map(w => w.workoutId), ['workout02', 'workout01', 'workout03', 'workout04']);
  assert.deepEqual(reordered.workoutSequence.map(w => w.workoutOrder), [1, 2, 3, 4]);
  assert.throws(() => AppCore.applyCoachAction(p, 'reorderWorkouts', { workoutIds: ['workout01'] }, ctx), /reorder_must_list_every_workout_once/);
  const optional = AppCore.applyCoachAction(p, 'setWorkoutOptional', { workoutId: 'workout04', isOptional: false }, ctx).profile;
  assert.equal(optional.workoutSequence[3].isOptional, false);
  const deleted = AppCore.applyCoachAction(p, 'deleteWorkout', { workoutId: 'workout04' }, ctx).profile;
  assert.equal(deleted.workoutSequence.length, 3);
  assert.throws(() => AppCore.applyCoachAction(p, 'createWorkout', { workoutId: 'workout01' }, ctx), /duplicate_workout_id/);
  assert.throws(() => AppCore.applyCoachAction(p, 'unknownTool', {}, ctx), /unsupported_tool/);
});

test('nutrition actions validate bounds and never create a partial program', () => {
  const bare = { weightKg: 80, heightCm: 180, age: 30, sex: 'male', goal: 'fat_loss' };
  const res = AppCore.applyCoachAction(bare, 'updateNutritionTargets', { kcal: 2100, protein: 170 }, ctx);
  assert.equal(res.profile.targets.kcal, 2100);
  assert.equal(res.profile.nutritionMode, 'manual');
  assert.equal(res.profile.workoutSequence, undefined);
  assert.throws(() => AppCore.applyCoachAction(bare, 'updateNutritionTargets', { kcal: 300 }, ctx), /invalid_nutrition_target/);
  assert.throws(() => AppCore.applyCoachAction(bare, 'updateNutritionTargets', {}, ctx), /no_nutrition_target_given/);
  const meals = AppCore.applyCoachAction(applied(), 'updateMeal', { mealKey: 'breakfast', options: ['Oats', 'Eggs', 'Yogurt'] }, ctx).profile;
  assert.deepEqual(meals.customMeals.breakfast, ['Oats', 'Eggs', 'Yogurt']);
  assert.equal(meals.workoutSequence.length, 4);
  assert.throws(() => AppCore.applyCoachAction(bare, 'updateMeal', { mealKey: 'breakfast', options: ['Oats'] }, ctx), /meal_needs_3_to_10_options/);
  assert.throws(() => AppCore.applyCoachAction(bare, 'renameWorkoutLabels', { renames: [{ workoutId: 'a', labels: { en: 'A' } }] }, ctx), /program_not_migrated/);
});

test('read actions never write', () => {
  for (const name of AppCore.READ_ACTIONS) {
    const res = AppCore.applyCoachAction(applied(), name, {}, ctx);
    assert.equal(res.write, false, name);
    assert.equal(AppCore.isWriteAction(name), false, name);
  }
  assert.equal(AppCore.isWriteAction('renameWorkoutLabels'), true);
});

test('stored doses are shown as stored (preserveDose), legacy invalid doses are still repaired', () => {
  const kept = AppCore.repairSession([{ id: 'a', name: 'Press', cat: 'chest', sets: 3, reps: '8', rest: 75 }], { preserveDose: true });
  assert.equal(kept.exercises[0].rest, 75);
  const fixed = AppCore.repairSession([{ id: 'a', name: 'Press', cat: 'chest', sets: 'x', reps: '8' }], { preserveDose: true });
  assert.ok(fixed.exercises[0].sets >= 1);
});

test('no 5-exercise cap: a 9-exercise workout survives repair and migration', () => {
  const p = applied();
  const w3 = AppCore.repairSession(p.workoutSequence[2].exercises, { preserveDose: true });
  assert.equal(w3.exercises.length, 9);
});

test('every Worker tool has an engine implementation', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'anthropic-proxy.js'), 'utf8');
  const names = [...src.matchAll(/\{\s*name:\s*'([A-Za-z]+)',\s*description:/g)].map(m => m[1]);
  assert.ok(names.length >= 24, 'found ' + names.length + ' tools');
  for (const name of names) {
    try { AppCore.applyCoachAction(applied(), name, {}, ctx); }
    catch (err) { assert.ok(!/unsupported_tool/.test(err.message), name + ' unsupported'); }
  }
});

test('derived titles cover the common splits in English and Greek', () => {
  const ex = (cat, name) => ({ id: name, cat, name, sets: 3 });
  const cases = [
    ['Push', 'Ωθήσεις', [ex('chest', 'Bench press'), ex('chest', 'Incline press'), ex('shoulders', 'Overhead press'), ex('shoulders', 'Lateral raise'), ex('arms', 'Triceps pushdown'), ex('arms', 'Skull crusher')]],
    ['Pull', 'Έλξεις', [ex('back', 'Row'), ex('back', 'Lat pulldown'), ex('back', 'Pull up'), ex('arms', 'Biceps curl'), ex('arms', 'Hammer curl')]],
    ['Legs', 'Πόδια', [ex('legs', 'Squat'), ex('legs', 'Leg press'), ex('legs', 'Romanian deadlift'), ex('legs', 'Calf raise')]],
    ['Full Body', 'Ολόσωμη', [ex('legs', 'Squat'), ex('chest', 'Bench press'), ex('back', 'Row'), ex('shoulders', 'Overhead press')]],
    ['Chest & Triceps', 'Στήθος & Τρικέφαλοι', [ex('chest', 'Bench press'), ex('chest', 'Fly'), ex('chest', 'Incline press'), ex('arms', 'Triceps pushdown'), ex('arms', 'Skull crusher')]],
    ['Back & Shoulders', 'Πλάτη & Ώμοι', [ex('back', 'Row'), ex('back', 'Lat pulldown'), ex('back', 'Pull up'), ex('shoulders', 'Overhead press'), ex('shoulders', 'Lateral raise')]],
    ['Chest & Back', 'Στήθος & Πλάτη', [ex('chest', 'Bench press'), ex('chest', 'Fly'), ex('back', 'Row'), ex('back', 'Pulldown')]],
    ['Legs & Abs', 'Πόδια & Κοιλιακοί', [ex('legs', 'Squat'), ex('legs', 'Lunge'), ex('legs', 'Leg curl'), ex('core', 'Plank'), ex('core', 'Crunch')]]
  ];
  for (const [en, el, exercises] of cases) assert.deepEqual(AppCore.deriveWorkoutLabels({ exercises }), { en, el });
});

test('legacy Upper A / Lower A names are never shown when a muscle title exists', () => {
  const seq = ['Upper A', 'Lower A', 'Upper B', 'Lower B'].map((workoutName, i) => ({
    workoutId: ['upperA', 'lowerA', 'upperB', 'lowerB'][i], workoutName, workoutOrder: i + 1,
    exercises: i % 2 ? [{ id: 'l' + i, cat: 'legs', name: 'Squat', sets: 4 }] : [{ id: 'u' + i, cat: 'chest', name: 'Bench', sets: 3 }, { id: 'b' + i, cat: 'back', name: 'Row', sets: 3 }]
  }));
  const map = AppCore.workoutLabelMap(seq);
  for (const id of Object.keys(map)) {
    assert.equal(map[id].source, 'auto');
    assert.ok(!/^(Upper|Lower) [AB]$/.test(map[id].en), map[id].en);
  }
  assert.equal(map.upperA.en, 'Chest & Back A');
  assert.equal(map.upperA.el, 'Στήθος & Πλάτη Α');
});

test('titles never mix languages: a Greek stored title is not shown in English mode', () => {
  const ex = [{ id: 'a', cat: 'chest', name: 'Bench', sets: 3 }, { id: 'b', cat: 'back', name: 'Row', sets: 3 }];
  const legacyGreek = AppCore.workoutLabelMap([{ workoutId: 'w1', workoutOrder: 1, workoutName: 'Στήθος & Πλάτη', exercises: ex }]).w1;
  assert.equal(legacyGreek.en, 'Chest & Back');
  assert.equal(legacyGreek.el, 'Στήθος & Πλάτη');
  const userGreekBoth = AppCore.workoutLabelMap([{ workoutId: 'w1', workoutOrder: 1, labels: { en: 'Στήθος & Πλάτη', el: 'Στήθος & Πλάτη' }, labelSource: 'user', exercises: ex }]).w1;
  assert.deepEqual([userGreekBoth.en, userGreekBoth.el], ['Chest & Back', 'Στήθος & Πλάτη']);
  const englishOnly = AppCore.workoutLabelMap([{ workoutId: 'w1', workoutOrder: 1, workoutName: 'Chest Day', exercises: ex }]).w1;
  assert.deepEqual([englishOnly.en, englishOnly.el], ['Chest Day', 'Στήθος & Πλάτη']);
  // Rename with Greek in the English field keeps English derived; both wrong → rejected.
  const base = { workoutSequence: [{ workoutId: 'w1', workoutOrder: 1, exercises: ex }] };
  const renamed = AppCore.renameWorkoutLabels(base, [{ workoutId: 'w1', labels: { en: 'Στήθος', el: 'Στήθος' } }]).profile;
  assert.equal(AppCore.workoutLabelMap(renamed.workoutSequence).w1.en, 'Chest & Back');
  assert.throws(() => AppCore.renameWorkoutLabels(base, [{ workoutId: 'w1', labels: { en: 'Στήθος', el: 'Chest' } }]), /label_missing/);
});

test('every exercise a user can see has a dedicated image (catalog configured like the app)', () => {
  const Media = require('../lib/exercise-media.js');
  const hasMedia = ex => !!Media.exerciseMediaFor(ex, null);
  const offered = AppCore.offeredExercises(library);
  const pools = {
    gym: offered.map(rec => ({ id: rec.id, name: rec.name, cat: AppCore.exerciseCategoryFromRecord(rec), tracking: rec.tracking, sets: 3, reps: '10-12', rest: 60 })).filter(hasMedia),
    home: [{ id: 'hua1', name: { en: 'Push-ups', el: 'Κάμψεις' }, cat: 'chest', sets: 3, reps: '12', rest: 60 }, { id: 'hla6', name: { en: 'Plank + mountain climbers', el: 'Plank + mountain climbers' }, cat: 'core', sets: 3, reps: 'set', rest: 60 }]
  };
  AppCore.configureExerciseCatalog({ library, hasMedia, pools });
  try {
    assert.ok(offered.every(rec => !rec.retired && hasMedia({ id: rec.id, name: rec.name })), 'every offered library exercise has an image');
    assert.ok(!offered.some(rec => ['ex_cable_fly', 'ex_hanging_knee_raise', 'ex_moderate_cardio'].includes(rec.id)));
    // Template: 6/8/9/7, every entry with an image.
    const p = AppCore.applyCoachAction({}, 'applyProgramTemplate', { templateId: template.templateId }, ctx).profile;
    assert.deepEqual(p.workoutSequence.map(w => w.exercises.length), [6, 8, 9, 7]);
    assert.ok(p.workoutSequence.every(w => w.exercises.every(hasMedia)));
    // Stored retired / image-less exercises are swapped; other IDs and history stay.
    const stored = AppCore.migrateWorkoutSequence({ trainingLocation: 'gym', completionHistory: [{ workoutId: 'w1' }], workoutSequence: [
      { workoutId: 'w1', workoutOrder: 1, exercises: [
        { id: 'ex_barbell_bench_press', name: { en: 'Barbell Bench Press', el: 'x' }, cat: 'chest', sets: 4, reps: '6-8', rest: 120 },
        { id: 'ex_cable_fly', name: { en: 'Cable Fly', el: 'x' }, cat: 'chest', sets: 3, reps: '12-15', rest: 75 },
        { id: 'custom_goblet_squat', name: 'Goblet squat', cat: 'legs', sets: 3, reps: '10', rest: 90 },
        { id: 'ex_moderate_cardio', name: { en: 'Moderate Cardio', el: 'x' }, cat: 'cardio', tracking: 'cardio', sets: 1, reps: '20 min', rest: 0, durationSec: 1200 }
      ] }
    ] }, []);
    const ex = stored.workoutSequence[0].exercises;
    assert.deepEqual(ex.map(e => e.id), ['ex_barbell_bench_press', 'ex_machine_chest_press', 'ex_leg_press', 'ex_mountain_climber']);
    assert.deepEqual([ex[1].sets, ex[1].reps, ex[1].rest], [3, '12-15', 75], 'dose kept for a like-for-like swap');
    assert.deepEqual([ex[3].sets, ex[3].reps, ex[3].rest, ex[3].durationSec], [3, '40 s', 45, undefined], 'timed cardio gets the substitute dose');
    assert.ok(ex.every(hasMedia));
    assert.deepEqual(stored.completionHistory, [{ workoutId: 'w1' }]);
    assert.deepEqual(AppCore.migrateWorkoutSequence(stored, []).workoutSequence, stored.workoutSequence, 'idempotent');
    // Home users get home substitutes.
    const home = AppCore.migrateWorkoutSequence({ trainingLocation: 'home', workoutSequence: [{ workoutId: 'h1', workoutOrder: 1, exercises: [{ id: 'custom_squeeze', name: 'Isometric chest squeeze', cat: 'chest', sets: 3, reps: '10', rest: 60 }] }] }, []);
    assert.equal(home.workoutSequence[0].exercises[0].id, 'hua1');
    // New exercises from the AI or editor must have an image.
    const prog = AppCore.applyCoachAction({}, 'applyProgramTemplate', { templateId: template.templateId }, ctx).profile;
    assert.throws(() => AppCore.applyCoachAction(prog, 'addExercise', { workoutId: 'workout02', exercise: { name: 'Goblet squat' } }, ctx), /exercise_has_no_image:Goblet squat\. Use one of these exerciseIds: ex_/);
    const viaRetired = AppCore.applyCoachAction(prog, 'addExercise', { workoutId: 'workout03', exercise: { exerciseId: 'ex_cable_fly' } }, ctx).profile;
    assert.ok(viaRetired.workoutSequence[2].exercises.some(e => e.id === 'ex_machine_chest_press'), 'retired IDs resolve to their replacement');
    const climber = AppCore.applyCoachAction(prog, 'addExercise', { workoutId: 'workout02', exercise: { exerciseId: 'ex_mountain_climber' } }, ctx).profile.workoutSequence[1].exercises.at(-1);
    assert.deepEqual([climber.sets, climber.reps, climber.rest], [3, '40 s', 45]);
  } finally {
    AppCore.configureExerciseCatalog(null);
  }
});
