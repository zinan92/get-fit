import type {
  ActorType,
  DayType,
  EnergyLevel,
  HungerLevel,
  MealLogItem,
  MealStatus,
  MealType,
  MemberStatus,
  PainLevel,
  PlanExercise,
  PlannedMeal,
  ReviewPeriodType,
  WorkbenchActivityLog,
  WorkbenchCheckin,
  WorkbenchFeedback,
  WorkbenchMealLog,
  WorkbenchMember,
  WorkbenchReview,
  WorkbenchTrainingDay,
} from "./types";

export interface WorkbenchRepo {
  listMembers(): Promise<WorkbenchMember[]>;
  getMemberById(id: string): Promise<WorkbenchMember | null>;
  getMemberByAccessToken(accessToken: string): Promise<WorkbenchMember | null>;
  saveMember(member: WorkbenchMember): Promise<WorkbenchMember>;
  deleteMember(id: string): Promise<{ deleted: boolean; photoKeys: string[] }>;

  getTrainingDay(memberId: string, localDate: string): Promise<WorkbenchTrainingDay | null>;
  listTrainingDays(memberId: string, fromDate?: string, toDate?: string): Promise<WorkbenchTrainingDay[]>;
  upsertTrainingDay(day: WorkbenchTrainingDay): Promise<WorkbenchTrainingDay>;

  getMealLogById(id: string): Promise<WorkbenchMealLog | null>;
  listMealLogs(options: { memberId?: string; localDate?: string; fromDate?: string; toDate?: string; status?: MealStatus }): Promise<WorkbenchMealLog[]>;
  saveMealLog(meal: WorkbenchMealLog): Promise<WorkbenchMealLog>;
  deleteMealLog(id: string): Promise<boolean>;

  listCheckins(memberId: string, options?: { localDate?: string; fromDate?: string; toDate?: string }): Promise<WorkbenchCheckin[]>;
  upsertCheckin(checkin: WorkbenchCheckin): Promise<WorkbenchCheckin>;

  getFeedback(memberId: string, localDate: string): Promise<WorkbenchFeedback | null>;
  listFeedback(memberId: string, fromDate?: string, toDate?: string): Promise<WorkbenchFeedback[]>;
  upsertFeedback(feedback: WorkbenchFeedback): Promise<WorkbenchFeedback>;

  listReviews(memberId: string, limit?: number): Promise<WorkbenchReview[]>;
  saveReview(review: WorkbenchReview): Promise<WorkbenchReview>;

  listActivityLogs(options?: { memberId?: string; limit?: number }): Promise<WorkbenchActivityLog[]>;
  appendActivityLog(log: WorkbenchActivityLog): Promise<WorkbenchActivityLog>;
}

export interface MediaStorage {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ data: Uint8Array; contentType: string } | null>;
  delete(key: string): Promise<void>;
}

export class MemoryMediaStorage implements MediaStorage {
  private items = new Map<string, { data: Uint8Array; contentType: string }>();

  async put(key: string, data: Uint8Array, contentType: string): Promise<void> {
    this.items.set(key, { data: new Uint8Array(data), contentType });
  }

  async get(key: string): Promise<{ data: Uint8Array; contentType: string } | null> {
    const found = this.items.get(key);
    return found ? { data: new Uint8Array(found.data), contentType: found.contentType } : null;
  }

  async delete(key: string): Promise<void> {
    this.items.delete(key);
  }
}

export class R2MediaStorage implements MediaStorage {
  constructor(private bucket: R2Bucket) {}

  async put(key: string, data: Uint8Array, contentType: string): Promise<void> {
    await this.bucket.put(key, data, { httpMetadata: { contentType } });
  }

  async get(key: string): Promise<{ data: Uint8Array; contentType: string } | null> {
    const object = await this.bucket.get(key);
    if (!object) return null;
    const buffer = await object.arrayBuffer();
    return {
      data: new Uint8Array(buffer),
      contentType: object.httpMetadata?.contentType || "image/jpeg",
    };
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }
}

const bootstrappedMediaDbs = new WeakSet<D1Database>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export class D1MediaStorage implements MediaStorage {
  constructor(private db: D1Database) {}

  private async ensureReady(): Promise<void> {
    if (bootstrappedMediaDbs.has(this.db)) return;
    await this.db
      .prepare(
        `CREATE TABLE IF NOT EXISTS wb_media (
          key TEXT PRIMARY KEY,
          content_type TEXT NOT NULL,
          data_base64 TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
      )
      .run();
    bootstrappedMediaDbs.add(this.db);
  }

  async put(key: string, data: Uint8Array, contentType: string): Promise<void> {
    await this.ensureReady();
    await this.db
      .prepare(
        `INSERT INTO wb_media (key, content_type, data_base64, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET content_type = excluded.content_type, data_base64 = excluded.data_base64`,
      )
      .bind(key, contentType, bytesToBase64(data), new Date().toISOString())
      .run();
  }

  async get(key: string): Promise<{ data: Uint8Array; contentType: string } | null> {
    await this.ensureReady();
    const row = await this.db
      .prepare("SELECT content_type, data_base64 FROM wb_media WHERE key = ?")
      .bind(key)
      .first<{ content_type: string; data_base64: string }>();
    if (!row) return null;
    return { data: base64ToBytes(row.data_base64), contentType: row.content_type };
  }

  async delete(key: string): Promise<void> {
    await this.ensureReady();
    await this.db.prepare("DELETE FROM wb_media WHERE key = ?").bind(key).run();
  }
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const BOOTSTRAP_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS wb_members (
    id TEXT PRIMARY KEY,
    access_token TEXT NOT NULL UNIQUE,
    pin_hash TEXT,
    display_name TEXT NOT NULL,
    avatar_text TEXT NOT NULL DEFAULT 'M',
    status TEXT NOT NULL DEFAULT 'active',
    goal TEXT NOT NULL DEFAULT '减脂塑形',
    height_cm REAL,
    weight_kg REAL,
    target_kcal INTEGER NOT NULL DEFAULT 1700,
    target_protein_g INTEGER NOT NULL DEFAULT 110,
    target_carbs_g INTEGER NOT NULL DEFAULT 170,
    target_fat_g INTEGER NOT NULL DEFAULT 55,
    sessions_per_week INTEGER NOT NULL DEFAULT 3,
    injury_notes TEXT NOT NULL DEFAULT '',
    allergy_notes TEXT NOT NULL DEFAULT '',
    coach_notes TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT 'coach',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wb_training_days (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    title TEXT NOT NULL,
    day_type TEXT NOT NULL DEFAULT 'training',
    exercises_json TEXT NOT NULL DEFAULT '[]',
    planned_meals_json TEXT NOT NULL DEFAULT '[]',
    daily_kcal_target INTEGER,
    coach_tip TEXT NOT NULL DEFAULT '',
    source_ref TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT 'agent',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(member_id, local_date)
  )`,
  `CREATE TABLE IF NOT EXISTS wb_meal_logs (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    meal_type TEXT NOT NULL DEFAULT 'lunch',
    meal_time TEXT NOT NULL DEFAULT '',
    photo_key TEXT,
    status TEXT NOT NULL DEFAULT 'calculated',
    items_json TEXT NOT NULL DEFAULT '[]',
    total_kcal INTEGER NOT NULL DEFAULT 0,
    protein_g REAL NOT NULL DEFAULT 0,
    carbs_g REAL NOT NULL DEFAULT 0,
    fat_g REAL NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    coach_feedback TEXT NOT NULL DEFAULT '',
    logged_by TEXT NOT NULL DEFAULT 'agent',
    calculated_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wb_checkins (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    item_key TEXT NOT NULL,
    item_type TEXT NOT NULL DEFAULT 'exercise',
    completed INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(member_id, local_date, item_key)
  )`,
  `CREATE TABLE IF NOT EXISTS wb_feedback (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    pain_level TEXT NOT NULL DEFAULT 'none',
    energy_level TEXT NOT NULL DEFAULT 'normal',
    hunger_level TEXT NOT NULL DEFAULT 'normal',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(member_id, local_date)
  )`,
  `CREATE TABLE IF NOT EXISTS wb_reviews (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    period_type TEXT NOT NULL DEFAULT 'weekly',
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '阶段复盘',
    summary TEXT NOT NULL,
    highlights_json TEXT NOT NULL DEFAULT '[]',
    next_adjustments TEXT NOT NULL DEFAULT '',
    author_type TEXT NOT NULL DEFAULT 'agent',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wb_activity_logs (
    id TEXT PRIMARY KEY,
    member_id TEXT,
    actor_type TEXT NOT NULL,
    action TEXT NOT NULL,
    summary TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
];

type MemberRow = {
  id: string;
  access_token: string;
  pin_hash: string | null;
  display_name: string;
  avatar_text: string;
  status: string;
  goal: string;
  height_cm: number | null;
  weight_kg: number | null;
  target_kcal: number;
  target_protein_g: number;
  target_carbs_g: number;
  target_fat_g: number;
  sessions_per_week: number;
  injury_notes: string;
  allergy_notes: string;
  coach_notes: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
};

type TrainingDayRow = {
  id: string;
  member_id: string;
  local_date: string;
  title: string;
  day_type: string;
  exercises_json: string;
  planned_meals_json: string;
  daily_kcal_target: number | null;
  coach_tip: string;
  source_ref: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
};

type MealLogRow = {
  id: string;
  member_id: string;
  local_date: string;
  meal_type: string;
  meal_time: string;
  photo_key: string | null;
  status: string;
  items_json: string;
  total_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  note: string;
  coach_feedback: string;
  logged_by: string;
  calculated_by: string | null;
  created_at: string;
  updated_at: string;
};

type CheckinRow = {
  id: string;
  member_id: string;
  local_date: string;
  item_key: string;
  item_type: string;
  completed: number;
  note: string;
  created_at: string;
  updated_at: string;
};

type FeedbackRow = {
  id: string;
  member_id: string;
  local_date: string;
  pain_level: string;
  energy_level: string;
  hunger_level: string;
  note: string;
  created_at: string;
  updated_at: string;
};

type ReviewRow = {
  id: string;
  member_id: string;
  period_type: string;
  start_date: string;
  end_date: string;
  title: string;
  summary: string;
  highlights_json: string;
  next_adjustments: string;
  author_type: string;
  created_at: string;
  updated_at: string;
};

type ActivityRow = {
  id: string;
  member_id: string | null;
  actor_type: string;
  action: string;
  summary: string;
  payload_json: string;
  created_at: string;
};

function rowToMember(row: MemberRow): WorkbenchMember {
  return {
    id: row.id,
    accessToken: row.access_token,
    pinHash: row.pin_hash,
    displayName: row.display_name,
    avatarText: row.avatar_text,
    status: (row.status as MemberStatus) || "active",
    goal: row.goal,
    heightCm: row.height_cm,
    weightKg: row.weight_kg,
    targetKcal: row.target_kcal,
    targetProteinG: row.target_protein_g,
    targetCarbsG: row.target_carbs_g,
    targetFatG: row.target_fat_g,
    sessionsPerWeek: row.sessions_per_week,
    injuryNotes: row.injury_notes,
    allergyNotes: row.allergy_notes,
    coachNotes: row.coach_notes,
    updatedBy: (row.updated_by as ActorType) || "coach",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTrainingDay(row: TrainingDayRow): WorkbenchTrainingDay {
  return {
    id: row.id,
    memberId: row.member_id,
    localDate: row.local_date,
    title: row.title,
    dayType: (row.day_type as DayType) || "training",
    exercises: parseJson<PlanExercise[]>(row.exercises_json, []),
    plannedMeals: parseJson<PlannedMeal[]>(row.planned_meals_json, []),
    dailyKcalTarget: row.daily_kcal_target,
    coachTip: row.coach_tip,
    sourceRef: row.source_ref,
    updatedBy: (row.updated_by as ActorType) || "agent",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMealLog(row: MealLogRow): WorkbenchMealLog {
  return {
    id: row.id,
    memberId: row.member_id,
    localDate: row.local_date,
    mealType: (row.meal_type as MealType) || "lunch",
    mealTime: row.meal_time,
    photoKey: row.photo_key,
    status: (row.status as MealStatus) || "calculated",
    items: parseJson<MealLogItem[]>(row.items_json, []),
    totalKcal: row.total_kcal,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    note: row.note,
    coachFeedback: row.coach_feedback,
    loggedBy: (row.logged_by as ActorType) || "agent",
    calculatedBy: (row.calculated_by as ActorType | null) ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToCheckin(row: CheckinRow): WorkbenchCheckin {
  return {
    id: row.id,
    memberId: row.member_id,
    localDate: row.local_date,
    itemKey: row.item_key,
    itemType: (row.item_type as WorkbenchCheckin["itemType"]) || "exercise",
    completed: Boolean(row.completed),
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToFeedback(row: FeedbackRow): WorkbenchFeedback {
  return {
    id: row.id,
    memberId: row.member_id,
    localDate: row.local_date,
    painLevel: (row.pain_level as PainLevel) || "none",
    energyLevel: (row.energy_level as EnergyLevel) || "normal",
    hungerLevel: (row.hunger_level as HungerLevel) || "normal",
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToReview(row: ReviewRow): WorkbenchReview {
  return {
    id: row.id,
    memberId: row.member_id,
    periodType: (row.period_type as ReviewPeriodType) || "weekly",
    startDate: row.start_date,
    endDate: row.end_date,
    title: row.title,
    summary: row.summary,
    highlights: parseJson<string[]>(row.highlights_json, []),
    nextAdjustments: row.next_adjustments,
    authorType: (row.author_type as "agent" | "coach") || "agent",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToActivity(row: ActivityRow): WorkbenchActivityLog {
  return {
    id: row.id,
    memberId: row.member_id,
    actorType: (row.actor_type as ActorType) || "agent",
    action: row.action,
    summary: row.summary,
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    createdAt: row.created_at,
  };
}

const bootstrappedDbs = new WeakSet<D1Database>();

export class D1WorkbenchRepo implements WorkbenchRepo {
  constructor(private db: D1Database) {}

  private async ensureReady(): Promise<void> {
    if (bootstrappedDbs.has(this.db)) return;
    for (const stmt of BOOTSTRAP_STATEMENTS) {
      await this.db.prepare(stmt).run();
    }
    bootstrappedDbs.add(this.db);
  }

  async listMembers(): Promise<WorkbenchMember[]> {
    await this.ensureReady();
    const res = await this.db.prepare("SELECT * FROM wb_members ORDER BY created_at DESC").all<MemberRow>();
    return (res.results ?? []).map(rowToMember);
  }

  async getMemberById(id: string): Promise<WorkbenchMember | null> {
    await this.ensureReady();
    const row = await this.db.prepare("SELECT * FROM wb_members WHERE id = ?").bind(id).first<MemberRow>();
    return row ? rowToMember(row) : null;
  }

  async getMemberByAccessToken(accessToken: string): Promise<WorkbenchMember | null> {
    await this.ensureReady();
    const row = await this.db.prepare("SELECT * FROM wb_members WHERE access_token = ?").bind(accessToken).first<MemberRow>();
    return row ? rowToMember(row) : null;
  }

  async saveMember(member: WorkbenchMember): Promise<WorkbenchMember> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_members (
        id, access_token, pin_hash, display_name, avatar_text, status, goal,
        height_cm, weight_kg, target_kcal, target_protein_g, target_carbs_g, target_fat_g,
        sessions_per_week, injury_notes, allergy_notes, coach_notes, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        access_token = excluded.access_token,
        pin_hash = excluded.pin_hash,
        display_name = excluded.display_name,
        avatar_text = excluded.avatar_text,
        status = excluded.status,
        goal = excluded.goal,
        height_cm = excluded.height_cm,
        weight_kg = excluded.weight_kg,
        target_kcal = excluded.target_kcal,
        target_protein_g = excluded.target_protein_g,
        target_carbs_g = excluded.target_carbs_g,
        target_fat_g = excluded.target_fat_g,
        sessions_per_week = excluded.sessions_per_week,
        injury_notes = excluded.injury_notes,
        allergy_notes = excluded.allergy_notes,
        coach_notes = excluded.coach_notes,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`,
    ).bind(
      member.id,
      member.accessToken,
      member.pinHash,
      member.displayName,
      member.avatarText,
      member.status,
      member.goal,
      member.heightCm,
      member.weightKg,
      member.targetKcal,
      member.targetProteinG,
      member.targetCarbsG,
      member.targetFatG,
      member.sessionsPerWeek,
      member.injuryNotes,
      member.allergyNotes,
      member.coachNotes,
      member.updatedBy,
      member.createdAt,
      member.updatedAt,
    ).run();
    return member;
  }

  async deleteMember(id: string): Promise<{ deleted: boolean; photoKeys: string[] }> {
    await this.ensureReady();
    const mealsRes = await this.db
      .prepare("SELECT photo_key FROM wb_meal_logs WHERE member_id = ? AND photo_key IS NOT NULL")
      .bind(id)
      .all<{ photo_key: string }>();
    const photoKeys = (mealsRes.results ?? []).map((r) => r.photo_key).filter(Boolean);
    await this.db.prepare("DELETE FROM wb_training_days WHERE member_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM wb_meal_logs WHERE member_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM wb_checkins WHERE member_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM wb_feedback WHERE member_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM wb_reviews WHERE member_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM wb_activity_logs WHERE member_id = ?").bind(id).run();
    const res = (await this.db.prepare("DELETE FROM wb_members WHERE id = ?").bind(id).run()) as { meta?: { changes?: number } } | undefined;
    return { deleted: (res?.meta?.changes ?? 0) > 0, photoKeys };
  }

  async getTrainingDay(memberId: string, localDate: string): Promise<WorkbenchTrainingDay | null> {
    await this.ensureReady();
    const row = await this.db
      .prepare("SELECT * FROM wb_training_days WHERE member_id = ? AND local_date = ?")
      .bind(memberId, localDate)
      .first<TrainingDayRow>();
    return row ? rowToTrainingDay(row) : null;
  }

  async listTrainingDays(memberId: string, fromDate?: string, toDate?: string): Promise<WorkbenchTrainingDay[]> {
    await this.ensureReady();
    const clauses = ["member_id = ?"];
    const params: unknown[] = [memberId];
    if (fromDate) { clauses.push("local_date >= ?"); params.push(fromDate); }
    if (toDate) { clauses.push("local_date <= ?"); params.push(toDate); }
    const sql = `SELECT * FROM wb_training_days WHERE ${clauses.join(" AND ")} ORDER BY local_date ASC`;
    const res = await this.db.prepare(sql).bind(...params).all<TrainingDayRow>();
    return (res.results ?? []).map(rowToTrainingDay);
  }

  async upsertTrainingDay(day: WorkbenchTrainingDay): Promise<WorkbenchTrainingDay> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_training_days (
        id, member_id, local_date, title, day_type, exercises_json, planned_meals_json,
        daily_kcal_target, coach_tip, source_ref, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(member_id, local_date) DO UPDATE SET
        title = excluded.title,
        day_type = excluded.day_type,
        exercises_json = excluded.exercises_json,
        planned_meals_json = excluded.planned_meals_json,
        daily_kcal_target = excluded.daily_kcal_target,
        coach_tip = excluded.coach_tip,
        source_ref = excluded.source_ref,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`,
    ).bind(
      day.id,
      day.memberId,
      day.localDate,
      day.title,
      day.dayType,
      JSON.stringify(day.exercises),
      JSON.stringify(day.plannedMeals),
      day.dailyKcalTarget,
      day.coachTip,
      day.sourceRef,
      day.updatedBy,
      day.createdAt,
      day.updatedAt,
    ).run();
    return (await this.getTrainingDay(day.memberId, day.localDate)) ?? day;
  }

  async getMealLogById(id: string): Promise<WorkbenchMealLog | null> {
    await this.ensureReady();
    const row = await this.db.prepare("SELECT * FROM wb_meal_logs WHERE id = ?").bind(id).first<MealLogRow>();
    return row ? rowToMealLog(row) : null;
  }

  async listMealLogs(options: { memberId?: string; localDate?: string; fromDate?: string; toDate?: string; status?: MealStatus }): Promise<WorkbenchMealLog[]> {
    await this.ensureReady();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (options.memberId) { clauses.push("member_id = ?"); params.push(options.memberId); }
    if (options.localDate) { clauses.push("local_date = ?"); params.push(options.localDate); }
    if (options.fromDate) { clauses.push("local_date >= ?"); params.push(options.fromDate); }
    if (options.toDate) { clauses.push("local_date <= ?"); params.push(options.toDate); }
    if (options.status) { clauses.push("status = ?"); params.push(options.status); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const sql = `SELECT * FROM wb_meal_logs ${where} ORDER BY local_date DESC, created_at ASC`;
    const res = await this.db.prepare(sql).bind(...params).all<MealLogRow>();
    return (res.results ?? []).map(rowToMealLog);
  }

  async saveMealLog(meal: WorkbenchMealLog): Promise<WorkbenchMealLog> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_meal_logs (
        id, member_id, local_date, meal_type, meal_time, photo_key, status,
        items_json, total_kcal, protein_g, carbs_g, fat_g, note, coach_feedback,
        logged_by, calculated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        local_date = excluded.local_date,
        meal_type = excluded.meal_type,
        meal_time = excluded.meal_time,
        photo_key = excluded.photo_key,
        status = excluded.status,
        items_json = excluded.items_json,
        total_kcal = excluded.total_kcal,
        protein_g = excluded.protein_g,
        carbs_g = excluded.carbs_g,
        fat_g = excluded.fat_g,
        note = excluded.note,
        coach_feedback = excluded.coach_feedback,
        calculated_by = excluded.calculated_by,
        updated_at = excluded.updated_at`,
    ).bind(
      meal.id,
      meal.memberId,
      meal.localDate,
      meal.mealType,
      meal.mealTime,
      meal.photoKey,
      meal.status,
      JSON.stringify(meal.items),
      meal.totalKcal,
      meal.proteinG,
      meal.carbsG,
      meal.fatG,
      meal.note,
      meal.coachFeedback,
      meal.loggedBy,
      meal.calculatedBy,
      meal.createdAt,
      meal.updatedAt,
    ).run();
    return meal;
  }

  async deleteMealLog(id: string): Promise<boolean> {
    await this.ensureReady();
    const res = (await this.db.prepare("DELETE FROM wb_meal_logs WHERE id = ?").bind(id).run()) as { meta?: { changes?: number } } | undefined;
    return (res?.meta?.changes ?? 0) > 0;
  }

  async listCheckins(memberId: string, options?: { localDate?: string; fromDate?: string; toDate?: string }): Promise<WorkbenchCheckin[]> {
    await this.ensureReady();
    const clauses = ["member_id = ?"];
    const params: unknown[] = [memberId];
    if (options?.localDate) { clauses.push("local_date = ?"); params.push(options.localDate); }
    if (options?.fromDate) { clauses.push("local_date >= ?"); params.push(options.fromDate); }
    if (options?.toDate) { clauses.push("local_date <= ?"); params.push(options.toDate); }
    const sql = `SELECT * FROM wb_checkins WHERE ${clauses.join(" AND ")} ORDER BY local_date ASC`;
    const res = await this.db.prepare(sql).bind(...params).all<CheckinRow>();
    return (res.results ?? []).map(rowToCheckin);
  }

  async upsertCheckin(checkin: WorkbenchCheckin): Promise<WorkbenchCheckin> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_checkins (
        id, member_id, local_date, item_key, item_type, completed, note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(member_id, local_date, item_key) DO UPDATE SET
        item_type = excluded.item_type,
        completed = excluded.completed,
        note = excluded.note,
        updated_at = excluded.updated_at`,
    ).bind(
      checkin.id,
      checkin.memberId,
      checkin.localDate,
      checkin.itemKey,
      checkin.itemType,
      checkin.completed ? 1 : 0,
      checkin.note,
      checkin.createdAt,
      checkin.updatedAt,
    ).run();
    return checkin;
  }

  async getFeedback(memberId: string, localDate: string): Promise<WorkbenchFeedback | null> {
    await this.ensureReady();
    const row = await this.db
      .prepare("SELECT * FROM wb_feedback WHERE member_id = ? AND local_date = ?")
      .bind(memberId, localDate)
      .first<FeedbackRow>();
    return row ? rowToFeedback(row) : null;
  }

  async listFeedback(memberId: string, fromDate?: string, toDate?: string): Promise<WorkbenchFeedback[]> {
    await this.ensureReady();
    const clauses = ["member_id = ?"];
    const params: unknown[] = [memberId];
    if (fromDate) { clauses.push("local_date >= ?"); params.push(fromDate); }
    if (toDate) { clauses.push("local_date <= ?"); params.push(toDate); }
    const sql = `SELECT * FROM wb_feedback WHERE ${clauses.join(" AND ")} ORDER BY local_date DESC`;
    const res = await this.db.prepare(sql).bind(...params).all<FeedbackRow>();
    return (res.results ?? []).map(rowToFeedback);
  }

  async upsertFeedback(feedback: WorkbenchFeedback): Promise<WorkbenchFeedback> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_feedback (
        id, member_id, local_date, pain_level, energy_level, hunger_level, note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(member_id, local_date) DO UPDATE SET
        pain_level = excluded.pain_level,
        energy_level = excluded.energy_level,
        hunger_level = excluded.hunger_level,
        note = excluded.note,
        updated_at = excluded.updated_at`,
    ).bind(
      feedback.id,
      feedback.memberId,
      feedback.localDate,
      feedback.painLevel,
      feedback.energyLevel,
      feedback.hungerLevel,
      feedback.note,
      feedback.createdAt,
      feedback.updatedAt,
    ).run();
    return feedback;
  }

  async listReviews(memberId: string, limit = 20): Promise<WorkbenchReview[]> {
    await this.ensureReady();
    const res = await this.db
      .prepare("SELECT * FROM wb_reviews WHERE member_id = ? ORDER BY end_date DESC, created_at DESC LIMIT ?")
      .bind(memberId, limit)
      .all<ReviewRow>();
    return (res.results ?? []).map(rowToReview);
  }

  async saveReview(review: WorkbenchReview): Promise<WorkbenchReview> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_reviews (
        id, member_id, period_type, start_date, end_date, title, summary,
        highlights_json, next_adjustments, author_type, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        period_type = excluded.period_type,
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        title = excluded.title,
        summary = excluded.summary,
        highlights_json = excluded.highlights_json,
        next_adjustments = excluded.next_adjustments,
        author_type = excluded.author_type,
        updated_at = excluded.updated_at`,
    ).bind(
      review.id,
      review.memberId,
      review.periodType,
      review.startDate,
      review.endDate,
      review.title,
      review.summary,
      JSON.stringify(review.highlights),
      review.nextAdjustments,
      review.authorType,
      review.createdAt,
      review.updatedAt,
    ).run();
    return review;
  }

  async listActivityLogs(options?: { memberId?: string; limit?: number }): Promise<WorkbenchActivityLog[]> {
    await this.ensureReady();
    const limit = Math.min(Math.max(options?.limit ?? 30, 1), 200);
    if (options?.memberId) {
      const res = await this.db
        .prepare("SELECT * FROM wb_activity_logs WHERE member_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(options.memberId, limit)
        .all<ActivityRow>();
      return (res.results ?? []).map(rowToActivity);
    }
    const res = await this.db
      .prepare("SELECT * FROM wb_activity_logs ORDER BY created_at DESC LIMIT ?")
      .bind(limit)
      .all<ActivityRow>();
    return (res.results ?? []).map(rowToActivity);
  }

  async appendActivityLog(log: WorkbenchActivityLog): Promise<WorkbenchActivityLog> {
    await this.ensureReady();
    await this.db.prepare(
      `INSERT INTO wb_activity_logs (id, member_id, actor_type, action, summary, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      log.id,
      log.memberId,
      log.actorType,
      log.action,
      log.summary,
      JSON.stringify(log.payload),
      log.createdAt,
    ).run();
    return log;
  }
}

export class MemoryWorkbenchRepo implements WorkbenchRepo {
  private members = new Map<string, WorkbenchMember>();
  private trainingDays = new Map<string, WorkbenchTrainingDay>();
  private mealLogs = new Map<string, WorkbenchMealLog>();
  private checkins = new Map<string, WorkbenchCheckin>();
  private feedback = new Map<string, WorkbenchFeedback>();
  private reviews = new Map<string, WorkbenchReview>();
  private activities: WorkbenchActivityLog[] = [];

  async listMembers(): Promise<WorkbenchMember[]> {
    return [...this.members.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getMemberById(id: string): Promise<WorkbenchMember | null> {
    return this.members.get(id) ?? null;
  }

  async getMemberByAccessToken(accessToken: string): Promise<WorkbenchMember | null> {
    return [...this.members.values()].find((m) => m.accessToken === accessToken) ?? null;
  }

  async saveMember(member: WorkbenchMember): Promise<WorkbenchMember> {
    this.members.set(member.id, structuredClone(member));
    return member;
  }

  async deleteMember(id: string): Promise<{ deleted: boolean; photoKeys: string[] }> {
    const photoKeys: string[] = [];
    for (const [k, v] of this.mealLogs.entries()) {
      if (v.memberId === id) {
        if (v.photoKey) photoKeys.push(v.photoKey);
        this.mealLogs.delete(k);
      }
    }
    for (const [k, v] of this.trainingDays.entries()) {
      if (v.memberId === id) this.trainingDays.delete(k);
    }
    for (const [k, v] of this.checkins.entries()) {
      if (v.memberId === id) this.checkins.delete(k);
    }
    for (const [k, v] of this.feedback.entries()) {
      if (v.memberId === id) this.feedback.delete(k);
    }
    for (const [k, v] of this.reviews.entries()) {
      if (v.memberId === id) this.reviews.delete(k);
    }
    this.activities = this.activities.filter((a) => a.memberId !== id);
    const deleted = this.members.delete(id);
    return { deleted, photoKeys };
  }

  async getTrainingDay(memberId: string, localDate: string): Promise<WorkbenchTrainingDay | null> {
    return this.trainingDays.get(`${memberId}:${localDate}`) ?? null;
  }

  async listTrainingDays(memberId: string, fromDate?: string, toDate?: string): Promise<WorkbenchTrainingDay[]> {
    return [...this.trainingDays.values()]
      .filter((day) => day.memberId === memberId && (!fromDate || day.localDate >= fromDate) && (!toDate || day.localDate <= toDate))
      .sort((a, b) => a.localDate.localeCompare(b.localDate));
  }

  async upsertTrainingDay(day: WorkbenchTrainingDay): Promise<WorkbenchTrainingDay> {
    const key = `${day.memberId}:${day.localDate}`;
    const existing = this.trainingDays.get(key);
    const saved = existing ? { ...day, id: existing.id, createdAt: existing.createdAt } : day;
    this.trainingDays.set(key, structuredClone(saved));
    return saved;
  }

  async getMealLogById(id: string): Promise<WorkbenchMealLog | null> {
    return this.mealLogs.get(id) ?? null;
  }

  async listMealLogs(options: { memberId?: string; localDate?: string; fromDate?: string; toDate?: string; status?: MealStatus }): Promise<WorkbenchMealLog[]> {
    return [...this.mealLogs.values()]
      .filter((meal) => {
        if (options.memberId && meal.memberId !== options.memberId) return false;
        if (options.localDate && meal.localDate !== options.localDate) return false;
        if (options.fromDate && meal.localDate < options.fromDate) return false;
        if (options.toDate && meal.localDate > options.toDate) return false;
        if (options.status && meal.status !== options.status) return false;
        return true;
      })
      .sort((a, b) => b.localDate.localeCompare(a.localDate) || a.createdAt.localeCompare(b.createdAt));
  }

  async saveMealLog(meal: WorkbenchMealLog): Promise<WorkbenchMealLog> {
    this.mealLogs.set(meal.id, structuredClone(meal));
    return meal;
  }

  async deleteMealLog(id: string): Promise<boolean> {
    return this.mealLogs.delete(id);
  }

  async listCheckins(memberId: string, options?: { localDate?: string; fromDate?: string; toDate?: string }): Promise<WorkbenchCheckin[]> {
    return [...this.checkins.values()]
      .filter((c) => {
        if (c.memberId !== memberId) return false;
        if (options?.localDate && c.localDate !== options.localDate) return false;
        if (options?.fromDate && c.localDate < options.fromDate) return false;
        if (options?.toDate && c.localDate > options.toDate) return false;
        return true;
      })
      .sort((a, b) => a.localDate.localeCompare(b.localDate));
  }

  async upsertCheckin(checkin: WorkbenchCheckin): Promise<WorkbenchCheckin> {
    const key = `${checkin.memberId}:${checkin.localDate}:${checkin.itemKey}`;
    const existing = this.checkins.get(key);
    const saved = existing ? { ...checkin, id: existing.id, createdAt: existing.createdAt } : checkin;
    this.checkins.set(key, structuredClone(saved));
    return saved;
  }

  async getFeedback(memberId: string, localDate: string): Promise<WorkbenchFeedback | null> {
    return this.feedback.get(`${memberId}:${localDate}`) ?? null;
  }

  async listFeedback(memberId: string, fromDate?: string, toDate?: string): Promise<WorkbenchFeedback[]> {
    return [...this.feedback.values()]
      .filter((f) => f.memberId === memberId && (!fromDate || f.localDate >= fromDate) && (!toDate || f.localDate <= toDate))
      .sort((a, b) => b.localDate.localeCompare(a.localDate));
  }

  async upsertFeedback(feedback: WorkbenchFeedback): Promise<WorkbenchFeedback> {
    const key = `${feedback.memberId}:${feedback.localDate}`;
    const existing = this.feedback.get(key);
    const saved = existing ? { ...feedback, id: existing.id, createdAt: existing.createdAt } : feedback;
    this.feedback.set(key, structuredClone(saved));
    return saved;
  }

  async listReviews(memberId: string, limit = 20): Promise<WorkbenchReview[]> {
    return [...this.reviews.values()]
      .filter((r) => r.memberId === memberId)
      .sort((a, b) => b.endDate.localeCompare(a.endDate) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async saveReview(review: WorkbenchReview): Promise<WorkbenchReview> {
    this.reviews.set(review.id, structuredClone(review));
    return review;
  }

  async listActivityLogs(options?: { memberId?: string; limit?: number }): Promise<WorkbenchActivityLog[]> {
    const limit = Math.min(Math.max(options?.limit ?? 30, 1), 200);
    return this.activities
      .filter((a) => !options?.memberId || a.memberId === options.memberId)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async appendActivityLog(log: WorkbenchActivityLog): Promise<WorkbenchActivityLog> {
    this.activities.push(structuredClone(log));
    if (this.activities.length > 1000) this.activities.splice(0, this.activities.length - 1000);
    return log;
  }
}
