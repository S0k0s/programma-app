const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const library = JSON.parse(fs.readFileSync(path.join(root,'lib/exercise-library.json'),'utf8'));
const template = JSON.parse(fs.readFileSync(path.join(root,'program_templates/body-recomposition-v1.json'),'utf8'));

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
