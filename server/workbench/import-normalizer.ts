import type { DayType, MealLogItem, MealType, PlanExercise, ReviewPeriodType } from "./types";

type JsonRecord = Record<string, unknown>;

export type NormalizedMemberInput = {
  displayName?: string;
  goal?: string;
  heightCm?: number | null;
  weightKg?: number | null;
  targetKcal?: number;
  targetProteinG?: number;
  targetCarbsG?: number;
  targetFatG?: number;
  sessionsPerWeek?: number;
  injuryNotes?: string;
  allergyNotes?: string;
  coachNotes?: string;
  pin?: string;
};

export type NormalizedTrainingDayInput = {
  localDate: string;
  title: string;
  dayType?: DayType;
  dailyKcalTarget?: number | null;
  coachTip?: string;
  sourceRef?: string;
  exercises: PlanExercise[];
};

export type NormalizedMealInput = {
  localDate?: string;
  mealType?: MealType | string;
  mealTime?: string;
  items: MealLogItem[];
  totalKcal?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  note?: string;
  coachFeedback?: string;
  photoKey?: string;
};

export type NormalizedReviewInput = {
  periodType?: ReviewPeriodType;
  startDate?: string;
  endDate?: string;
  title?: string;
  summary: string;
  highlights?: string[];
  nextAdjustments?: string;
};

export type NormalizedImportBundle = {
  member?: NormalizedMemberInput;
  sourceRef?: string;
  days: NormalizedTrainingDayInput[];
  meals: NormalizedMealInput[];
  review?: NormalizedReviewInput;
};

function isRec(v: unknown): v is JsonRecord {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function pickStr(rec: JsonRecord, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return undefined;
}

function pickNum(rec: JsonRecord, keys: string[]): number | undefined {
  for (const key of keys) {
    const val = rec[key];
    if (val === null || val === undefined || val === "") continue;
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function pickStrArray(rec: JsonRecord, keys: string[]): string[] | undefined {
  for (const key of keys) {
    const val = rec[key];
    if (Array.isArray(val)) {
      const cleaned = val.map((x) => String(x).trim()).filter(Boolean);
      if (cleaned.length) return cleaned;
    } else if (typeof val === "string" && val.trim()) {
      return [val.trim()];
    }
  }
  return undefined;
}

function isDateString(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function normalizeMember(raw: unknown): NormalizedMemberInput | undefined {
  if (!isRec(raw)) return undefined;
  const out: NormalizedMemberInput = {};
  const displayName = pickStr(raw, ["displayName", "display_name", "name", "nickname", "client_name"]);
  if (displayName) out.displayName = displayName;
  const goal = pickStr(raw, ["goal", "target", "fitness_goal"]);
  if (goal) out.goal = goal;
  const heightCm = pickNum(raw, ["heightCm", "height_cm", "height"]);
  if (heightCm !== undefined) out.heightCm = heightCm;
  const weightKg = pickNum(raw, ["weightKg", "weight_kg", "weight"]);
  if (weightKg !== undefined) out.weightKg = weightKg;
  const targetKcal = pickNum(raw, ["targetKcal", "target_kcal", "daily_kcal_target", "calories_target", "daily_calories_kcal"]);
  if (targetKcal !== undefined) out.targetKcal = targetKcal;
  const targetProteinG = pickNum(raw, ["targetProteinG", "target_protein_g", "protein_target_g"]);
  if (targetProteinG !== undefined) out.targetProteinG = targetProteinG;
  const targetCarbsG = pickNum(raw, ["targetCarbsG", "target_carbs_g", "carbs_target_g"]);
  if (targetCarbsG !== undefined) out.targetCarbsG = targetCarbsG;
  const targetFatG = pickNum(raw, ["targetFatG", "target_fat_g", "fat_target_g"]);
  if (targetFatG !== undefined) out.targetFatG = targetFatG;
  const sessionsPerWeek = pickNum(raw, ["sessionsPerWeek", "sessions_per_week", "weekly_sessions"]);
  if (sessionsPerWeek !== undefined) out.sessionsPerWeek = sessionsPerWeek;
  const injuryNotes = pickStr(raw, ["injuryNotes", "injury_notes", "injuries", "contraindications"]);
  if (injuryNotes) out.injuryNotes = injuryNotes;
  const allergyNotes = pickStr(raw, ["allergyNotes", "allergy_notes", "allergies"]);
  if (allergyNotes) out.allergyNotes = allergyNotes;
  const coachNotes = pickStr(raw, ["coachNotes", "coach_notes", "notes", "note"]);
  if (coachNotes) out.coachNotes = coachNotes;
  const pin = pickStr(raw, ["pin"]);
  if (pin) out.pin = pin;
  return Object.keys(out).length ? out : undefined;
}

function normalizeExercises(raw: unknown): PlanExercise[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanExercise[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRec(item)) continue;
    const name = pickStr(item, ["name", "exercise_name", "movement", "title"]);
    if (!name) continue;
    const rawSets = item.sets ?? item.set_count;
    const rawReps = item.reps ?? item.rep_range ?? item.duration;
    out.push({
      id: pickStr(item, ["id"]) || `ex-${i + 1}`,
      name,
      catalogId: pickStr(item, ["catalogId", "catalog_id"]) ?? null,
      section: pickStr(item, ["section", "block", "category", "part"]),
      sets: typeof rawSets === "number" || typeof rawSets === "string" ? rawSets : undefined,
      reps: typeof rawReps === "number" || typeof rawReps === "string" ? rawReps : undefined,
      weight: pickStr(item, ["weight", "load", "intensity"]),
      rpe: pickStr(item, ["rpe"]),
      restSeconds: pickNum(item, ["restSeconds", "rest_seconds", "rest_sec", "rest"]),
      cues: pickStrArray(item, ["cues", "key_points"]),
      notes: pickStr(item, ["notes", "note", "coach_notes", "tip"]),
    });
  }
  return out;
}

function normalizeDays(root: JsonRecord, fallbackDate?: string): NormalizedTrainingDayInput[] {
  const candidates = [
    root.days,
    root.training_days,
    root.plan_days,
    root.training_plan,
    root.workout_plan,
    root.plan,
  ];
  let rawList: unknown[] = [];
  for (const cand of candidates) {
    if (Array.isArray(cand)) {
      rawList = cand;
      break;
    }
    if (isRec(cand)) {
      if (Array.isArray(cand.days)) {
        rawList = cand.days;
        break;
      }
      if (Array.isArray(cand.sessions)) {
        rawList = cand.sessions;
        break;
      }
      if (Array.isArray(cand.exercises) || Array.isArray(cand.workouts)) {
        rawList = [cand];
        break;
      }
    }
  }

  const out: NormalizedTrainingDayInput[] = [];
  for (const item of rawList) {
    if (!isRec(item)) continue;
    const localDate = pickStr(item, ["localDate", "local_date", "date", "scheduled_date", "plan_date"]) || fallbackDate;
    if (!isDateString(localDate)) continue;
    const exercises = normalizeExercises(item.exercises ?? item.workouts ?? item.movements ?? item.items);
    out.push({
      localDate,
      title: pickStr(item, ["title", "theme", "name", "focus", "session_name"]) || "训练日",
      dayType: (pickStr(item, ["dayType", "day_type", "type"]) as DayType | undefined),
      dailyKcalTarget: pickNum(item, ["dailyKcalTarget", "daily_kcal_target", "target_kcal", "calories_target"]) ?? undefined,
      coachTip: pickStr(item, ["coachTip", "coach_tip", "coach_notes", "tip", "note"]),
      sourceRef: pickStr(item, ["sourceRef", "source_ref", "source"]),
      exercises,
    });
  }
  return out;
}

function normalizeMeal(raw: unknown, fallbackDate?: string): NormalizedMealInput | null {
  if (!isRec(raw)) return null;
  const rawItems = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.foods)
      ? raw.foods
      : Array.isArray(raw.dishes)
        ? raw.dishes
        : [];

  const items: MealLogItem[] = [];
  for (const entry of rawItems) {
    if (!isRec(entry)) continue;
    const name = pickStr(entry, ["name", "food_name", "food", "dish", "title"]);
    if (!name) continue;
    const grams = pickNum(entry, ["grams", "portion_g", "weight_g", "amount_g"]);
    const portion = pickStr(entry, ["portion", "serving", "portion_desc", "amount"]) ?? (grams !== undefined ? `${grams}g` : undefined);
    const kcal = pickNum(entry, ["kcal", "calories_kcal", "calories", "energy_kcal"]) ?? 0;
    items.push({
      name,
      portion,
      grams,
      kcal: Math.max(0, Math.round(kcal)),
      proteinG: pickNum(entry, ["proteinG", "protein_g", "protein"]),
      carbsG: pickNum(entry, ["carbsG", "carbs_g", "carbs", "carbohydrate_g"]),
      fatG: pickNum(entry, ["fatG", "fat_g", "fat"]),
      foodCatalogId: pickStr(entry, ["foodCatalogId", "food_catalog_id"]) ?? null,
    });
  }

  const totalRec = isRec(raw.total) ? raw.total : isRec(raw.totals) ? raw.totals : isRec(raw.nutrition_total) ? raw.nutrition_total : null;
  const totalKcal = pickNum(raw, ["totalKcal", "total_kcal", "calories_kcal", "kcal", "calories"])
    ?? (totalRec ? pickNum(totalRec, ["totalKcal", "total_kcal", "calories_kcal", "kcal", "calories"]) : undefined);
  const proteinG = pickNum(raw, ["proteinG", "protein_g", "protein"])
    ?? (totalRec ? pickNum(totalRec, ["proteinG", "protein_g", "protein"]) : undefined);
  const carbsG = pickNum(raw, ["carbsG", "carbs_g", "carbs", "carbohydrate_g"])
    ?? (totalRec ? pickNum(totalRec, ["carbsG", "carbs_g", "carbs", "carbohydrate_g"]) : undefined);
  const fatG = pickNum(raw, ["fatG", "fat_g", "fat"])
    ?? (totalRec ? pickNum(totalRec, ["fatG", "fat_g", "fat"]) : undefined);

  const localDate = pickStr(raw, ["localDate", "local_date", "recorded_date", "date"]) || fallbackDate;
  const mealType = pickStr(raw, ["mealType", "meal_type", "type"]) || "lunch";
  const mealTime = pickStr(raw, ["mealTime", "meal_time", "recorded_time", "time"]);
  const hydrationMl = pickNum(raw, ["hydration_ml", "hydrationMl", "water_ml"]);
  const baseNote = pickStr(raw, ["note", "notes", "user_note"]);
  const note = hydrationMl ? [baseNote, `饮水 ${hydrationMl}ml`].filter(Boolean).join(" · ") : baseNote;
  const coachFeedback = pickStr(raw, ["coachFeedback", "coach_feedback", "coach_notes", "feedback", "comment", "advice"]);
  const photoKey = pickStr(raw, ["photoKey", "photo_key"]);

  if (!items.length && totalKcal === undefined && !coachFeedback && !note) return null;

  return {
    localDate: isDateString(localDate) ? localDate : undefined,
    mealType,
    mealTime,
    items,
    totalKcal,
    proteinG,
    carbsG,
    fatG,
    note,
    coachFeedback,
    photoKey,
  };
}

function normalizeMeals(root: JsonRecord, fallbackDate?: string): NormalizedMealInput[] {
  const candidates = [
    root.meals,
    root.diet_records,
    root.diet_logs,
    root.meal_logs,
    root.nutrition_records,
    root.records,
  ];
  let rawList: unknown[] = [];
  for (const cand of candidates) {
    if (Array.isArray(cand)) {
      rawList = cand;
      break;
    }
  }
  if (!rawList.length) {
    const single = root.meal ?? root.diet_record;
    if (isRec(single)) rawList = [single];
  }
  const out: NormalizedMealInput[] = [];
  for (const entry of rawList) {
    const parsed = normalizeMeal(entry, fallbackDate);
    if (parsed) out.push(parsed);
  }
  return out;
}

function normalizeReview(root: JsonRecord): NormalizedReviewInput | undefined {
  const raw =
    root.review ??
    root.phase_review ??
    root.weekly_review ??
    root.daily_review ??
    (Array.isArray(root.reviews) ? root.reviews[0] : undefined);
  if (!isRec(raw)) return undefined;
  const summary = pickStr(raw, ["summary", "content", "body", "review_text", "comment"]);
  if (!summary) return undefined;
  return {
    periodType: pickStr(raw, ["periodType", "period_type", "type"]) as ReviewPeriodType | undefined,
    startDate: pickStr(raw, ["startDate", "start_date"]),
    endDate: pickStr(raw, ["endDate", "end_date"]),
    title: pickStr(raw, ["title", "heading"]),
    summary,
    highlights: pickStrArray(raw, ["highlights", "wins", "positives"]),
    nextAdjustments: pickStr(raw, ["nextAdjustments", "next_adjustments", "next_steps", "recommendations", "adjustments"]),
  };
}

export function normalizeImportBundle(raw: JsonRecord): NormalizedImportBundle {
  const fallbackDate = pickStr(raw, ["exported_at", "exportedAt", "date", "localDate", "local_date"]);
  const safeFallbackDate = isDateString(fallbackDate) ? fallbackDate : undefined;

  const member = normalizeMember(raw.member ?? raw.client_profile ?? raw.client ?? raw.profile);
  const sourceRef =
    pickStr(raw, ["sourceRef", "source_ref", "source"]) ??
    (isRec(raw.training_plan) ? pickStr(raw.training_plan, ["sourceRef", "source_ref", "title"]) : undefined);
  const days = normalizeDays(raw, safeFallbackDate);
  const meals = normalizeMeals(raw, safeFallbackDate);
  const review = normalizeReview(raw);

  return { member, sourceRef, days, meals, review };
}
