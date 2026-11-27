import type { MovementPattern } from "../../packages/catalogs/src/index";

export type ActorType = "agent" | "coach" | "member";
export type MemberStatus = "active" | "paused" | "archived";
export type DayType = "training" | "recovery" | "rest";
export type MealType = "breakfast" | "lunch" | "dinner" | "snack";
export type MealStatus = "pending" | "calculated";
export type PainLevel = "none" | "mild" | "moderate" | "severe";
export type EnergyLevel = "low" | "normal" | "high";
export type HungerLevel = "low" | "normal" | "high";
export type ReviewPeriodType = "daily" | "weekly" | "phase";

export type PlanExercise = {
  id: string;
  name: string;
  catalogId?: string | null;
  section?: string;
  sets?: number | string;
  reps?: number | string;
  weight?: string;
  rpe?: string;
  restSeconds?: number;
  cues?: string[];
  notes?: string;
};

export type EnrichedPlanExercise = PlanExercise & {
  pattern: MovementPattern | null;
  target: string;
  equipment: string;
  steps: string[];
  catalogName: string | null;
};

export type PlannedMealFood = {
  name: string;
  foodCatalogId?: string | null;
  portion?: string;
  grams?: number;
  kcal?: number;
};

export type PlannedMeal = {
  mealType: MealType;
  label?: string;
  time?: string;
  note?: string;
  foods: PlannedMealFood[];
  totalKcal?: number;
};

export type MealLogItem = {
  name: string;
  portion?: string;
  grams?: number;
  kcal: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  foodCatalogId?: string | null;
};

export type WorkbenchMember = {
  id: string;
  accessToken: string;
  pinHash: string | null;
  displayName: string;
  avatarText: string;
  status: MemberStatus;
  goal: string;
  heightCm: number | null;
  weightKg: number | null;
  targetKcal: number;
  targetProteinG: number;
  targetCarbsG: number;
  targetFatG: number;
  sessionsPerWeek: number;
  injuryNotes: string;
  allergyNotes: string;
  coachNotes: string;
  updatedBy: ActorType;
  createdAt: string;
  updatedAt: string;
};

export type PublicMemberView = Omit<WorkbenchMember, "pinHash"> & {
  pinEnabled: boolean;
  profilePath: string;
};

export type WorkbenchTrainingDay = {
  id: string;
  memberId: string;
  localDate: string;
  title: string;
  dayType: DayType;
  exercises: PlanExercise[];
  plannedMeals: PlannedMeal[];
  dailyKcalTarget: number | null;
  coachTip: string;
  sourceRef: string;
  updatedBy: ActorType;
  createdAt: string;
  updatedAt: string;
};

export type WorkbenchMealLog = {
  id: string;
  memberId: string;
  localDate: string;
  mealType: MealType;
  mealTime: string;
  photoKey: string | null;
  status: MealStatus;
  items: MealLogItem[];
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  note: string;
  coachFeedback: string;
  loggedBy: ActorType;
  calculatedBy: ActorType | null;
  createdAt: string;
  updatedAt: string;
};

export type WorkbenchCheckin = {
  id: string;
  memberId: string;
  localDate: string;
  itemKey: string;
  itemType: "exercise" | "meal" | "water";
  completed: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkbenchFeedback = {
  id: string;
  memberId: string;
  localDate: string;
  painLevel: PainLevel;
  energyLevel: EnergyLevel;
  hungerLevel: HungerLevel;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkbenchReview = {
  id: string;
  memberId: string;
  periodType: ReviewPeriodType;
  startDate: string;
  endDate: string;
  title: string;
  summary: string;
  highlights: string[];
  nextAdjustments: string;
  authorType: "agent" | "coach";
  createdAt: string;
  updatedAt: string;
};

export type WorkbenchActivityLog = {
  id: string;
  memberId: string | null;
  actorType: ActorType;
  action: string;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type WorkbenchEnv = {
  DB?: D1Database;
  MEDIA?: R2Bucket;
  AGENT_API_KEY?: string;
  COACH_TOKEN?: string;
  COACH_ACCESS_USER_ID?: string;
  DATA_ENCRYPTION_KEY?: string;
  DEV_MODE?: string;
};
