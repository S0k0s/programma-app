// Exercise images: local PNG assets only. Shared by index.html and the
// regression tests. Loaded as a plain <script> (window.ExerciseMedia) or via require().
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExerciseMedia = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
// Image for every fixed catalog ID (48/48). Composite records use multi-panel
// images. AI Coach (custom_*) exercises get an image through the name-based
// matcher below (exerciseMediaFor), or keep the SVG fallback when no asset
// clearly shows the same movement.
const PILOT_EXERCISE_MEDIA = {
  ua1:{src:'assets/exercises/generated/ua1-corrected.png',start:'supine on the bench, bar above mid-chest',end:'bar touches lower-to-mid chest'},
  ua2:{src:'assets/exercises/generated/ua2-corrected.png',start:'hip hinge, dumbbell hanging below shoulder',end:'elbow drawn toward hip'},
  ua3:{src:'assets/exercises/generated/ex_lat_pulldown.png',start:'seated with arms extended overhead',end:'bar pulled to upper chest'},
  ua4:{src:'assets/exercises/generated/ua4-corrected.png',start:'seated, dumbbells beside shoulders',end:'dumbbells pressed overhead'},
  ua5:{src:'assets/exercises/generated/ua5-corrected.png',start:'elbows tucked, hands near lower chest',end:'elbows extended beside thighs'},
  ua6:{src:'assets/exercises/generated/ua6-corrected.png',start:'bar at thighs, elbows near sides',end:'bar raised toward lower chest'},
  la1:{src:'assets/exercises/generated/la1-corrected.png',start:'bar across upper back, standing',end:'controlled squat bottom'},
  la2:{src:'assets/exercises/pilot/07_barbell_romanian_deadlift.png',start:'bar against thighs, knees soft',end:'hip hinge with bar close to legs'},
  la3:{src:'assets/exercises/generated/ex_machine_leg_press.png',start:'knees bent with platform close',end:'legs extended without locking'},
  lb4:{src:'assets/exercises/pilot/08_barbell_hip_thrust.png',start:'upper back supported, bar across hips',end:'hips fully extended'},
  hla5:{src:'assets/exercises/pilot/09_step_calf_raise.png',start:'forefeet on step, heels lowered',end:'heels lifted high'},
  ub2:{src:'assets/exercises/generated/ex_dumbbell_bench_press.png',start:'dumbbells over chest on flat bench',end:'dumbbells lowered beside chest'},
  ub3:{src:'assets/exercises/generated/ex_seated_cable_row.png',start:'seated with arms extended',end:'handle pulled to lower ribs'},
  ub4:{src:'assets/exercises/generated/ex_dumbbell_lateral_raise.png',start:'dumbbells at sides',end:'arms raised to shoulder height'},
  ub5:{src:'assets/exercises/generated/ex_alternating_dumbbell_curl.png',start:'dumbbells at sides',end:'one dumbbell curled toward shoulder'},
  hla1:{src:'assets/exercises/generated/hla1.png',start:'standing with feet shoulder width',end:'hips lowered into squat'},
  hla2:{src:'assets/exercises/generated/hla2.png',start:'lying supine with knees bent',end:'hips lifted from floor'},
  la4:{src:'assets/exercises/generated/la4.png',start:'legs extended on seated curl machine',end:'heels pulled under the seat'},
  lb3:{src:'assets/exercises/generated/lb3.png',start:'knees bent on leg extension machine',end:'legs extended'},
  hla4:{src:'assets/exercises/generated/hla4.png',start:'standing upright',end:'one leg stepped back into a lunge'},
  hua1:{src:'assets/exercises/generated/hua1.png',start:'high plank with arms extended',end:'chest lowered then pressed up'},
  ub6:{src:'assets/exercises/generated/ub6.png',start:'bar above chest on bench',end:'bar lowered toward forehead then extended'},
  hua2:{src:'assets/exercises/generated/hua2.png',start:'band arms extended',end:'elbows pulled toward ribs'},
  hua3:{src:'assets/exercises/generated/hua3.png',start:'hanging from outdoor bar',end:'chest lifted toward bar'},
  hua4:{src:'assets/exercises/generated/hua4.png',start:'inverted V with arms extended',end:'head lowered between hands'},
  hua5:{src:'assets/exercises/generated/hua5.png',start:'hands on bench with legs extended',end:'elbows bent then arms straight'},
  hua6:{src:'assets/exercises/generated/hua6.png',start:'standing holding resistance band',end:'hands curled toward shoulders'},
  hub1:{src:'assets/exercises/generated/hub1.png',start:'wide grip hanging from outdoor bar',end:'upper chest toward bar'},
  hub2:{src:'assets/exercises/generated/hub2.png',start:'hands on bench in incline plank',end:'chest lowered then arms extended'},
  hub3:{src:'assets/exercises/generated/hub3.png',start:'band arms extended',end:'elbows pulled toward ribs'},
  hub4:{src:'assets/exercises/generated/hub4.png',start:'band at sides',end:'arms raised to shoulder height'},
  hub5:{src:'assets/exercises/generated/hub5.png',start:'band held with arms down',end:'one hand curled toward shoulder'},
  hub6:{src:'assets/exercises/generated/hub6.png',start:'hands on chair edge, legs extended',end:'elbows bent then arms straight'},
  lb2:{src:'assets/exercises/generated/lb2.png',start:'rear foot on bench with dumbbells',end:'front knee bent in split squat'},
  lb5:{src:'assets/exercises/generated/lb5.png',start:'heels lowered in calf machine',end:'heels raised high'},
  hlb1:{src:'assets/exercises/generated/hlb1.png',start:'standing on one leg',end:'torso hinged with free leg back'},
  hlb2:{src:'assets/exercises/generated/hlb2-jump.png',start:'deep squat, ready to jump',end:'airborne, then soft landing with bent knees'},
  hlb3:{src:'assets/exercises/generated/hlb3.png',start:'back against wall, standing',end:'knees bent at right angle'},
  hlb4:{src:'assets/exercises/generated/hlb4.png',start:'upper back supported with backpack across hips',end:'hips fully extended'},
  hlb5:{src:'assets/exercises/generated/hlb5.png',start:'standing on one foot, heel lowered',end:'heel raised high'},
  ub1:{src:'assets/exercises/generated/ub1.png',start:'assisted pull-up arms extended',end:'chest lifted toward bar'},
  hla6:{src:'assets/exercises/generated/hla6.png',start:'high plank position',end:'alternating knee drive'},
  hlb6:{src:'assets/exercises/generated/hlb6-composite.png',start:'bicycle crunch: supine, knees bent; side plank: on the forearm, hips down',end:'elbow toward opposite knee; side plank: hips lifted into a straight line'},
  la5:{src:'assets/exercises/generated/la5.png',start:'feet flat on floor',end:'heels raised high'},
  la6:{src:'assets/exercises/generated/la6.png',start:'plank and hanging raise start positions',end:'controlled core movement end positions'},
  lb1:{src:'assets/exercises/generated/lb1.png',start:'deadlift variation start',end:'standing lockout'},
  lb6:{src:'assets/exercises/generated/lb6.png',start:'cable crunch start',end:'flexed and oblique-focused finish'},
  hla3:{src:'assets/exercises/generated/ex_dumbbell_bulgarian_split_squat.png',start:'rear foot supported, standing split stance',end:'front knee bent in split squat'},
};

// Approved assets that no fixed catalog ID uses; only reachable through the
// name-based matcher for AI Coach exercises.
const EXTRA_EXERCISE_MEDIA = {
  front_plank:{src:'assets/exercises/pilot/10_front_plank.png',start:'forearms and knees on the mat',end:'straight-body forearm plank'},
  side_plank:{src:'assets/exercises/generated/ex_side_plank.png',start:'lying on the side, propped on the forearm',end:'hips lifted into a straight line'},
  sumo_deadlift:{src:'assets/exercises/generated/ex_sumo_deadlift.png',start:'wide stance, bar on the floor',end:'standing lockout'},
  lying_leg_curl:{src:'assets/exercises/generated/ex_lying_leg_curl_machine.png',start:'lying prone, legs extended',end:'heels curled toward glutes'},
  cable_crunch:{src:'assets/exercises/generated/ex_kneeling_cable_crunch.png',start:'kneeling, rope beside the head',end:'torso flexed toward the floor'},
  pull_up:{src:'assets/exercises/generated/ex_pull_up.png',start:'hanging with arms extended',end:'chin over the bar'},
  incline_dumbbell_press:{src:'assets/exercises/generated/ex_incline_dumbbell_press.png',start:'dumbbells beside the upper chest on an incline bench',end:'arms extended above the chest'},
  machine_chest_press:{src:'assets/exercises/generated/ex_machine_chest_press.png',start:'seated with handles beside the chest',end:'handles pressed forward'},
  reverse_crunch:{src:'assets/exercises/generated/ex_reverse_crunch.png',start:'lying supine with knees bent',end:'knees drawn toward the chest with pelvis curled'},
  reverse_pec_deck:{src:'assets/exercises/generated/ex_reverse_pec_deck.png',start:'seated facing the reverse pec deck',end:'arms opened backward'},
  incline_dumbbell_curl:{src:'assets/exercises/generated/ex_incline_dumbbell_curl.png',start:'seated on an incline bench with arms hanging',end:'dumbbells curled toward the shoulders'},
  hammer_curl:{src:'assets/exercises/generated/ex_hammer_curl.png',start:'standing with neutral-grip dumbbells',end:'dumbbells curled with neutral wrists'},
  overhead_cable_triceps_extension:{src:'assets/exercises/generated/ex_overhead_cable_triceps_extension.png',start:'rope behind the head with elbows bent',end:'arms extended overhead'},
  triceps_kickback:{src:'assets/exercises/generated/ex_triceps_kickback.png',start:'hinged forward with elbow bent',end:'arm extended behind the body'},
  hanging_leg_raise:{src:'assets/exercises/generated/ex_hanging_leg_raise.png',start:'dead hang from the bar with legs straight',end:'legs raised to hip height with abs braced'},
  mountain_climber:{src:'assets/exercises/generated/ex_mountain_climber.png',start:'high plank with arms straight',end:'one knee driven toward the chest'},
};
// Ordered: the first matching rule wins, so specific variants come before
// generic ones. A null target means "no asset shows this movement" and stops
// matching (SVG fallback) instead of showing a misleading picture.
// Names are lower-cased with Greek/Latin accents stripped before matching.
const EXERCISE_MEDIA_NAME_RULES = [
  [/moderate cardio|cardio|aerobic|αεροβ|treadmill/, null],
  [/cable fly|chest fly|pec fly|ανοιγματα/, null],
  [/reverse pec deck|rear delt fly|reverse fly/, 'x:reverse_pec_deck'],
  [/reverse crunch/, 'x:reverse_crunch'],
  [/machine chest press/, 'x:machine_chest_press'],
  [/incline dumbbell press/, 'x:incline_dumbbell_press'],
  [/incline dumbbell curl/, 'x:incline_dumbbell_curl'],
  [/hammer curl/, 'x:hammer_curl'],
  [/overhead cable triceps extension/, 'x:overhead_cable_triceps_extension'],
  [/triceps kickback/, 'x:triceps_kickback'],
  [/bicycle crunch/, 'hlb6'],
  [/side plank|πλαγια (πλανκ|σανιδα)/, 'x:side_plank'],
  [/mountain climber/, 'x:mountain_climber'],
  [/cable crunch/, 'x:cable_crunch'],
  [/hanging (leg|knee) raise|knee raise|αρσεις (γονατων|ποδιων) κρεμαστ/, 'x:hanging_leg_raise'],
  [/plank|πλανκ|σανιδα/, 'x:front_plank'],
  [/hip thrust.*(backpack|σακιδιο)|(backpack|σακιδιο).*hip thrust/, 'hlb4'],
  [/hip thrust/, 'lb4'],
  [/glute bridge|γεφυρα/, 'hla2'],
  [/single[- ]leg (rdl|romanian)/, 'hlb1'],
  [/stiff[- ]leg|romanian|\brdl\b/, 'la2'],
  [/sumo deadlift/, 'x:sumo_deadlift'],
  [/deadlift|αρση θανατου/, 'lb1'],
  [/single[- ]leg calf|γαμπ.*ενα ποδι/, 'hlb5'],
  [/(calf|γαμπ).*(machine|μηχανημα)/, 'lb5'],
  [/calf.*step|σκαλοπατι/, 'hla5'],
  [/calf|γαμπ/, 'la5'],
  [/leg press/, 'la3'],
  [/leg extension|εκτασεις ποδιων/, 'lb3'],
  [/(lying|prone) leg curl/, 'x:lying_leg_curl'],
  [/leg curl|hamstring curl/, 'la4'],
  [/nordic|wrist curl/, null],
  [/bulgarian/, 'lb2'],
  [/lunge|προβολ|πισωβημα/, 'hla4'],
  [/wall sit/, 'hlb3'],
  [/jump squat|squat jump/, 'hlb2'],
  [/(bodyweight|air) squat|καθισματα σωματικου/, 'hla1'],
  [/(barbell|back) squat|squat με μπαρα/, 'la1'],
  [/goblet|front squat|overhead squat|hack squat|smith|split squat/, null],
  [/squat|καθισματα/, 'hla1'],
  [/incline push[- ]?up/, 'hub2'],
  [/pike push[- ]?up/, 'hua4'],
  [/push[- ]?ups?\b|πιεσεις εδαφους|καμψεις/, 'hua1'],
  [/incline|decline|κεκλιμεν/, null],
  [/(dumbbell|\bdb\b|αλτηρ).*(bench )?press.*|.*(bench press|πιεσεις παγκου|ωθησεις παγκου).*(dumbbell|αλτηρ)/, 'db_press_check'],
  [/bench press|πιεσεις παγκου|παγκος με μπαρα/, 'ua1'],
  [/skull ?crusher/, 'ub6'],
  [/push[- ]?down|πιεσεις τρικεφαλων/, 'ua5'],
  [/(bench|παγκο).*dips?\b|\bdips?\b.*(bench|παγκο)/, 'hua5'],
  [/(chair|καρεκλα).*dips?\b|\bdips?\b.*(chair|καρεκλα)/, 'hub6'],
  [/(band|λαστιχο).*(lateral raise|πλαγιες ανυψωσεις)|(lateral raise|πλαγιες ανυψωσεις).*(band|λαστιχο)/, 'hub4'],
  [/lateral raise|πλαγιες ανυψωσεις/, 'ub4'],
  [/lat pull[- ]?down/, 'ua3'],
  [/assisted pull[- ]?up/, 'ub1'],
  [/wide[- ]grip.*pull[- ]?up|πλατια λαβη/, 'hub1'],
  [/park bar|μπαρα παρκου/, 'hua3'],
  [/pull[- ]?ups?\b|chin[- ]?ups?\b|ελξεις/, 'x:pull_up'],
  [/cable row|seated row/, 'ub3'],
  [/(band|λαστιχο).*row|row.*(band|λαστιχο)|κωπηλατ.*λαστιχο|λαστιχο.*κωπηλατ/, 'hua2'],
  [/(dumbbell|one[- ]arm|single[- ]arm).*row|κωπηλατ.*αλτηρ/, 'ua2'],
  [/ez[- ]?bar curl|barbell curl|curl με μπαρα|δικεφαλ.*(μπαρα|ez)/, 'ua6'],
  [/(band|λαστιχο).*curl|curl.*(band|λαστιχο)/, 'hub5'],
  [/\bcurl|δικεφαλ/, 'ub5'],
];
function normalizeExerciseName(name){
  const raw = typeof name === 'string' ? name : [name && name.en, name && name.el].filter(Boolean).join(' ');
  return String(raw || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
// Returns {src,start,end} or null. Fixed catalog IDs keep their own image
// unless the AI Coach reused the ID with a different name; anything else is
// matched by name against the rules above.
function exerciseMediaFor(ex, EX){
  if(!ex) return null;
  if(Object.prototype.hasOwnProperty.call(CANONICAL_EXERCISE_MEDIA, ex.id)) return mediaTarget(CANONICAL_EXERCISE_MEDIA[ex.id]);
  const catalog = EX || {};
  const fixed = Object.prototype.hasOwnProperty.call(catalog, ex.id) ? catalog[ex.id] : null;
  if(fixed && PILOT_EXERCISE_MEDIA[ex.id]){
    const sameName = typeof ex.name !== 'string' || ex.name === fixed.name.en || ex.name === fixed.name.el;
    if(sameName) return PILOT_EXERCISE_MEDIA[ex.id];
  }
  // Without the app's fixed catalog (the Worker), a built-in exercise ID with
  // a bilingual name is trusted as that exercise.
  if(!EX && PILOT_EXERCISE_MEDIA[ex.id] && ex.name && typeof ex.name === 'object') return PILOT_EXERCISE_MEDIA[ex.id];
  const n = normalizeExerciseName(ex.name);
  if(!n) return null;
  for(const [re, target] of EXERCISE_MEDIA_NAME_RULES){
    if(!re.test(n)) continue;
    if(target === null) return null;
    if(target === 'db_press_check'){
      // Dumbbell flat press only; a dumbbell shoulder/overhead press is a different movement.
      if(/shoulder|overhead|military|ωμων/.test(n)) return PILOT_EXERCISE_MEDIA.ua4;
      if(/bench|παγκου|chest|στηθ|\bdb press\b/.test(n)) return PILOT_EXERCISE_MEDIA.ub2;
      continue;
    }
    return mediaTarget(target);
  }
  return null;
}
// Canonical library exercises (lib/exercise-library.json) map by ID. null
// means no image shows this exact movement yet: the card keeps its icon
// instead of borrowing another exercise's picture.
const CANONICAL_EXERCISE_MEDIA = {
  ex_barbell_bench_press:'ua1', ex_incline_dumbbell_press:'x:incline_dumbbell_press', ex_cable_fly:null,
  ex_lat_pulldown:'ua3', ex_seated_cable_row:'ub3', ex_single_arm_dumbbell_row:'ua2',
  ex_leg_press:'la3', ex_romanian_deadlift:'la2', ex_leg_extension:'lb3', ex_leg_curl:'la4',
  ex_standing_calf_raise:'lb5', ex_cable_crunch:'x:cable_crunch', ex_hanging_knee_raise:null, ex_plank:'x:front_plank',
  ex_ez_bar_curl:'ua6', ex_incline_dumbbell_curl:'x:incline_dumbbell_curl', ex_hammer_curl:'x:hammer_curl',
  ex_rope_triceps_pushdown:'ua5', ex_overhead_cable_triceps_extension:'x:overhead_cable_triceps_extension', ex_triceps_kickback:'x:triceps_kickback',
  ex_dumbbell_shoulder_press:'ua4', ex_dumbbell_lateral_raise:'ub4', ex_reverse_pec_deck:'x:reverse_pec_deck',
  ex_machine_chest_press:'x:machine_chest_press', ex_reverse_crunch:'x:reverse_crunch', ex_moderate_cardio:null,
  // Retired exercises above stay null: migration swaps them for their
  // replacement, which has its own image.
  ex_hanging_leg_raise:'x:hanging_leg_raise', ex_mountain_climber:'x:mountain_climber',
};
function mediaTarget(target){
  if(!target) return null;
  return target.startsWith('x:') ? (EXTRA_EXERCISE_MEDIA[target.slice(2)] || null) : (PILOT_EXERCISE_MEDIA[target] || null);
}
return { PILOT_EXERCISE_MEDIA, EXTRA_EXERCISE_MEDIA, CANONICAL_EXERCISE_MEDIA, EXERCISE_MEDIA_NAME_RULES, normalizeExerciseName, exerciseMediaFor };
});
