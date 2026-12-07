// Pure helpers shared by the app, the Worker tests, and the regression suite.
// No DOM, no Firebase. Safe to load from a plain <script> or from Node.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AppCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ANDROID_PRODUCT_IDS = ['pro_monthly', 'pro_annual'];
  const WEB_STRIPE_CHECKOUT_ENABLED = false;
  const FREE_MONTHLY_MESSAGE_ALLOWANCE = 8;
  const SHELL_STORAGE_KEY = 'aicoach-native-shell';
  const REVIEW_MIN_WORKOUTS = 4;
  const REVIEW_COOLDOWN_DAYS = 120;
  const COMMON_PASSWORDS = new Set([
    'password', 'password1', '12345678', '123456789', '1234567890', 'qwertyui',
    'qwerty123', 'letmein1', 'football', 'iloveyou', 'admin123', 'aicoach1',
    'abcd1234', 'welcome1', 'passw0rd', '11111111', '00000000'
  ]);

  const ANALYTICS_EVENTS = [
    'sign_up', 'onboarding_complete', 'first_workout_logged',
    'paywall_view', 'purchase_start', 'purchase_success', 'restore'
  ];

  function detectShell(input) {
    const src = input || {};
    const stored = src.storedShell || '';
    if (stored === 'ios' || stored === 'android') return stored;
    const platform = src.capacitorPlatform || '';
    if (platform === 'ios') return 'ios';
    if (platform === 'android') return 'android';
    const referrer = src.referrer || '';
    if (referrer.indexOf('android-app://') === 0) return 'android';
    if (src.hasDigitalGoods) return 'android';
    return 'web';
  }

  // Store billing only inside the native shells. The public web checkout
  // stays off unless WEB_STRIPE_CHECKOUT_ENABLED is flipped on purpose.
  function shouldShowExternalCheckout(shell, webEnabled) {
    if (shell === 'ios' || shell === 'android') return false;
    return webEnabled === undefined ? WEB_STRIPE_CHECKOUT_ENABLED : !!webEnabled;
  }

  function androidProductAllowed(productId) {
    return ANDROID_PRODUCT_IDS.indexOf(productId) !== -1;
  }

  function normalizeAndroidPurchases(body) {
    const out = [];
    const seen = {};
    const list = body && Array.isArray(body.purchases) ? body.purchases : [];
    list.forEach(function (item) {
      if (!item || typeof item.token !== 'string') return;
      const token = item.token;
      if (!token || token.length > 2000 || !androidProductAllowed(item.productId)) return;
      const key = item.productId + ':' + token;
      if (seen[key]) return;
      seen[key] = true;
      out.push({ token: token, productId: item.productId });
    });
    const legacy = body && Array.isArray(body.purchaseTokens) ? body.purchaseTokens : [];
    legacy.forEach(function (token) {
      if (typeof token !== 'string' || !token || token.length > 2000) return;
      const key = 'pro_monthly:' + token;
      if (seen[key]) return;
      seen[key] = true;
      out.push({ token: token, productId: 'pro_monthly' });
    });
    return out.slice(0, 5);
  }

  function passwordAssessment(password) {
    const value = String(password || '');
    let score = 0;
    if (value.length >= 8) score += 1;
    if (value.length >= 12) score += 1;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
    if (/[0-9]/.test(value)) score += 1;
    if (/[^A-Za-z0-9]/.test(value)) score += 1;
    const level = score >= 4 ? 'strong' : (score >= 2 ? 'ok' : 'weak');
    return { level: level, score: score };
  }

  function passwordStrengthError(password) {
    const value = String(password || '');
    if (value.length < 8) return 'too_short';
    if (value.length > 200) return 'too_long';
    if (COMMON_PASSWORDS.has(value.toLowerCase())) return 'too_common';
    return null;
  }

  function parseIsoDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return null;
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }

  function formatIsoDate(date) {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function addIsoDays(iso, days) {
    const date = parseIsoDate(iso);
    if (!date) return iso;
    date.setUTCDate(date.getUTCDate() + days);
    return formatIsoDate(date);
  }

  function daysBetween(earlierIso, laterIso) {
    const a = parseIsoDate(earlierIso);
    const b = parseIsoDate(laterIso);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function workoutStreak(dateKeys, todayIso) {
    const set = {};
    (dateKeys || []).forEach(function (key) { if (key) set[key] = true; });
    let cursor = todayIso;
    if (!set[cursor]) {
      cursor = addIsoDays(todayIso, -1);
      if (!set[cursor]) return 0;
    }
    let count = 0;
    while (set[cursor] && count < 4000) {
      count += 1;
      cursor = addIsoDays(cursor, -1);
    }
    return count;
  }

  function weekStartIso(todayIso) {
    const date = parseIsoDate(todayIso);
    if (!date) return todayIso;
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - mondayOffset);
    return formatIsoDate(date);
  }

  function weeklyWorkoutCount(dateKeys, todayIso) {
    const start = weekStartIso(todayIso);
    const end = addIsoDays(start, 6);
    const seen = {};
    let count = 0;
    (dateKeys || []).forEach(function (key) {
      if (!key || seen[key]) return;
      if (key >= start && key <= end) { seen[key] = true; count += 1; }
    });
    return count;
  }

  function shouldPromptForReview(completedCount, lastPromptIso, todayIso) {
    if ((completedCount || 0) < REVIEW_MIN_WORKOUTS) return false;
    if (!lastPromptIso) return true;
    return daysBetween(lastPromptIso, todayIso) >= REVIEW_COOLDOWN_DAYS;
  }

  function dayKind(dayKey) {
    const key = String(dayKey || '').toLowerCase();
    if (key.indexOf('full') === 0) return 'full';
    if (key.indexOf('upper') === 0) return 'upper';
    if (key.indexOf('lower') === 0) return 'lower';
    if (key.indexOf('push') === 0) return 'push';
    if (key.indexOf('pull') === 0) return 'pull';
    if (key.indexOf('leg') === 0) return 'legs';
    return 'unknown';
  }

  const ALLOWED_CATS = {
    full: ['chest', 'back', 'shoulders', 'arms', 'legs', 'core'],
    upper: ['chest', 'back', 'shoulders', 'arms', 'core'],
    lower: ['legs', 'core'],
    push: ['chest', 'shoulders', 'arms', 'core'],
    pull: ['back', 'arms', 'core'],
    legs: ['legs', 'core'],
    unknown: ['chest', 'back', 'shoulders', 'arms', 'legs', 'core']
  };

  function sessionMax(profile) {
    // Exercise count is user/program data, not a safety invariant.  Keep a
    // generous defensive ceiling against malformed payloads, but never
    // silently discard valid exercises from a requested workout.
    return 20;
  }

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function normalizeDose(ex) {
    const cat = ex.cat || 'core';
    const timed = ex.tracking === 'duration' || ex.tracking === 'cardio';
    const cardio = cat === 'cardio' || ex.tracking === 'cardio';
    const compound = cat === 'chest' || cat === 'back' || cat === 'legs';
    const sets = clamp(Number(ex.sets) || 3, timed ? 1 : 2, 5);
    if (cardio) return Object.assign({}, ex, { sets: sets, rest: 0 });
    let rest = Number(ex.rest) || (compound ? 120 : 60);
    rest = compound ? clamp(rest, 90, 180) : clamp(rest, 45, 90);
    return Object.assign({}, ex, { sets: sets, rest: rest });
  }

  function fillMissingDose(ex) {
    const out = Object.assign({}, ex);
    const sets = Number(out.sets);
    if (!Number.isFinite(sets) || sets < 1) out.sets = 3;
    const rest = Number(out.rest);
    if (out.rest === undefined || out.rest === null || out.rest === '' || !Number.isFinite(rest) || rest < 0) {
      const cat = out.cat || 'core';
      out.rest = (cat === 'cardio' || out.tracking === 'cardio') ? 0 : ((cat === 'chest' || cat === 'back' || cat === 'legs') ? 120 : 60);
    }
    return out;
  }

  function hasCat(list, cat) {
    return list.some(function (ex) { return ex.cat === cat; });
  }

  function repairSession(exercises, options) {
    const opts = options || {};
    const kind = opts.kind || dayKind(opts.dayKey);
    const max = opts.max || sessionMax(opts);
    const allowed = ALLOWED_CATS[kind] || ALLOWED_CATS.unknown;
    const issues = [];
    const original = (exercises || []).map(function (ex) { return Object.assign({}, ex); });
    if (original.length > max) issues.push('too_many_exercises');
    // Preserve all valid exercise records. Category pairing is advisory only;
    // removing records here destroys an explicit user program.
    let list = original.slice();
    if (original.some(function (ex) { return allowed.indexOf(ex.cat) === -1; })) issues.push('forbidden_pairing_warning');
    if (kind !== 'full' && hasCat(list, 'chest') && hasCat(list, 'legs')) {
      // Keep the user's requested exercises intact; expose the pairing as a
      // warning for the UI/coach instead of silently deleting a muscle group.
      issues.push('chest_and_legs_warning');
    }
    // A stored program is user data: its doses are displayed exactly as saved
    // (only missing/invalid values get defaults). Clamping is reserved for
    // generated default templates.
    list = list.map(opts.preserveDose ? fillMissingDose : normalizeDose);
    if (kind === 'full' && !opts.preserveDose) list = orderFullBody(list);
    // Do not truncate user-specified sessions. `max` is retained only for
    // callers that explicitly request a hard defensive limit.
    if (opts.max && list.length > max) list = list.slice(0, max);
    if (kind === 'full') {
      if (!hasCat(list, 'legs')) issues.push('missing_legs');
      if (!hasCat(list, 'chest') && !hasCat(list, 'back')) issues.push('missing_upper');
    } else if (kind === 'upper' || kind === 'push' || kind === 'pull') {
      if (!hasCat(list, 'chest') && !hasCat(list, 'back') && !hasCat(list, 'shoulders')) issues.push('missing_upper');
    } else if (kind === 'lower' || kind === 'legs') {
      if (!hasCat(list, 'legs')) issues.push('missing_legs');
    }
    if (list.length > 20) issues.push('over_defensive_cap');
    return {
      exercises: list,
      issues: issues,
      changed: list.map(function (ex) { return ex.id; }).join('|') !== original.map(function (ex) { return ex.id; }).join('|')
        || list.some(function (ex, i) { return !original[i] || original[i].sets !== ex.sets || original[i].rest !== ex.rest; })
    };
  }

  function orderFullBody(list) {
    const legs = list.filter(function (ex) { return ex.cat === 'legs'; })[0];
    const upper = list.filter(function (ex) { return ex.cat === 'chest' || ex.cat === 'back'; })[0];
    const picked = {};
    const ordered = [];
    [legs, upper].forEach(function (ex) {
      if (ex && !picked[ex.id]) { picked[ex.id] = true; ordered.push(ex); }
    });
    list.forEach(function (ex) {
      if (!picked[ex.id]) { picked[ex.id] = true; ordered.push(ex); }
    });
    return ordered;
  }

  function weeklyVolume(days) {
    const vol = { chest: 0, back: 0, shoulders: 0, arms: 0, legs: 0, core: 0 };
    const map = days || {};
    Object.keys(map).forEach(function (key) {
      const day = map[key] || {};
      (day.exercises || []).forEach(function (ex) {
        if (!Object.prototype.hasOwnProperty.call(vol, ex.cat)) return;
        vol[ex.cat] += Number(ex.sets) || 0;
      });
    });
    return vol;
  }

  function volumeIssues(vol) {
    const issues = [];
    Object.keys(vol || {}).forEach(function (muscle) {
      if (vol[muscle] > 22) issues.push({ muscle: muscle, sets: vol[muscle], problem: 'too_high' });
    });
    return issues;
  }

  const PROTEIN_PER_KG = { fat_loss: 2.0, recomp: 1.8, muscle_gain: 1.8, maintenance: 1.6 };

  function computeNutritionTargets(p) {
    const sex = p && p.sex === 'female' ? 'female' : 'male';
    const weight = Number(p && p.weightKg) || 0;
    const height = Number(p && p.heightCm) || 0;
    const age = Number(p && p.age) || 0;
    const bmr = sex === 'female'
      ? (10 * weight + 6.25 * height - 5 * age - 161)
      : (10 * weight + 6.25 * height - 5 * age + 5);
    const activityMul = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 }[p && p.activityLevel] || 1.375;
    const tdee = bmr * activityMul;
    const goal = (p && p.goal) || 'maintenance';
    let kcal = tdee;
    if (goal === 'fat_loss') kcal -= Math.min(500, tdee * 0.2);
    else if (goal === 'recomp') kcal -= Math.min(250, tdee * 0.1);
    else if (goal === 'muscle_gain') kcal += Math.min(300, tdee * 0.1);
    const floor = sex === 'female' ? 1400 : 1600;
    kcal = Math.max(floor, Math.round(kcal / 10) * 10);
    const perKg = PROTEIN_PER_KG[goal] || 1.8;
    let protein = Math.round(perKg * weight);
    const proteinLo = Math.round(1.6 * weight);
    const proteinHi = Math.round(2.2 * weight);
    protein = clamp(protein, proteinLo, proteinHi);
    let fat = Math.round((kcal * 0.25) / 9);
    const fatLo = Math.round((kcal * 0.2) / 9);
    const fatHi = Math.round((kcal * 0.35) / 9);
    fat = clamp(fat, fatLo, fatHi);
    let carbs = Math.round((kcal - protein * 4 - fat * 9) / 4);
    if (carbs < 0) {
      fat = Math.max(fatLo, fat + Math.floor(carbs * 4 / 9));
      carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
    }
    return {
      kcal: kcal,
      protein: protein,
      fat: fat,
      carbs: carbs,
      floor: floor,
      tdee: Math.round(tdee),
      proteinPerKg: weight ? Math.round((protein / weight) * 100) / 100 : perKg
    };
  }

  function clampNutritionTargets(targets, profile) {
    const next = Object.assign({}, targets || {});
    const weight = Number(profile && profile.weightKg) || 0;
    if (weight >= 30 && next.protein !== undefined) {
      const lo = Math.round(1.6 * weight);
      const hi = Math.round(2.2 * weight);
      const protein = Number(next.protein);
      if (!isNaN(protein)) next.protein = clamp(Math.round(protein), lo, hi);
    }
    const sex = profile && profile.sex === 'female' ? 'female' : 'male';
    const floor = sex === 'female' ? 1400 : 1600;
    if (next.kcal !== undefined) {
      const kcal = Number(next.kcal);
      if (!isNaN(kcal)) next.kcal = clamp(Math.round(kcal), floor, 6000);
    }
    return next;
  }

  function progressShareText(lang, name, streak, done, target) {
    const who = name ? name : (lang === 'el' ? 'Εγώ' : 'I');
    if (lang === 'el') {
      return who + ' στο AI Coach: σειρά ' + streak + ' ημερών, ' + done + '/' + target + ' προπονήσεις αυτή την εβδομάδα.';
    }
    return who + ' on AI Coach: ' + streak + '-day streak, ' + done + '/' + target + ' workouts this week.';
  }

  function migrateWorkoutSequence(profile, defaults) {
    const p = Object.assign({}, profile || {});
    const hasSequence = Array.isArray(p.workoutSequence) && p.workoutSequence.length > 0;
    if (hasSequence) {
      p.workoutSequence = p.workoutSequence.map(function (w, i) {
        return Object.assign({}, w, {
          workoutId: String(w.workoutId || ('workout' + (i + 1))),
          workoutName: String(w.workoutName || ('Workout ' + (i + 1))),
          workoutOrder: Number(w.workoutOrder) || i + 1,
          exercises: Array.isArray(w.exercises) ? w.exercises.map(function (ex) { return Object.assign({}, ex); }) : [],
          isOptional: w.isOptional === true
        });
      });
    } else {
      const customDays = p.customDays && typeof p.customDays === 'object' ? p.customDays : {};
      const source = Array.isArray(defaults) ? defaults : [];
      const seen = Object.create(null);
      p.workoutSequence = source.map(function (w, i) {
        const id = String(w.workoutId || ('workout' + (i + 1)));
        seen[id] = true;
        const legacy = customDays[id] || customDays[w.legacyKey] || p[id] || p[w.legacyKey];
        const exercises = Array.isArray(legacy) ? legacy : (legacy && Array.isArray(legacy.exercises) ? legacy.exercises : w.exercises);
        return Object.assign({}, w, {
          workoutId: id,
          workoutName: String(w.workoutName || ('Workout ' + (i + 1))),
          workoutOrder: Number(w.workoutOrder) || i + 1,
          exercises: Array.isArray(exercises) ? exercises.map(function (ex) { return Object.assign({}, ex); }) : [],
          isOptional: w.isOptional === true
        });
      });
      // Older AI updates stored only changed days in customDays. Keep those
      // records as their own sequence entries when they are not represented
      // in the selected split instead of dropping user-authored exercises.
      Object.keys(customDays).forEach(function (key) {
        if (seen[key]) return;
        const rows = Array.isArray(customDays[key]) ? customDays[key] : [];
        p.workoutSequence.push({ workoutId: key, workoutName: key, workoutOrder: p.workoutSequence.length + 1, exercises: rows.map(function (ex) { return Object.assign({}, ex); }), isOptional: false });
      });
    }
    p.workoutSequence = p.workoutSequence.map(function (w) {
      const exercises = ensureExerciseImages(w.exercises, p);
      return normalizeWorkoutLabelSource(exercises === w.exercises ? w : Object.assign({}, w, { exercises: exercises }), p);
    });
    p.lastCompletedWorkout = p.lastCompletedWorkout || null;
    const required = p.workoutSequence.filter(function (w) { return !w.isOptional; });
    const cursorExists = required.some(function (w) { return w.workoutId === p.nextWorkout; });
    p.nextWorkout = cursorExists ? p.nextWorkout : ((required[0] && required[0].workoutId) || null);
    p.currentCycle = Math.max(1, Number(p.currentCycle) || 1);
    p.completionHistory = Array.isArray(p.completionHistory) ? p.completionHistory.slice(-500) : [];
    p.workoutSequenceVersion = 1;
    p.schemaVersion = Math.max(WORKOUT_SCHEMA_VERSION, Number(p.schemaVersion) || 0);
    return p;
  }

  // ---------- Workout labels (per user, derived from the stored program) ----------
  // Schema 4 adds display labels. A workout title is display-only data: it
  // never changes workoutId or exercises. Precedence:
  //   labels {en, el} written by the user/AI rename or by an applied template
  //   > a legacy custom single-language workoutName
  //   > a title derived from this workout's own exercises (muscle groups).
  const WORKOUT_SCHEMA_VERSION = 4;
  const MUSCLE_LABELS = {
    chest: { en: 'Chest', el: 'Στήθος' },
    back: { en: 'Back', el: 'Πλάτη' },
    shoulders: { en: 'Shoulders', el: 'Ώμοι' },
    biceps: { en: 'Biceps', el: 'Δικέφαλοι' },
    triceps: { en: 'Triceps', el: 'Τρικέφαλοι' },
    arms: { en: 'Arms', el: 'Χέρια' },
    legs: { en: 'Legs', el: 'Πόδια' },
    core: { en: 'Abs', el: 'Κοιλιακοί' },
    cardio: { en: 'Cardio', el: 'Αερόβια' },
    '@full': { en: 'Full Body', el: 'Ολόσωμη' },
    '@upper': { en: 'Upper Body', el: 'Άνω σώμα' },
    '@push': { en: 'Push', el: 'Ωθήσεις' },
    '@pull': { en: 'Pull', el: 'Έλξεις' },
    '@workout': { en: 'Workout', el: 'Προπόνηση' }
  };
  const UPPER_GROUPS = ['chest', 'back', 'biceps', 'triceps', 'shoulders', 'arms'];
  const LETTERS = { en: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], el: ['Α', 'Β', 'Γ', 'Δ', 'Ε', 'Ζ', 'Η', 'Θ'] };
  // Built-in template titles. They are written into a user's own sequence
  // only when that user applies the template.
  const TEMPLATE_WORKOUT_LABELS = {
    'body-recomposition-v1': {
      workout01: { en: 'Chest & Back', el: 'Στήθος & Πλάτη' },
      workout02: { en: 'Legs & Abs', el: 'Πόδια & Κοιλιακοί' },
      workout03: { en: 'Biceps, Triceps & Shoulders', el: 'Δικέφαλοι, Τρικέφαλοι & Ώμοι' },
      workout04: { en: 'Upper Body, Abs & Conditioning', el: 'Άνω σώμα, Κοιλιακοί & Αντοχή' }
    }
  };
  // Names that earlier app versions generated for everyone. They are not a
  // user's choice, so the title is derived from the workout's exercises.
  const GENERIC_WORKOUT_NAMES = [
    'chest & triceps', 'legs — strength', 'legs - strength', 'back & shoulders', 'legs — volume', 'legs - volume'
  ];

  function plainText(value) {
    return String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  }

  function exerciseNameText(name) {
    if (typeof name === 'string') return name;
    return [name && name.en, name && name.el].filter(Boolean).join(' ');
  }

  function isGenericWorkoutName(name, workoutId) {
    const n = plainText(name);
    if (!n) return true;
    if (n === plainText(workoutId)) return true;
    if (/^(workout|προπονηση)\s*\d+$/.test(n)) return true;
    if (/^(upper|lower|full body|push|pull|legs)\s*[a-f]$/.test(n)) return true;
    if (/^(πανω σωμα|κατω σωμα|ανω σωμα|ολοσωμη|ποδια)\s*[a-fαβγδεζ]$/.test(n)) return true;
    return GENERIC_WORKOUT_NAMES.indexOf(n) !== -1;
  }

  function hasGreekScript(text) { return /[\u0370-\u03ff\u1f00-\u1fff]/.test(String(text || '')); }
  function hasLatinScript(text) { return /[A-Za-z]/.test(String(text || '')); }

  function cleanLabel(value) {
    return String(value == null ? '' : value).replace(/[<>\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  }

  function normalizeWorkoutLabelSource(workout, profile) {
    const w = Object.assign({}, workout);
    const hasLabels = w.labels && typeof w.labels === 'object' && (cleanLabel(w.labels.en) || cleanLabel(w.labels.el));
    if (hasLabels) {
      w.labels = { en: cleanLabel(w.labels.en), el: cleanLabel(w.labels.el) };
      if (['user', 'template'].indexOf(w.labelSource) === -1) w.labelSource = 'user';
      return w;
    }
    delete w.labels;
    const applied = profile && profile.programTemplateApplied;
    const templateLabels = applied && TEMPLATE_WORKOUT_LABELS[applied.templateId];
    const tpl = templateLabels && templateLabels[w.workoutId];
    if (tpl && applied.training !== false) {
      const n = plainText(w.workoutName);
      if (n === plainText(tpl.en) || n === plainText(tpl.el)) {
        w.labels = { en: tpl.en, el: tpl.el };
        w.labelSource = 'template';
        return w;
      }
    }
    if (w.labelSource === 'auto' || w.labelSource === 'custom') return w;
    w.labelSource = isGenericWorkoutName(w.workoutName, w.workoutId) ? 'auto' : 'custom';
    return w;
  }

  function muscleGroupOf(ex) {
    const n = plainText(exerciseNameText(ex && ex.name));
    const cat = String((ex && ex.cat) || '').toLowerCase();
    if (cat === 'cardio' || (ex && ex.tracking === 'cardio') || /\bcardio\b|treadmill|elliptical|cycling|\bbike\b|αεροβ/.test(n)) return 'cardio';
    if (cat === 'arms' || (!cat && /curl|tricep|push ?down|skull|kickback|δικεφαλ|τρικεφαλ/.test(n))) {
      if (/tricep|push ?down|skull|kickback|\bdips?\b|extension|τρικεφαλ/.test(n)) return 'triceps';
      if (/curl|bicep|δικεφαλ|σφυρια/.test(n)) return 'biceps';
      return 'arms';
    }
    if (['chest', 'back', 'shoulders', 'legs', 'core'].indexOf(cat) !== -1) return cat;
    if (/squat|lunge|\bleg\b|calf|deadlift|glute|hip thrust|hamstring|ποδι|γαμπ|καθισματα/.test(n)) return 'legs';
    if (/bench|chest|\bfly\b|push ?up|στηθ|παγκ/.test(n)) return 'chest';
    if (/\brow\b|pull ?down|pull ?up|chin ?up|\blat\b|πλατ|κωπηλατ|ελξ/.test(n)) return 'back';
    if (/shoulder|lateral raise|overhead press|delt|ωμ/.test(n)) return 'shoulders';
    if (/crunch|plank|\babs?\b|core|leg raise|knee raise|κοιλιακ|σανιδα/.test(n)) return 'core';
    return 'other';
  }

  function joinLabelParts(parts, lang) {
    const words = parts.map(function (p) { return (MUSCLE_LABELS[p] || MUSCLE_LABELS['@workout'])[lang]; });
    if (words.length <= 1) return words[0] || MUSCLE_LABELS['@workout'][lang];
    return words.slice(0, -1).join(', ') + ' & ' + words[words.length - 1];
  }

  function deriveWorkoutLabelParts(workout) {
    const weights = Object.create(null);
    let total = 0;
    ((workout && workout.exercises) || []).forEach(function (ex) {
      const g = muscleGroupOf(ex);
      const w = Math.max(1, Math.min(10, Number(ex && ex.sets) || 1));
      weights[g] = (weights[g] || 0) + w;
      total += w;
    });
    if (!total) return ['@workout'];
    const val = function (g) { return weights[g] || 0; };
    const upper = UPPER_GROUPS.reduce(function (s, g) { return s + val(g); }, 0);
    const legs = val('legs'), core = val('core'), cardio = val('cardio');
    if (legs / total >= 0.2 && upper / total >= 0.25) return ['@full'];
    let parts;
    if (legs / total >= 0.45) {
      parts = ['legs'];
    } else if (upper / total >= 0.4) {
      const present = UPPER_GROUPS.filter(function (g) { return val(g) / upper >= 0.15; })
        .sort(function (a, b) { return val(b) - val(a) || UPPER_GROUPS.indexOf(a) - UPPER_GROUPS.indexOf(b); });
      const has = function (g) { return present.indexOf(g) !== -1; };
      if (present.length === 3 && has('chest') && has('shoulders') && has('triceps')) parts = ['@push'];
      else if (present.length === 2 && has('back') && has('biceps')) parts = ['@pull'];
      else if (present.length >= 4) parts = ['@upper'];
      else parts = present.slice();
    } else if (core / total >= 0.4) {
      return cardio ? ['core', 'cardio'] : ['core'];
    } else if (cardio / total >= 0.4) {
      return ['cardio'];
    } else {
      parts = Object.keys(weights).filter(function (g) { return g !== 'other'; })
        .sort(function (a, b) { return val(b) - val(a); }).slice(0, 2);
      if (!parts.length) return ['@workout'];
      return parts;
    }
    if (core / total >= 0.12 && parts.indexOf('core') === -1) parts.push('core');
    if (cardio > 0 && parts.length < 4) parts.push('cardio');
    return parts;
  }

  function deriveWorkoutLabels(workout) {
    const parts = deriveWorkoutLabelParts(workout);
    return { en: joinLabelParts(parts, 'en'), el: joinLabelParts(parts, 'el') };
  }

  // Returns { workoutId: {en, el, source} } for a whole sequence. Derived
  // titles that collide inside the same program get A/B (Α/Β) suffixes.
  function workoutLabelMap(sequence) {
    const ordered = (sequence || []).slice().sort(function (a, b) { return (a.workoutOrder || 0) - (b.workoutOrder || 0); });
    const out = Object.create(null);
    const autoGroups = Object.create(null);
    ordered.forEach(function (raw) {
      const w = normalizeWorkoutLabelSource(raw, null);
      const derived = deriveWorkoutLabels(w);
      let pair;
      if (w.labels && w.labelSource !== 'auto') {
        pair = { en: w.labels.en || derived.en, el: w.labels.el || derived.el, source: w.labelSource };
      } else if (w.labelSource === 'custom' && cleanLabel(w.workoutName)) {
        const name = cleanLabel(w.workoutName);
        pair = { en: name, el: name, source: 'custom' };
      } else {
        pair = { en: derived.en, el: derived.el, source: 'auto' };
        (autoGroups[derived.en] = autoGroups[derived.en] || []).push(w.workoutId);
      }
      // One language per title: a Greek title is never shown in English
      // mode (and vice versa). The title derived from the user's own
      // exercises is used for the other language instead.
      if (pair.source !== 'auto') {
        if (hasGreekScript(pair.en)) pair.en = derived.en;
        if (!hasGreekScript(pair.el) && hasLatinScript(pair.el)) pair.el = derived.el;
      }
      out[w.workoutId] = pair;
    });
    Object.keys(autoGroups).forEach(function (key) {
      const ids = autoGroups[key];
      const clash = ids.length > 1 || Object.keys(out).some(function (id) { return ids.indexOf(id) === -1 && out[id].en === key; });
      if (!clash) return;
      ids.forEach(function (id, i) {
        out[id] = { en: out[id].en + ' ' + LETTERS.en[i % 8], el: out[id].el + ' ' + LETTERS.el[i % 8], source: 'auto' };
      });
    });
    return out;
  }

  function workoutTitle(workout, sequence, lang) {
    const map = workoutLabelMap(sequence && sequence.length ? sequence : [workout]);
    const pair = map[workout && workout.workoutId] || deriveWorkoutLabels(workout);
    return lang === 'en' ? pair.en : pair.el;
  }

  // ---------- Shared program validation and actions ----------
  const VALID_CATS = ['chest', 'back', 'shoulders', 'arms', 'legs', 'core', 'cardio'];

  function programError(code, detail) {
    const e = new Error(code + (detail ? ':' + detail : ''));
    e.code = code;
    return e;
  }

  function exerciseCategoryFromRecord(record) {
    const muscles = ((record && record.primaryMuscles) || []).map(function (x) { return String(x).toLowerCase(); });
    if (record && record.tracking === 'cardio') return 'cardio';
    if (muscles.indexOf('cardiovascular') !== -1) return 'cardio';
    if (muscles.indexOf('chest') !== -1) return 'chest';
    if (muscles.indexOf('back') !== -1) return 'back';
    if (muscles.indexOf('shoulders') !== -1) return 'shoulders';
    if (muscles.some(function (x) { return ['legs', 'quads', 'hamstrings', 'glutes', 'calves'].indexOf(x) !== -1; })) return 'legs';
    if (muscles.some(function (x) { return ['arms', 'biceps', 'triceps', 'forearms'].indexOf(x) !== -1; })) return 'arms';
    return 'core';
  }

  function validDose(ex) {
    const sets = Number(ex.sets);
    const rest = Number(ex.rest);
    const reps = String(ex.reps == null ? '' : (typeof ex.reps === 'object' ? (ex.reps.en || ex.reps.el || '') : ex.reps)).trim();
    return Number.isInteger(sets) && sets >= 1 && sets <= 10 && reps.length >= 1 && reps.length <= 20 &&
      Number.isFinite(rest) && rest >= 0 && rest <= 300;
  }

  function slugify(text) {
    return plainText(text).replace(/[^a-z0-9α-ω]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'exercise';
  }

  // Resolves an exercise request (canonical ID, legacy template ID, alias or
  // free-text name) into a stored exercise record. Unknown names become a
  // custom_* record; nothing is invented for an empty request.
  function resolveExerciseInput(input, library, previous) {
    const src = Object.assign({}, previous || {}, input || {});
    const reference = String((input && (input.exerciseId || input.id)) || (input && exerciseNameText(input.name)) || '').trim();
    if (!reference) throw programError('exercise_missing');
    const canonicalId = canonicalExerciseId(reference, library) || (input && input.name ? canonicalExerciseId(exerciseNameText(input.name), library) : null);
    const record = canonicalId && library ? library.exercises.find(function (ex) { return ex.id === canonicalId; }) : null;
    const timed = record ? (record.tracking === 'duration' || record.tracking === 'cardio') : false;
    const out = {};
    const keepExisting = !record && previous && previous.id && reference === previous.id;
    if (keepExisting) {
      out.id = previous.id;
      out.name = previous.name;
      out.cat = previous.cat;
      if (previous.tracking) out.tracking = previous.tracking;
    } else if (record) {
      out.id = record.id;
      out.name = { en: record.name.en, el: record.name.el };
      out.cat = exerciseCategoryFromRecord(record);
      out.tracking = record.tracking;
    } else {
      const name = cleanLabel(exerciseNameText(input && input.name) || reference).slice(0, 80);
      if (!name) throw programError('exercise_name_missing');
      const givenId = String((input && (input.exerciseId || input.id)) || '');
      out.id = /^custom_[a-z0-9_]{1,60}$/.test(givenId) ? givenId : 'custom_' + slugify(name);
      out.name = name;
      const cat = String((input && input.cat) || (previous && previous.cat) || '').toLowerCase();
      out.cat = VALID_CATS.indexOf(cat) !== -1 ? cat : (function () { const g = muscleGroupOf({ name: name }); return g === 'biceps' || g === 'triceps' ? 'arms' : (VALID_CATS.indexOf(g) !== -1 ? g : 'core'); })();
    }
    const dd = (record && record.defaultDose) || {};
    out.sets = src.sets !== undefined ? Number(src.sets) : (dd.sets !== undefined ? Number(dd.sets) : (timed ? 1 : 3));
    out.reps = String(src.reps !== undefined ? (typeof src.reps === 'object' ? (src.reps.en || src.reps.el) : src.reps) : (dd.reps !== undefined ? dd.reps : (timed ? '20 min' : '8-12'))).trim();
    out.rest = src.rest !== undefined ? Number(src.rest) : (dd.rest !== undefined ? Number(dd.rest) : (out.cat === 'cardio' ? 0 : 60));
    if (!keepExisting && !exerciseHasImage(out)) {
      const options = offeredExercises(library).filter(function (rec) { return exerciseHasImage({ id: rec.id, name: rec.name, cat: exerciseCategoryFromRecord(rec) }); });
      const same = options.filter(function (rec) { return muscleGroupOf({ cat: exerciseCategoryFromRecord(rec), name: rec.name.en }) === muscleGroupOf(out); });
      throw programError('exercise_has_no_image', exerciseNameText(out.name) + '. Use one of these exerciseIds: ' + (same.length ? same : options).slice(0, 8).map(function (rec) { return rec.id; }).join(', '));
    }
    ['durationSec', 'targetWeight', 'rir'].forEach(function (key) {
      if (src[key] !== undefined && src[key] !== null && src[key] !== '') out[key] = Number(src[key]);
    });
    if (!validDose(out)) throw programError('invalid_exercise_dose', out.id);
    if (out.targetWeight !== undefined && (!Number.isFinite(out.targetWeight) || out.targetWeight < 0 || out.targetWeight > 500)) throw programError('invalid_target_weight', out.id);
    if (out.rir !== undefined && (!Number.isFinite(out.rir) || out.rir < 0 || out.rir > 10)) throw programError('invalid_rir', out.id);
    return out;
  }

  function validateWorkoutSequence(sequence) {
    if (!Array.isArray(sequence) || !sequence.length || sequence.length > 20) throw programError('invalid_workout_sequence');
    const ids = Object.create(null);
    sequence.forEach(function (w) {
      if (!w || typeof w.workoutId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(w.workoutId)) throw programError('invalid_workout_id');
      if (ids[w.workoutId]) throw programError('duplicate_workout_id', w.workoutId);
      ids[w.workoutId] = true;
      if (!Array.isArray(w.exercises) || !w.exercises.length || w.exercises.length > 20) throw programError('invalid_workout_exercises', w.workoutId);
      const exIds = Object.create(null);
      w.exercises.forEach(function (ex) {
        if (!ex || typeof ex.id !== 'string' || !ex.id || !ex.name) throw programError('invalid_exercise', w.workoutId);
        if (exIds[ex.id]) throw programError('duplicate_exercise_id', w.workoutId + '/' + ex.id);
        exIds[ex.id] = true;
        if (!validDose(ex)) throw programError('invalid_exercise_dose', w.workoutId + '/' + ex.id);
      });
    });
    if (!sequence.some(function (w) { return !w.isOptional; })) throw programError('no_required_workout');
  }

  function renumber(sequence) {
    return sequence.map(function (w, i) { return Object.assign({}, w, { workoutOrder: i + 1 }); });
  }

  function finalizeProgram(profile, sequence) {
    const next = Object.assign({}, profile, { workoutSequence: renumber(sequence) });
    validateWorkoutSequence(next.workoutSequence);
    const ids = next.workoutSequence.map(function (w) { return w.workoutId; });
    if (next.lastCompletedWorkout && ids.indexOf(next.lastCompletedWorkout) === -1) next.lastCompletedWorkout = null;
    if (next.activeWorkoutId && ids.indexOf(next.activeWorkoutId) === -1) {
      delete next.activeWorkoutId; delete next.activeWorkoutStartedAt; delete next.activeWorkoutIsRepeat;
    }
    return migrateWorkoutSequence(next, []);
  }

  function labelsFromInput(input) {
    const src = (input && input.labels) || input || {};
    let en = cleanLabel(src.en !== undefined ? src.en : (src.titleEn !== undefined ? src.titleEn : ''));
    let el = cleanLabel(src.el !== undefined ? src.el : (src.titleEl !== undefined ? src.titleEl : ''));
    // Keep each language in its own script; a mismatched value is dropped
    // and the derived title is used for that language.
    if (hasGreekScript(en)) en = '';
    if (el && !hasGreekScript(el) && hasLatinScript(el)) el = '';
    return { en: en, el: el };
  }

  function renameWorkoutLabels(profile, renames) {
    const rows = Array.isArray(renames) ? renames : [];
    if (!rows.length || rows.length > 20) throw programError('invalid_renames');
    if (!profile || !Array.isArray(profile.workoutSequence) || !profile.workoutSequence.length) throw programError('program_not_found');
    const current = workoutLabelMap(profile.workoutSequence);
    const changed = [];
    const sequence = profile.workoutSequence.map(function (w) { return Object.assign({}, w); });
    rows.forEach(function (row) {
      const index = sequence.findIndex(function (w) { return w.workoutId === (row && row.workoutId); });
      if (index < 0) throw programError('workout_not_found', row && row.workoutId);
      const w = sequence[index];
      if (row.reset === true) {
        delete w.labels; w.labelSource = 'auto';
        changed.push({ workoutId: w.workoutId, reset: true });
        return;
      }
      const given = labelsFromInput(row);
      if (!given.en && !given.el) throw programError('label_missing', w.workoutId);
      const before = current[w.workoutId] || deriveWorkoutLabels(w);
      w.labels = { en: given.en || before.en, el: given.el || before.el };
      w.labelSource = 'user';
      w.workoutName = w.labels.en || w.labels.el;
      changed.push({ workoutId: w.workoutId, labels: w.labels });
    });
    // Titles are display-only: IDs, order, optional flags and exercises are
    // copied unchanged above.
    return { profile: Object.assign({}, profile, { workoutSequence: sequence, schemaVersion: Math.max(WORKOUT_SCHEMA_VERSION, Number(profile.schemaVersion) || 0) }), changed: changed };
  }

  function templateWorkoutsForProfile(template, library) {
    const validation = validateProgramTemplate(template, library);
    if (!validation.valid) throw programError('template_invalid', validation.errors.join(','));
    const labels = TEMPLATE_WORKOUT_LABELS[template.templateId] || {};
    return validation.workouts.map(function (w) {
      const tpl = labels[w.workoutId] || (w.labels && { en: w.labels.en, el: w.labels.el }) || null;
      return {
        workoutId: w.workoutId,
        workoutName: tpl ? tpl.en : String(w.workoutName || w.workoutId),
        labels: tpl ? { en: tpl.en, el: tpl.el } : undefined,
        labelSource: tpl ? 'template' : 'auto',
        workoutOrder: w.workoutOrder,
        isOptional: w.isOptional === true,
        exercises: w.exercises.map(function (ex) { return resolveExerciseInput({ exerciseId: ex.id, sets: ex.sets, reps: ex.reps, rest: ex.rest, durationSec: ex.durationSec }, library); })
      };
    }).map(function (w) { if (!w.labels) delete w.labels; return w; });
  }

  function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  // Deterministic template application used by the Template Preview UI and
  // by the native applyProgramTemplate tool. History, measurements, body
  // weight and other profile fields are copied unchanged.
  function applyProgramTemplateToProfile(profile, template, library, options, nowIso) {
    const opts = Object.assign({ training: true, nutrition: true }, options || {});
    if (!opts.training && !opts.nutrition) throw programError('nothing_to_apply');
    const base = Object.assign({}, profile || {});
    const next = Object.assign({}, base);
    const workouts = templateWorkoutsForProfile(template, library);
    let trainingChanged = false, nutritionChanged = false;
    if (opts.training) {
      const currentCore = (base.workoutSequence || []).map(function (w) { return { workoutId: w.workoutId, isOptional: w.isOptional === true, exercises: w.exercises }; });
      const targetCore = workouts.map(function (w) { return { workoutId: w.workoutId, isOptional: w.isOptional, exercises: w.exercises }; });
      trainingChanged = !sameJson(currentCore, targetCore);
      if (trainingChanged) {
        next.workoutSequence = workouts;
        next.lastCompletedWorkout = null;
        next.nextWorkout = workouts.find(function (w) { return !w.isOptional; }).workoutId;
        next.currentCycle = 1;
        delete next.activeWorkoutId; delete next.activeWorkoutStartedAt; delete next.activeWorkoutIsRepeat;
      }
    }
    if (opts.nutrition) {
      const n = template.nutrition || {};
      const target = Object.assign({}, n.targets);
      const note = String(n.dietaryNotes || '').trim();
      const notes = note && !(base.dietaryNotes || '').includes(note) ? [base.dietaryNotes, note].filter(Boolean).join(' · ') : base.dietaryNotes;
      const desired = {
        goal: n.goal || base.goal, nutritionMode: 'manual', targets: target,
        manualTargets: Object.assign({}, base.manualTargets || {}, target),
        foodBudget: n.foodBudget !== undefined ? Number(n.foodBudget) : base.foodBudget,
        mealCount: n.mealCount !== undefined ? Number(n.mealCount) : base.mealCount,
        dietaryNotes: notes
      };
      nutritionChanged = Object.keys(desired).some(function (k) { return !sameJson(base[k], desired[k]); });
      if (nutritionChanged) Object.keys(desired).forEach(function (k) { if (desired[k] === undefined) delete next[k]; else next[k] = desired[k]; });
    }
    if (!trainingChanged && !nutritionChanged) return { profile: base, changed: false, alreadyActive: true, workouts: workouts };
    next.programTemplateApplied = { templateId: template.templateId, version: template.version, appliedAt: nowIso || new Date().toISOString(), training: !!opts.training, nutrition: !!opts.nutrition };
    const hasProgram = Array.isArray(next.workoutSequence) && next.workoutSequence.length > 0;
    const finalized = opts.training ? finalizeProgram(next, next.workoutSequence) : (hasProgram ? migrateWorkoutSequence(next, []) : next);
    return { profile: finalized, changed: true, alreadyActive: false, workouts: workouts, trainingChanged: trainingChanged, nutritionChanged: nutritionChanged };
  }

  const NUTRITION_BOUNDS = { kcal: [1200, 6000], protein: [0, 400], carbs: [0, 800], fat: [0, 300] };

  function summarizeProgram(profile) {
    const seq = (profile.workoutSequence || []).slice().sort(function (a, b) { return (a.workoutOrder || 0) - (b.workoutOrder || 0); });
    const labels = workoutLabelMap(seq);
    return seq.map(function (w) {
      return {
        workoutId: w.workoutId, order: w.workoutOrder, isOptional: w.isOptional === true,
        title: { en: labels[w.workoutId].en, el: labels[w.workoutId].el }, titleSource: labels[w.workoutId].source,
        exercises: (w.exercises || []).map(function (ex) {
          const row = { id: ex.id, name: typeof ex.name === 'object' ? ex.name.en : ex.name, sets: ex.sets, reps: typeof ex.reps === 'object' ? ex.reps.en : ex.reps, rest: ex.rest };
          if (ex.targetWeight !== undefined) row.targetWeight = ex.targetWeight;
          if (ex.durationSec !== undefined) row.durationSec = ex.durationSec;
          return row;
        })
      };
    });
  }

  const READ_ACTIONS = ['getActiveWorkoutProgram', 'getNextWorkout', 'getNutritionTargets', 'getWorkoutHistory', 'getExerciseHistory', 'getUserProfile', 'getProgress', 'getDietaryPreferences', 'getMealPlan', 'getNutritionHistory'];

  // Pure implementation of every native AI Coach action. Returns
  // { write:false, result } for reads, or { write:true, profile, result } with
  // the complete next profile for writes. Persistence and read-back are the
  // caller's job (the Worker). Throws on invalid input; nothing is partially
  // applied because the caller writes only the returned profile.
  function applyCoachAction(profile, name, input, ctx) {
    const c = ctx || {};
    const p = Object.assign({}, profile || {});
    const args = input || {};
    const hasSeq = Array.isArray(p.workoutSequence) && p.workoutSequence.length > 0;
    const seq = hasSeq ? p.workoutSequence.slice().sort(function (a, b) { return (a.workoutOrder || 0) - (b.workoutOrder || 0); }).map(function (w) { return Object.assign({}, w, { exercises: (w.exercises || []).slice() }); }) : [];
    const touch = function (next) { return hasSeq ? migrateWorkoutSequence(next, []) : next; };
    const needSeq = function () { if (!hasSeq) throw programError('program_not_migrated', 'open the app once so the program is migrated'); };
    const findWorkout = function (id) { const i = seq.findIndex(function (w) { return w.workoutId === id; }); if (i < 0) throw programError('workout_not_found', id); return i; };
    const findExercise = function (w, id) {
      const j = w.exercises.findIndex(function (e) { return e.id === id; });
      if (j >= 0) return j;
      const canonical = canonicalExerciseId(id, c.library);
      const k = canonical ? w.exercises.findIndex(function (e) { return e.id === canonical; }) : -1;
      if (k < 0) throw programError('exercise_not_found', w.workoutId + '/' + id);
      return k;
    };
    const writeProgram = function (nextSeq, extra, result) {
      const next = finalizeProgram(Object.assign({}, p, extra || {}), nextSeq);
      return { write: true, profile: next, result: Object.assign({ ok: true }, result || {}, { program: summarizeProgram(next) }) };
    };
    switch (name) {
      case 'getActiveWorkoutProgram':
        return { write: false, result: { source: hasSeq ? 'workoutSequence' : 'none', nextWorkout: p.nextWorkout || null, workouts: hasSeq ? summarizeProgram(p) : [] } };
      case 'getNextWorkout': {
        needSeq();
        const id = (p.nextWorkout && seq.some(function (w) { return w.workoutId === p.nextWorkout && !w.isOptional; })) ? p.nextWorkout : ((nextWorkout(seq, p.lastCompletedWorkout) || {}).workoutId || null);
        const program = summarizeProgram(p);
        return { write: false, result: { nextWorkout: program.find(function (w) { return w.workoutId === id; }) || null, lastCompletedWorkout: p.lastCompletedWorkout || null, currentCycle: p.currentCycle || 1 } };
      }
      case 'getNutritionTargets':
        return { write: false, result: { mode: p.nutritionMode || 'auto', targets: p.targets || null, manualTargets: p.manualTargets || null } };
      case 'getWorkoutHistory':
        return { write: false, result: { history: (p.completionHistory || []).slice(-30) } };
      case 'getExerciseHistory':
        return { write: false, result: { exerciseId: args.exerciseId || null, note: 'Per-exercise weight history is stored on the device log and is summarized in the chat context.' } };
      case 'getUserProfile':
        return { write: false, result: { profile: { goal: p.goal, weightKg: p.weightKg, heightCm: p.heightCm, age: p.age, experience: p.experience, daysPerWeek: p.daysPerWeek, trainingLocation: p.trainingLocation } } };
      case 'getProgress':
        return { write: false, result: { completedWorkouts: (p.completionHistory || []).length, currentCycle: p.currentCycle || 1, lastCompletedWorkout: p.lastCompletedWorkout || null } };
      case 'getDietaryPreferences':
        return { write: false, result: { dietaryNotes: p.dietaryNotes || '', foodBudget: p.foodBudget || null, mealCount: p.mealCount || null } };
      case 'getMealPlan':
        return { write: false, result: { customMeals: p.customMeals || {} } };
      case 'getNutritionHistory':
        return { write: false, result: { note: 'Food logs are stored per day; today totals are in the chat context.' } };
      case 'renameWorkoutLabels': {
        needSeq();
        const renamed = renameWorkoutLabels(Object.assign({}, p, { workoutSequence: seq }), args.renames || (args.workoutId ? [args] : []));
        const next = migrateWorkoutSequence(renamed.profile, []);
        return { write: true, profile: next, result: { ok: true, renamed: renamed.changed, program: summarizeProgram(next) } };
      }
      case 'applyProgramTemplate': {
        const templates = c.templates || {};
        const template = templates[args.templateId];
        if (!template) throw programError('unknown_template', args.templateId);
        const applied = applyProgramTemplateToProfile(p, template, c.library, { training: args.applyTraining !== false, nutrition: args.applyNutrition !== false }, c.now);
        if (!applied.changed) return { write: false, result: { ok: true, alreadyActive: true, templateId: template.templateId, program: hasSeq ? summarizeProgram(migrateWorkoutSequence(p, [])) : [] } };
        const entries = applied.profile.workoutSequence.reduce(function (n, w) { return n + w.exercises.length; }, 0);
        return { write: true, profile: applied.profile, result: { ok: true, templateId: template.templateId, workouts: applied.profile.workoutSequence.length, entries: entries, targets: applied.profile.targets || null, program: summarizeProgram(applied.profile) } };
      }
      case 'replaceWorkoutProgram': {
        const rows = Array.isArray(args.workouts) ? args.workouts : [];
        if (!rows.length || rows.length > 20) throw programError('invalid_workout_sequence');
        const used = Object.create(null);
        const nextSeq = rows.map(function (row, i) {
          let id = String(row.workoutId || '').trim() || ('workout' + String(i + 1).padStart(2, '0'));
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || used[id]) throw programError('invalid_workout_id', id);
          used[id] = true;
          const prev = seq.find(function (w) { return w.workoutId === id; }) || {};
          const labels = labelsFromInput(row.labels || { en: row.titleEn, el: row.titleEl });
          const w = { workoutId: id, workoutOrder: i + 1, isOptional: row.isOptional === true, exercises: (row.exercises || []).map(function (ex) { return resolveExerciseInput(ex, c.library, (prev.exercises || []).find(function (e) { return e.id === (ex.exerciseId || ex.id); })); }) };
          if (labels.en || labels.el) { w.labels = labels; w.labelSource = 'user'; w.workoutName = labels.en || labels.el; }
          else if (prev.labels || prev.labelSource) { w.labels = prev.labels; w.labelSource = prev.labelSource; w.workoutName = prev.workoutName; if (!w.labels) delete w.labels; }
          else { w.labelSource = 'auto'; w.workoutName = id; }
          return w;
        });
        return writeProgram(nextSeq, { nextWorkout: (nextSeq.find(function (w) { return !w.isOptional; }) || {}).workoutId }, { count: nextSeq.length });
      }
      case 'createWorkout': {
        needSeq();
        let id = String(args.workoutId || '').trim();
        if (!id) { let n = seq.length + 1; do { id = 'workout' + String(n).padStart(2, '0'); n++; } while (seq.some(function (w) { return w.workoutId === id; })); }
        if (seq.some(function (w) { return w.workoutId === id; })) throw programError('duplicate_workout_id', id);
        const labels = labelsFromInput(args.labels || { en: args.titleEn, el: args.titleEl });
        const w = { workoutId: id, isOptional: args.isOptional === true, exercises: (args.exercises || []).map(function (ex) { return resolveExerciseInput(ex, c.library); }) };
        if (labels.en || labels.el) { w.labels = labels; w.labelSource = 'user'; w.workoutName = labels.en || labels.el; } else { w.labelSource = 'auto'; w.workoutName = id; }
        const pos = Number.isInteger(args.position) ? Math.max(0, Math.min(seq.length, args.position - 1)) : seq.length;
        const nextSeq = seq.slice(); nextSeq.splice(pos, 0, w);
        return writeProgram(nextSeq, null, { workoutId: id });
      }
      case 'updateWorkout': {
        needSeq();
        const i = findWorkout(args.workoutId);
        const w = Object.assign({}, seq[i]);
        if (Array.isArray(args.exercises)) w.exercises = args.exercises.map(function (ex) { return resolveExerciseInput(ex, c.library, w.exercises.find(function (e) { return e.id === (ex.exerciseId || ex.id); })); });
        if (typeof args.isOptional === 'boolean') w.isOptional = args.isOptional;
        const labels = labelsFromInput(args.labels || { en: args.titleEn, el: args.titleEl });
        if (labels.en || labels.el) { w.labels = { en: labels.en || (w.labels && w.labels.en) || '', el: labels.el || (w.labels && w.labels.el) || '' }; w.labelSource = 'user'; w.workoutName = w.labels.en || w.labels.el; }
        const nextSeq = seq.slice(); nextSeq[i] = w;
        return writeProgram(nextSeq, null, { workoutId: w.workoutId });
      }
      case 'deleteWorkout': {
        needSeq();
        const i = findWorkout(args.workoutId);
        if (seq.length <= 1) throw programError('cannot_delete_last_workout');
        const nextSeq = seq.slice(); nextSeq.splice(i, 1);
        return writeProgram(nextSeq, null, { deleted: args.workoutId });
      }
      case 'reorderWorkouts': {
        needSeq();
        const order = Array.isArray(args.workoutIds) ? args.workoutIds.map(String) : [];
        const ids = seq.map(function (w) { return w.workoutId; });
        if (order.length !== ids.length || ids.some(function (id) { return order.indexOf(id) === -1; })) throw programError('reorder_must_list_every_workout_once');
        const nextSeq = order.map(function (id) { return seq.find(function (w) { return w.workoutId === id; }); });
        return writeProgram(nextSeq, null, { order: order });
      }
      case 'setWorkoutOptional': {
        needSeq();
        const i = findWorkout(args.workoutId);
        if (typeof args.isOptional !== 'boolean') throw programError('isOptional_required');
        const nextSeq = seq.slice(); nextSeq[i] = Object.assign({}, seq[i], { isOptional: args.isOptional });
        return writeProgram(nextSeq, null, { workoutId: args.workoutId, isOptional: args.isOptional });
      }
      case 'addExercise':
      case 'removeExercise':
      case 'replaceExercise':
      case 'updateExerciseParameters': {
        needSeq();
        const i = findWorkout(args.workoutId);
        const w = Object.assign({}, seq[i], { exercises: seq[i].exercises.slice() });
        let changedId;
        if (name === 'addExercise') {
          const ex = resolveExerciseInput(args.exercise || args, c.library);
          if (w.exercises.some(function (e) { return e.id === ex.id; })) throw programError('exercise_already_in_workout', ex.id);
          const pos = Number.isInteger(args.position) ? Math.max(0, Math.min(w.exercises.length, args.position - 1)) : w.exercises.length;
          w.exercises.splice(pos, 0, ex); changedId = ex.id;
        } else if (name === 'removeExercise') {
          const j = findExercise(w, args.exerciseId);
          changedId = w.exercises[j].id; w.exercises.splice(j, 1);
        } else if (name === 'replaceExercise') {
          const j = findExercise(w, args.exerciseId);
          const old = w.exercises[j];
          const dose = { sets: old.sets, reps: old.reps, rest: old.rest };
          const ex = resolveExerciseInput(Object.assign({}, dose, args.exercise || {}), c.library);
          if (ex.id !== old.id && w.exercises.some(function (e) { return e.id === ex.id; })) throw programError('exercise_already_in_workout', ex.id);
          w.exercises[j] = ex; changedId = ex.id;
        } else {
          const j = findExercise(w, args.exerciseId);
          const params = Object.assign({}, args.parameters || args);
          const updated = Object.assign({}, w.exercises[j]);
          ['sets', 'reps', 'rest', 'targetWeight', 'rir', 'durationSec'].forEach(function (key) {
            if (params[key] !== undefined && params[key] !== null) updated[key] = key === 'reps' ? String(params[key]) : Number(params[key]);
          });
          if (!validDose(updated)) throw programError('invalid_exercise_dose', updated.id);
          w.exercises[j] = updated; changedId = updated.id;
        }
        const nextSeq = seq.slice(); nextSeq[i] = w;
        return writeProgram(nextSeq, null, { workoutId: w.workoutId, exerciseId: changedId });
      }
      case 'updateNutritionTargets': {
        const targets = Object.assign({}, p.targets || {});
        let any = false;
        Object.keys(NUTRITION_BOUNDS).forEach(function (k) {
          if (args[k] === undefined || args[k] === null) return;
          const v = Number(args[k]);
          if (!Number.isFinite(v) || v < NUTRITION_BOUNDS[k][0] || v > NUTRITION_BOUNDS[k][1]) throw programError('invalid_nutrition_target', k);
          targets[k] = Math.round(v); any = true;
        });
        if (!any) throw programError('no_nutrition_target_given');
        const next = touch(Object.assign({}, p, { nutritionMode: 'manual', targets: targets, manualTargets: Object.assign({}, p.manualTargets || {}, targets) }));
        return { write: true, profile: next, result: { ok: true, mode: 'manual', targets: targets } };
      }
      case 'setNutritionMode': {
        if (args.mode !== 'manual' && args.mode !== 'auto') throw programError('invalid_nutrition_mode');
        const next = Object.assign({}, p, { nutritionMode: args.mode });
        if (args.mode === 'auto') {
          const t = computeNutritionTargets(p);
          next.targets = { kcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs };
        }
        return { write: true, profile: touch(next), result: { ok: true, mode: args.mode, targets: next.targets || null } };
      }
      case 'updateDietaryPreferences': {
        const next = Object.assign({}, p);
        if (args.dietaryNotes !== undefined) next.dietaryNotes = String(args.dietaryNotes).replace(/[<>]/g, '').slice(0, 500);
        if (args.foodBudget !== undefined || args.budget !== undefined) {
          const b = Number(args.foodBudget !== undefined ? args.foodBudget : args.budget);
          if (!Number.isFinite(b) || b < 0 || b > 2000) throw programError('invalid_food_budget');
          next.foodBudget = b;
        }
        return { write: true, profile: touch(next), result: { ok: true, dietaryNotes: next.dietaryNotes || '', foodBudget: next.foodBudget || null } };
      }
      case 'replaceMealPlan':
      case 'updateMeal': {
        const meals = args.meals || (args.mealKey ? (function () { const o = {}; o[args.mealKey] = args.options; return o; })() : null);
        if (!meals || typeof meals !== 'object') throw programError('meals_required');
        const customMeals = Object.assign({}, p.customMeals || {});
        Object.keys(meals).forEach(function (key) {
          if (!/^[a-zA-Z_]{1,20}$/.test(key)) throw programError('invalid_meal_key', key);
          const opts = (Array.isArray(meals[key]) ? meals[key] : (meals[key] && meals[key].options) || []).map(function (o) { return String(o).replace(/[<>]/g, '').slice(0, 200).trim(); }).filter(Boolean);
          if (opts.length < 3 || opts.length > 10) throw programError('meal_needs_3_to_10_options', key);
          customMeals[key] = opts;
        });
        return { write: true, profile: touch(Object.assign({}, p, { customMeals: customMeals })), result: { ok: true, meals: Object.keys(meals) } };
      }
      default:
        throw programError('unsupported_tool', name);
    }
  }

  function isWriteAction(name) { return READ_ACTIONS.indexOf(name) === -1; }

  function nextWorkout(sequence, lastCompletedWorkout) {
    const list = (sequence || []).slice().sort(function(a,b){ return (a.workoutOrder||0)-(b.workoutOrder||0); });
    if (!list.length) return null;
    const idx = list.findIndex(function(w){ return w.workoutId === lastCompletedWorkout; });
    for (let step=1; step<=list.length; step++) {
      const w = list[(idx + step + list.length) % list.length];
      if (!w.isOptional) return w;
    }
    return list[(idx + 1 + list.length) % list.length];
  }

  function advanceWorkoutCursor(sequence, completedWorkout, currentCycle) {
    const required = (sequence || []).filter(function (w) { return !w.isOptional; }).slice().sort(function (a,b){ return (a.workoutOrder||0)-(b.workoutOrder||0); });
    if (!required.length) return { nextWorkout: null, currentCycle: Math.max(1, Number(currentCycle) || 1), wrapped: false };
    const index = required.findIndex(function (w) { return w.workoutId === completedWorkout; });
    if (index < 0) return { nextWorkout: required[0].workoutId, currentCycle: Math.max(1, Number(currentCycle) || 1), wrapped: false };
    const wrapped = index === required.length - 1;
    return {
      nextWorkout: required[wrapped ? 0 : index + 1].workoutId,
      currentCycle: Math.max(1, Number(currentCycle) || 1) + (wrapped ? 1 : 0),
      wrapped: wrapped
    };
  }

  // ---------- Exercise catalog: every exercise a user sees has an image ----------
  // The app and the Worker configure this once. `hasMedia(ex)` says whether a
  // dedicated local image exists; `pools` ({gym, home}: exercise objects with
  // images) are the substitutes used when a stored exercise has none.
  let CATALOG = { library: null, hasMedia: null, pools: null };
  function configureExerciseCatalog(cfg) {
    CATALOG = { library: (cfg && cfg.library) || null, hasMedia: (cfg && cfg.hasMedia) || null, pools: (cfg && cfg.pools) || null };
  }
  function libraryRecord(id, library) {
    const lib = library || CATALOG.library;
    return lib && Array.isArray(lib.exercises) ? lib.exercises.find(function (ex) { return ex.id === id; }) || null : null;
  }
  // Retired library exercises point to the exercise that replaces them.
  function activeExerciseId(id, library) {
    let current = id;
    for (let i = 0; i < 5; i++) {
      const rec = libraryRecord(current, library);
      if (!rec || !rec.retired || !rec.replacedBy) break;
      current = rec.replacedBy;
    }
    return current;
  }
  function offeredExercises(library) {
    const lib = library || CATALOG.library;
    return lib && Array.isArray(lib.exercises) ? lib.exercises.filter(function (ex) { return !ex.retired; }) : [];
  }
  function exerciseFromRecord(rec, dose) {
    const d = Object.assign({ sets: 3, reps: rec.tracking === 'duration' || rec.tracking === 'cardio' ? '20 min' : '10-12', rest: 60 }, rec.defaultDose || {}, dose || {});
    return { id: rec.id, name: { en: rec.name.en, el: rec.name.el }, cat: exerciseCategoryFromRecord(rec), tracking: rec.tracking, sets: Number(d.sets), reps: String(d.reps), rest: Number(d.rest) };
  }
  function isTimedExercise(ex) {
    const reps = typeof (ex && ex.reps) === 'object' ? (ex.reps.en || ex.reps.el) : (ex && ex.reps);
    return !!ex && (ex.tracking === 'cardio' || ex.tracking === 'duration' || ex.cat === 'cardio' || /\bmin\b|λεπτ/.test(String(reps || '')));
  }
  function exerciseHasImage(ex) { return !CATALOG.hasMedia || !!CATALOG.hasMedia(ex); }
  function substitutePool(profile) {
    const pools = CATALOG.pools;
    const home = profile && profile.trainingLocation === 'home';
    if (pools) return (home ? pools.home : pools.gym) || pools.gym || pools.home || [];
    return offeredExercises().map(function (rec) { return exerciseFromRecord(rec); });
  }
  function groupChain(ex) {
    const g = muscleGroupOf(ex);
    const chain = [g];
    if (g === 'biceps' || g === 'triceps') chain.push('arms');
    if (g === 'arms') chain.push('biceps', 'triceps');
    if (g === 'cardio' || g === 'other') chain.push('core');
    return chain;
  }
  function pickSubstitute(ex, pool, used) {
    const chain = groupChain(ex);
    for (let i = 0; i < chain.length; i++) {
      const hit = pool.find(function (cand) { return !used[cand.id] && muscleGroupOf(cand) === chain[i] && exerciseHasImage(cand); });
      if (hit) return hit;
    }
    return null;
  }
  // Same slot, new exercise: sets/reps/rest are kept unless one of the two is
  // timed (e.g. 20 min cardio), where the substitute's own dose is used.
  function swapExercise(original, replacement) {
    const keepDose = !isTimedExercise(original) && !isTimedExercise(replacement);
    const out = Object.assign({}, replacement);
    if (keepDose) {
      if (validDose(original)) { out.sets = original.sets; out.reps = original.reps; out.rest = original.rest; }
      if (original.rir !== undefined) out.rir = original.rir;
    }
    return out;
  }
  // Swaps retired library exercises for their replacement and, when the app
  // supplied substitute pools, any exercise without a dedicated image for one
  // of the same muscle group that has one. Other exercises are unchanged.
  function ensureExerciseImages(exercises, profile) {
    if (!CATALOG.library && !CATALOG.hasMedia) return exercises;
    const used = Object.create(null);
    exercises.forEach(function (ex) { used[ex.id] = true; });
    const pool = substitutePool(profile);
    return exercises.map(function (ex) {
      const rec = libraryRecord(ex.id);
      if (rec && rec.retired) {
        const target = libraryRecord(activeExerciseId(rec.id));
        let next = target && !used[target.id] ? exerciseFromRecord(target) : pickSubstitute(ex, pool, used);
        if (!next) return ex;
        used[next.id] = true;
        return swapExercise(ex, next);
      }
      if (CATALOG.pools && CATALOG.hasMedia && !CATALOG.hasMedia(ex)) {
        const sub = pickSubstitute(ex, pool, used);
        if (!sub) return ex;
        used[sub.id] = true;
        return swapExercise(ex, sub);
      }
      return ex;
    });
  }

  function canonicalExerciseId(reference, library) {
    if (!library || !Array.isArray(library.exercises)) return null;
    const ref = String(reference || '').trim();
    const aliases = library.legacyTemplateIds || {};
    const mapped = aliases[ref] || ref;
    const direct = library.exercises.find(function (ex) { return ex.id === mapped; });
    if (direct) return activeExerciseId(direct.id, library);
    const normalized = ref.toLowerCase();
    const matches = function (ex) {
      const values = [ex.id, ex.name && ex.name.en, ex.name && ex.name.el].concat(ex.aliases || []);
      return values.some(function (value) { return String(value || '').trim().toLowerCase() === normalized; });
    };
    // Prefer an offered exercise over a retired one with the same name.
    const found = library.exercises.find(function (ex) { return !ex.retired && matches(ex); }) || library.exercises.find(matches);
    return found ? activeExerciseId(found.id, library) : null;
  }

  function validateProgramTemplate(template, library) {
    const errors = [];
    if (!template || typeof template !== 'object') return { valid: false, errors: ['template_missing'], workouts: [] };
    const rows = Array.isArray(template.workouts) ? template.workouts : [];
    const counts = rows.map(function (w) { return Array.isArray(w.exercises) ? w.exercises.length : 0; });
    if (rows.length !== 4) errors.push('workout_count');
    if (counts.join(',') !== '6,8,9,7') errors.push('exercise_counts');
    if (counts.reduce(function (a,b){return a+b;},0) !== 30) errors.push('exercise_total');
    if (rows.filter(function (w) { return w.isOptional === true; }).length !== 1 || !rows[3] || rows[3].isOptional !== true) errors.push('optional_workout');
    const ids = Object.create(null);
    const canonicalWorkouts = rows.map(function (w, wi) {
      const workoutId = String(w.workoutId || '');
      if (!workoutId || ids[workoutId]) errors.push('duplicate_or_missing_workout_id');
      ids[workoutId] = true;
      const exercises = (Array.isArray(w.exercises) ? w.exercises : []).map(function (ex) {
        const canonicalId = canonicalExerciseId(ex && ex.id, library);
        if (!canonicalId) errors.push('unknown_exercise:' + String(ex && ex.id || ''));
        if (!Number.isInteger(Number(ex && ex.sets)) || Number(ex && ex.sets) < 1 || Number(ex && ex.sets) > 10) errors.push('invalid_sets:' + String(ex && ex.id || ''));
        if (!String(ex && ex.reps || '').trim() || String(ex && ex.reps || '').length > 20) errors.push('invalid_reps:' + String(ex && ex.id || ''));
        if (!Number.isFinite(Number(ex && ex.rest)) || Number(ex && ex.rest) < 0 || Number(ex && ex.rest) > 300) errors.push('invalid_rest:' + String(ex && ex.id || ''));
        return Object.assign({}, ex, { id: canonicalId || String(ex && ex.id || '') });
      });
      return Object.assign({}, w, { workoutOrder: Number(w.workoutOrder) || wi + 1, exercises: exercises });
    });
    const nutrition = template.nutrition || {};
    const targets = nutrition.targets || {};
    if (nutrition.mode !== 'manual' || Number(targets.kcal) !== 2500 || Number(targets.protein) !== 160 || Number(targets.carbs) !== 285 || Number(targets.fat) !== 80) errors.push('nutrition_targets');
    return { valid: errors.length === 0, errors: errors, workouts: canonicalWorkouts };
  }

  const PROGRAMMING_RULES = [
    'PROGRAMMING STANDARD (certified-coach defaults, not a medical prescription):',
    'Choose the split from days per week and level: 1-3 days full body; 4-5 days upper/lower; 6-7 days push/pull/legs. A body-part bro split is only appropriate for an advanced lifter training 5+ days. Never put chest and legs on the same day except a full-body day. Do not pair a heavy push with legs.',
    'Exercise count is determined by the user program; never silently remove exercises. Compounds first, then accessories. Flag excessive weekly volume as a warning, but preserve the requested data. Rest about 90-180s on compounds and 45-90s on accessories. Leave 1-3 reps in reserve. Progress load or reps when the top of the rep range is clean.',
    'Home programs use bodyweight, bands, a backpack, a park bar, or a chair only. If a beginner asks for 6-7 days, recommend 3-4 full-body days first and use six only if they insist. Start each plan with one short warm-up sentence. Say this is general coaching, not medical advice, and not a diagnosis for pain or injury.'
  ].join(' ');

  return {
    ANDROID_PRODUCT_IDS: ANDROID_PRODUCT_IDS,
    WEB_STRIPE_CHECKOUT_ENABLED: WEB_STRIPE_CHECKOUT_ENABLED,
    FREE_MONTHLY_MESSAGE_ALLOWANCE: FREE_MONTHLY_MESSAGE_ALLOWANCE,
    SHELL_STORAGE_KEY: SHELL_STORAGE_KEY,
    REVIEW_MIN_WORKOUTS: REVIEW_MIN_WORKOUTS,
    REVIEW_COOLDOWN_DAYS: REVIEW_COOLDOWN_DAYS,
    ANALYTICS_EVENTS: ANALYTICS_EVENTS,
    PROGRAMMING_RULES: PROGRAMMING_RULES,
    PROTEIN_PER_KG: PROTEIN_PER_KG,
    detectShell: detectShell,
    shouldShowExternalCheckout: shouldShowExternalCheckout,
    androidProductAllowed: androidProductAllowed,
    normalizeAndroidPurchases: normalizeAndroidPurchases,
    passwordAssessment: passwordAssessment,
    passwordStrengthError: passwordStrengthError,
    addIsoDays: addIsoDays,
    workoutStreak: workoutStreak,
    weekStartIso: weekStartIso,
    weeklyWorkoutCount: weeklyWorkoutCount,
    shouldPromptForReview: shouldPromptForReview,
    dayKind: dayKind,
    sessionMax: sessionMax,
    repairSession: repairSession,
    weeklyVolume: weeklyVolume,
    volumeIssues: volumeIssues,
    computeNutritionTargets: computeNutritionTargets,
    clampNutritionTargets: clampNutritionTargets,
    progressShareText: progressShareText
    ,migrateWorkoutSequence: migrateWorkoutSequence
    ,nextWorkout: nextWorkout
    ,advanceWorkoutCursor: advanceWorkoutCursor
    ,canonicalExerciseId: canonicalExerciseId
    ,validateProgramTemplate: validateProgramTemplate
    ,WORKOUT_SCHEMA_VERSION: WORKOUT_SCHEMA_VERSION
    ,TEMPLATE_WORKOUT_LABELS: TEMPLATE_WORKOUT_LABELS
    ,READ_ACTIONS: READ_ACTIONS
    ,isGenericWorkoutName: isGenericWorkoutName
    ,muscleGroupOf: muscleGroupOf
    ,deriveWorkoutLabels: deriveWorkoutLabels
    ,workoutLabelMap: workoutLabelMap
    ,workoutTitle: workoutTitle
    ,exerciseCategoryFromRecord: exerciseCategoryFromRecord
    ,resolveExerciseInput: resolveExerciseInput
    ,validateWorkoutSequence: validateWorkoutSequence
    ,renameWorkoutLabels: renameWorkoutLabels
    ,applyProgramTemplateToProfile: applyProgramTemplateToProfile
    ,summarizeProgram: summarizeProgram
    ,applyCoachAction: applyCoachAction
    ,isWriteAction: isWriteAction
    ,configureExerciseCatalog: configureExerciseCatalog
    ,offeredExercises: offeredExercises
    ,activeExerciseId: activeExerciseId
    ,ensureExerciseImages: ensureExerciseImages
  };
});
