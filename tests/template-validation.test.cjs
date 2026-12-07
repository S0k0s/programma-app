const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const library = JSON.parse(fs.readFileSync(path.join(root,'lib/exercise-library.json'),'utf8'));
const template = JSON.parse(fs.readFileSync(path.join(root,'program_templates/body-recomposition-v1.json'),'utf8'));
const AppCore = require(path.join(root,'lib','app-core.js'));

test('exercise library has unique canonical IDs and valid tracking types',()=>{
  const ids = library.exercises.map(e=>e.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(library.exercises.every(e=>['repetitions','duration','cardio'].includes(e.tracking)));
});

test('body recomposition template has exactly 30 valid references',()=>{
  const ids = new Set(library.exercises.map(e=>e.id));
  const counts = template.workouts.map(w=>w.exercises.length);
  assert.deepEqual(counts,[6,8,9,7]);
  assert.equal(counts.reduce((a,b)=>a+b,0),30);
  assert.equal(template.workouts.filter(w=>w.isOptional).length,1);
  for(const w of template.workouts) for(const e of w.exercises) assert.ok(ids.has(e.id) || library.legacyTemplateIds[e.id],`unknown exercise ${e.id}`);
  assert.deepEqual(template.nutrition.targets,{kcal:2500,protein:160,carbs:285,fat:80});
});

test('runtime template validation canonicalizes legacy aliases for application',()=>{
  const result=AppCore.validateProgramTemplate(template,library);
  assert.equal(result.valid,true,result.errors.join(', '));
  assert.equal(result.workouts.length,4);
  assert.equal(result.workouts.reduce((n,w)=>n+w.exercises.length,0),30);
  assert.equal(result.workouts[0].exercises[0].id,'ex_barbell_bench_press');
  assert.equal(result.workouts[3].isOptional,true);
});

test('template validation rejects unknown IDs and malformed exercise dose',()=>{
  const invalid=JSON.parse(JSON.stringify(template));
  invalid.workouts[0].exercises[0].id='missing_exercise';
  invalid.workouts[0].exercises[1].sets=0;
  const result=AppCore.validateProgramTemplate(invalid,library);
  assert.equal(result.valid,false);
  assert.ok(result.errors.some(x=>x.startsWith('unknown_exercise:')));
  assert.ok(result.errors.some(x=>x.startsWith('invalid_sets:')));
});

test('template validation rejects duplicate workout IDs',()=>{
  const invalid=JSON.parse(JSON.stringify(template));
  invalid.workouts[1].workoutId=invalid.workouts[0].workoutId;
  const result=AppCore.validateProgramTemplate(invalid,library);
  assert.equal(result.valid,false);
  assert.ok(result.errors.includes('duplicate_or_missing_workout_id'));
});

test('sequence cursor skips optional workouts and advances the cycle only after the last required workout',()=>{
  const sequence=[
    {workoutId:'a',workoutOrder:1},
    {workoutId:'optional',workoutOrder:2,isOptional:true},
    {workoutId:'b',workoutOrder:3}
  ];
  assert.equal(AppCore.nextWorkout(sequence,null).workoutId,'a');
  assert.equal(AppCore.nextWorkout(sequence,'a').workoutId,'b');
  assert.deepEqual(AppCore.advanceWorkoutCursor(sequence,'a',1),{nextWorkout:'b',currentCycle:1,wrapped:false});
  assert.deepEqual(AppCore.advanceWorkoutCursor(sequence,'b',1),{nextWorkout:'a',currentCycle:2,wrapped:true});
});

test('legacy migration merges custom overrides without dropping default workouts or profile history',()=>{
  const defaults=[
    {workoutId:'upperA',legacyKey:'upperA',workoutName:'Upper A',workoutOrder:1,exercises:[{id:'ua1'}]},
    {workoutId:'lowerA',legacyKey:'lowerA',workoutName:'Lower A',workoutOrder:2,exercises:[{id:'la1'}]},
    {workoutId:'upperB',legacyKey:'upperB',workoutName:'Upper B',workoutOrder:3,exercises:[{id:'ub1'}]}
  ];
  const profile={weightKg:88,upperB:[{id:'custom_b'}],customDays:{upperA:[{id:'custom_a'}]},completionHistory:[{workoutId:'lowerA'}]};
  const migrated=AppCore.migrateWorkoutSequence(profile,defaults);
  assert.deepEqual(migrated.workoutSequence.map(w=>w.workoutId),['upperA','lowerA','upperB']);
  assert.equal(migrated.workoutSequence[0].exercises[0].id,'custom_a');
  assert.equal(migrated.workoutSequence[1].exercises[0].id,'la1');
  assert.equal(migrated.workoutSequence[2].exercises[0].id,'custom_b');
  assert.equal(migrated.weightKg,88);
  assert.equal(migrated.completionHistory[0].workoutId,'lowerA');
  assert.equal(migrated.schemaVersion,AppCore.WORKOUT_SCHEMA_VERSION);
  assert.equal(AppCore.WORKOUT_SCHEMA_VERSION,4);
  assert.deepEqual(migrated.workoutSequence.map(w=>w.labelSource),["auto","auto","auto"]);
});

test('timed cardio keeps one set and zero rest during normalization',()=>{
  const result=AppCore.repairSession([{id:'cardio',name:'Cardio',cat:'cardio',tracking:'cardio',sets:1,reps:'20 min',rest:0}],{});
  assert.equal(result.exercises.length,1);
  assert.equal(result.exercises[0].sets,1);
  assert.equal(result.exercises[0].rest,0);
});
