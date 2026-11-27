import { exerciseCatalog, exerciseCatalogById, foodCatalog, foodCatalogById } from "../../packages/catalogs/src/index";
import type { EnrichedPlanExercise, MealLogItem, PlanExercise, PlannedMeal } from "./types";

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[\s·\-_()（）/+,，。:：]/g, "");
}

const exerciseByNormalized = new Map(
  exerciseCatalog.map((entry) => [normalizeName(entry.name), entry]),
);

const foodByNormalized = new Map(
  foodCatalog.map((entry) => [normalizeName(entry.name), entry]),
);

const exerciseKeywordPatterns: Array<[RegExp, string]> = [
  [/高脚杯深蹲|goblet\s*squat/i, "ex-goblet-squat"],
  [/深蹲|squat/i, "ex-bodyweight-squat"],
  [/保加利亚|分腿蹲|split\s*squat/i, "ex-split-squat"],
  [/弓步|lunge/i, "ex-dumbbell-lunge"],
  [/罗马尼亚硬拉|rdl|romanian/i, "ex-romanian-deadlift"],
  [/硬拉|deadlift/i, "ex-dumbbell-deadlift"],
  [/臀桥|glute\s*bridge|hip\s*thrust/i, "ex-glute-bridge"],
  [/单臂.*划船|哑铃划船|dumbbell\s*row/i, "ex-dumbbell-row"],
  [/划船|row/i, "ex-dumbbell-row"],
  [/俯卧撑|push[\s-]*up/i, "ex-pushup"],
  [/卧推|chest\s*press|bench\s*press/i, "ex-floor-press"],
  [/推举|shoulder\s*press|overhead\s*press/i, "ex-shoulder-press"],
  [/侧平举|lateral\s*raise/i, "ex-lateral-raise"],
  [/弯举|bicep\s*curl|curl/i, "ex-bicep-curl"],
  [/臂屈伸|dip/i, "ex-chair-dip"],
  [/卷腹|crunch/i, "ex-crunch"],
  [/死虫|dead\s*bug/i, "ex-dead-bug"],
  [/平板支撑|plank/i, "ex-plank"],
  [/登山|mountain\s*climber/i, "ex-mountain-climber"],
  [/开合跳|jumping\s*jack/i, "ex-jumping-jack"],
  [/提踵|calf\s*raise/i, "ex-calf-raise"],
  [/拉伸|伸展|stretch/i, "ex-hamstring-stretch"],
  [/快走|散步|跑步|有氧|walk|jog|cardio/i, "ex-walk"],
];

export function matchExerciseCatalogId(name: string, explicitId?: string | null): string | null {
  if (explicitId && exerciseCatalogById.has(explicitId)) return explicitId;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const normalized = normalizeName(trimmed);
  const exact = exerciseByNormalized.get(normalized);
  if (exact) return exact.id;
  for (const entry of exerciseCatalog) {
    const entryNorm = normalizeName(entry.name);
    if (normalized.includes(entryNorm) || entryNorm.includes(normalized)) {
      return entry.id;
    }
  }
  for (const [pattern, id] of exerciseKeywordPatterns) {
    if (pattern.test(trimmed) && exerciseCatalogById.has(id)) {
      return id;
    }
  }
  return null;
}

export function matchFoodCatalogId(name: string, explicitId?: string | null): string | null {
  if (explicitId && foodCatalogById.has(explicitId)) return explicitId;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const normalized = normalizeName(trimmed);
  const exact = foodByNormalized.get(normalized);
  if (exact) return exact.id;
  for (const entry of foodCatalog) {
    const entryNorm = normalizeName(entry.name);
    if (normalized.includes(entryNorm) || entryNorm.includes(normalized)) {
      return entry.id;
    }
  }
  return null;
}

export function normalizePlanExercises(exercises: PlanExercise[]): PlanExercise[] {
  return exercises.map((item, index) => {
    const catalogId = matchExerciseCatalogId(item.name, item.catalogId);
    return {
      ...item,
      id: item.id?.trim() || `ex-${index + 1}`,
      name: item.name.trim() || (catalogId ? exerciseCatalogById.get(catalogId)!.name : `动作 ${index + 1}`),
      catalogId,
      cues: Array.isArray(item.cues) ? item.cues.map((c) => String(c).trim()).filter(Boolean) : undefined,
    };
  });
}

export function enrichPlanExercises(exercises: PlanExercise[]): EnrichedPlanExercise[] {
  return exercises.map((item) => {
    const catalogId = matchExerciseCatalogId(item.name, item.catalogId);
    const entry = catalogId ? exerciseCatalogById.get(catalogId) : undefined;
    return {
      ...item,
      catalogId,
      pattern: entry?.pattern ?? null,
      target: entry?.target ?? "",
      equipment: entry?.equipment ?? "",
      cues: item.cues?.length ? item.cues : (entry?.cues ?? []),
      steps: entry?.steps ?? [],
      catalogName: entry?.name ?? null,
    };
  });
}

export function normalizePlannedMeals(meals: PlannedMeal[]): PlannedMeal[] {
  return meals.map((meal) => {
    const foods = (meal.foods ?? []).map((food) => {
      const foodCatalogId = matchFoodCatalogId(food.name, food.foodCatalogId);
      const entry = foodCatalogId ? foodCatalogById.get(foodCatalogId) : undefined;
      const kcal = typeof food.kcal === "number"
        ? Math.round(food.kcal)
        : (entry && typeof food.grams === "number" ? Math.round((entry.kcalPer100g * food.grams) / 100) : undefined);
      return {
        ...food,
        name: food.name.trim() || entry?.name || "食物",
        foodCatalogId,
        kcal,
      };
    });
    const computedKcal = foods.reduce((sum, f) => sum + (f.kcal ?? 0), 0);
    return {
      ...meal,
      foods,
      totalKcal: typeof meal.totalKcal === "number" ? Math.round(meal.totalKcal) : computedKcal,
    };
  });
}

export function normalizeMealItems(items: MealLogItem[]): MealLogItem[] {
  return items.map((item) => {
    const foodCatalogId = matchFoodCatalogId(item.name, item.foodCatalogId);
    return {
      ...item,
      name: item.name.trim() || "食物",
      kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
      proteinG: item.proteinG !== undefined ? Math.max(0, Math.round(Number(item.proteinG) * 10) / 10) : undefined,
      carbsG: item.carbsG !== undefined ? Math.max(0, Math.round(Number(item.carbsG) * 10) / 10) : undefined,
      fatG: item.fatG !== undefined ? Math.max(0, Math.round(Number(item.fatG) * 10) / 10) : undefined,
      foodCatalogId,
    };
  });
}
