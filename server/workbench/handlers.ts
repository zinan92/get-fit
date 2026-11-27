import { enrichPlanExercises, normalizeMealItems, normalizePlanExercises, normalizePlannedMeals } from "./catalog-match";
import { normalizeImportBundle } from "./import-normalizer";
import { D1MediaStorage, D1WorkbenchRepo, MemoryMediaStorage, MemoryWorkbenchRepo, R2MediaStorage, type MediaStorage, type WorkbenchRepo } from "./storage";
import type {
  ActorType,
  DayType,
  EnergyLevel,
  HungerLevel,
  MealLogItem,
  MealType,
  MemberStatus,
  PainLevel,
  PlanExercise,
  PlannedMeal,
  PublicMemberView,
  ReviewPeriodType,
  WorkbenchEnv,
  WorkbenchMealLog,
  WorkbenchMember,
  WorkbenchReview,
  WorkbenchTrainingDay,
} from "./types";

type JsonRecord = Record<string, unknown>;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"]);

export type WorkbenchContext = {
  request: Request;
  env: WorkbenchEnv;
  repo: WorkbenchRepo;
  media: MediaStorage;
};

const fallbackRepo = new MemoryWorkbenchRepo();
const fallbackMedia = new MemoryMediaStorage();

export function createWorkbenchContext(request: Request, env: WorkbenchEnv): WorkbenchContext {
  const repo: WorkbenchRepo = env.DB ? new D1WorkbenchRepo(env.DB) : fallbackRepo;
  const media: MediaStorage = env.MEDIA
    ? new R2MediaStorage(env.MEDIA)
    : env.DB
      ? new D1MediaStorage(env.DB)
      : fallbackMedia;
  return { request, env, repo, media };
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function err(code: string, message: string, status: number, details?: JsonRecord): Response {
  return json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

async function readJsonBody(request: Request): Promise<JsonRecord> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonRecord) : {};
  } catch {
    return {};
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

export function localToday(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDays(localDate: string, delta: number): string {
  const dt = new Date(`${localDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
}

function makeAccessToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function safeNum(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function safeNullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function signingSecret(env: WorkbenchEnv): string {
  return env.DATA_ENCRYPTION_KEY || env.AGENT_API_KEY || env.COACH_TOKEN || "qinglian-local-workbench-secret";
}

async function signToken(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const sigHex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${btoa(payload).replace(/=+$/g, "")}.${sigHex}`;
}

async function verifySignedToken(token: string, secret: string): Promise<string | null> {
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  try {
    const padded = encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
    const payload = atob(padded);
    const expected = await signToken(payload, secret);
    if (expected !== token) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseBearer(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() || null : null;
}

function parseCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function isLocalhostRequest(request: Request): boolean {
  try {
    const host = new URL(request.url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function isAgentAuthorized(ctx: WorkbenchContext): boolean {
  const token = parseBearer(ctx.request) ?? ctx.request.headers.get("x-agent-key");
  if (!token) return false;
  if (ctx.env.AGENT_API_KEY && token === ctx.env.AGENT_API_KEY) return true;
  if ((ctx.env.DEV_MODE === "true" || (!ctx.env.AGENT_API_KEY && isLocalhostRequest(ctx.request))) && token === "dev-agent") {
    return true;
  }
  return false;
}

async function isCoachAuthorized(ctx: WorkbenchContext): Promise<boolean> {
  if (isAgentAuthorized(ctx)) return true;
  const bearer = parseBearer(ctx.request);
  const direct = ctx.request.headers.get("x-coach-token");
  const token = bearer ?? direct;
  if (ctx.env.COACH_TOKEN && token && token === ctx.env.COACH_TOKEN) return true;
  if ((ctx.env.DEV_MODE === "true" || (!ctx.env.COACH_TOKEN && isLocalhostRequest(ctx.request))) && token === "dev-coach") {
    return true;
  }
  const siteUserId = ctx.request.headers.get("oai-authenticated-user-id");
  if (ctx.env.COACH_ACCESS_USER_ID && siteUserId && siteUserId === ctx.env.COACH_ACCESS_USER_ID) return true;
  if (bearer) {
    const payload = await verifySignedToken(bearer, signingSecret(ctx.env));
    if (payload) {
      const parsed = JSON.parse(payload) as { kind?: string; exp?: number };
      if (parsed.kind === "wb_coach" && typeof parsed.exp === "number" && parsed.exp > Date.now()) {
        return true;
      }
    }
  }
  return false;
}

async function hashPin(memberId: string, pin: string): Promise<string> {
  return sha256Hex(`qinglian-pin:${memberId}:${pin}`);
}

async function isMemberUnlocked(ctx: WorkbenchContext, member: WorkbenchMember): Promise<boolean> {
  if (!member.pinHash) return true;
  const candidateToken =
    ctx.request.headers.get("x-member-pin-token") ||
    parseCookie(ctx.request, `ql_pin_${member.id}`);
  if (!candidateToken) return false;
  const payload = await verifySignedToken(candidateToken, signingSecret(ctx.env));
  if (!payload) return false;
  try {
    const parsed = JSON.parse(payload) as { kind?: string; memberId?: string; pinHash?: string; exp?: number };
    return (
      parsed.kind === "wb_member_pin" &&
      parsed.memberId === member.id &&
      parsed.pinHash === member.pinHash &&
      typeof parsed.exp === "number" &&
      parsed.exp > Date.now()
    );
  } catch {
    return false;
  }
}

function toPublicMember(member: WorkbenchMember): PublicMemberView {
  const { pinHash, ...rest } = member;
  return {
    ...rest,
    pinEnabled: Boolean(pinHash),
    profilePath: `/m/${member.accessToken}`,
  };
}

function toMealView(meal: WorkbenchMealLog) {
  return {
    ...meal,
    photoUrl: meal.photoKey ? `/api/v2/media/${encodeURIComponent(meal.photoKey)}` : null,
  };
}

function normalizeMealType(value: unknown): MealType {
  const v = safeStr(value).toLowerCase();
  if (v === "breakfast" || v === "早餐") return "breakfast";
  if (v === "lunch" || v === "午餐") return "lunch";
  if (v === "dinner" || v === "晚餐") return "dinner";
  return "snack";
}

function normalizeDayType(value: unknown): DayType {
  const v = safeStr(value).toLowerCase();
  if (v === "rest" || v === "休息") return "rest";
  if (v === "recovery" || v === "恢复") return "recovery";
  return "training";
}

function decodeBase64Data(raw: string, explicitContentType?: string): { bytes: Uint8Array; contentType: string } | null {
  let contentType = explicitContentType || "image/jpeg";
  let base64 = raw.trim();
  const dataUrlMatch = base64.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (dataUrlMatch) {
    contentType = dataUrlMatch[1].toLowerCase();
    base64 = dataUrlMatch[2];
  }
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) return null;
  try {
    const binary = atob(base64.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return null;
    return { bytes, contentType };
  } catch {
    return null;
  }
}

function extForContentType(contentType: string): string {
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/gif") return "gif";
  return "jpg";
}

async function storeImage(ctx: WorkbenchContext, bytes: Uint8Array, contentType: string, prefix = "meal"): Promise<string> {
  const key = `${prefix}_${Date.now()}_${makeAccessToken().slice(0, 12)}.${extForContentType(contentType)}`;
  await ctx.media.put(key, bytes, contentType);
  return key;
}

async function logActivity(
  ctx: WorkbenchContext,
  actorType: ActorType,
  memberId: string | null,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await ctx.repo.appendActivityLog({
    id: makeId("act"),
    memberId,
    actorType,
    action,
    summary,
    payload,
    createdAt: nowIso(),
  });
}

function computeMealTotals(items: MealLogItem[], explicit: { totalKcal?: unknown; proteinG?: unknown; carbsG?: unknown; fatG?: unknown }) {
  const sumKcal = items.reduce((s, item) => s + (item.kcal || 0), 0);
  const sumP = items.reduce((s, item) => s + (item.proteinG || 0), 0);
  const sumC = items.reduce((s, item) => s + (item.carbsG || 0), 0);
  const sumF = items.reduce((s, item) => s + (item.fatG || 0), 0);
  return {
    totalKcal: explicit.totalKcal !== undefined ? Math.max(0, Math.round(safeNum(explicit.totalKcal, sumKcal))) : Math.round(sumKcal),
    proteinG: explicit.proteinG !== undefined ? Math.max(0, Math.round(safeNum(explicit.proteinG, sumP) * 10) / 10) : Math.round(sumP * 10) / 10,
    carbsG: explicit.carbsG !== undefined ? Math.max(0, Math.round(safeNum(explicit.carbsG, sumC) * 10) / 10) : Math.round(sumC * 10) / 10,
    fatG: explicit.fatG !== undefined ? Math.max(0, Math.round(safeNum(explicit.fatG, sumF) * 10) / 10) : Math.round(sumF * 10) / 10,
  };
}

async function createMemberInternal(ctx: WorkbenchContext, input: JsonRecord, actor: ActorType): Promise<Response> {
  const displayName = safeStr(input.displayName);
  if (!displayName) return err("INVALID_INPUT", "会员昵称 displayName 不能为空", 400);
  const now = nowIso();
  const id = makeId("mem");
  const pin = safeStr(input.pin);
  if (pin && !/^\d{4}$/.test(pin)) return err("INVALID_PIN", "口令必须为 4 位数字", 400);
  const member: WorkbenchMember = {
    id,
    accessToken: makeAccessToken(),
    pinHash: pin ? await hashPin(id, pin) : null,
    displayName,
    avatarText: safeStr(input.avatarText) || displayName.slice(0, 1).toUpperCase(),
    status: (["active", "paused", "archived"].includes(safeStr(input.status)) ? safeStr(input.status) : "active") as MemberStatus,
    goal: safeStr(input.goal) || "减脂塑形",
    heightCm: safeNullableNum(input.heightCm),
    weightKg: safeNullableNum(input.weightKg),
    targetKcal: Math.max(800, Math.round(safeNum(input.targetKcal, 1700))),
    targetProteinG: Math.max(20, Math.round(safeNum(input.targetProteinG, 110))),
    targetCarbsG: Math.max(20, Math.round(safeNum(input.targetCarbsG, 170))),
    targetFatG: Math.max(15, Math.round(safeNum(input.targetFatG, 55))),
    sessionsPerWeek: Math.min(7, Math.max(1, Math.round(safeNum(input.sessionsPerWeek, 3)))),
    injuryNotes: safeStr(input.injuryNotes),
    allergyNotes: safeStr(input.allergyNotes),
    coachNotes: safeStr(input.coachNotes),
    updatedBy: actor,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repo.saveMember(member);
  await logActivity(ctx, actor, member.id, "member.created", `${actor === "agent" ? "Agent" : "教练"} 创建了会员档案：${member.displayName}`, { goal: member.goal, targetKcal: member.targetKcal });
  return json({ member: toPublicMember(member) }, 201);
}

async function updateMemberInternal(ctx: WorkbenchContext, memberId: string, input: JsonRecord, actor: ActorType): Promise<Response> {
  const existing = await ctx.repo.getMemberById(memberId);
  if (!existing) return err("NOT_FOUND", "未找到该会员", 404);
  let pinHash = existing.pinHash;
  if (input.clearPin === true || input.pin === null || input.pin === "") {
    pinHash = null;
  } else if (typeof input.pin === "string" && input.pin.trim()) {
    const pin = input.pin.trim();
    if (!/^\d{4}$/.test(pin)) return err("INVALID_PIN", "口令必须为 4 位数字", 400);
    pinHash = await hashPin(existing.id, pin);
  }
  const accessToken = input.regenerateToken === true ? makeAccessToken() : existing.accessToken;
  const updated: WorkbenchMember = {
    ...existing,
    accessToken,
    pinHash,
    displayName: input.displayName !== undefined ? (safeStr(input.displayName) || existing.displayName) : existing.displayName,
    avatarText: input.avatarText !== undefined ? (safeStr(input.avatarText) || existing.avatarText) : existing.avatarText,
    status: (input.status && ["active", "paused", "archived"].includes(String(input.status)) ? String(input.status) : existing.status) as MemberStatus,
    goal: input.goal !== undefined ? safeStr(input.goal) : existing.goal,
    heightCm: input.heightCm !== undefined ? safeNullableNum(input.heightCm) : existing.heightCm,
    weightKg: input.weightKg !== undefined ? safeNullableNum(input.weightKg) : existing.weightKg,
    targetKcal: input.targetKcal !== undefined ? Math.max(800, Math.round(safeNum(input.targetKcal, existing.targetKcal))) : existing.targetKcal,
    targetProteinG: input.targetProteinG !== undefined ? Math.max(20, Math.round(safeNum(input.targetProteinG, existing.targetProteinG))) : existing.targetProteinG,
    targetCarbsG: input.targetCarbsG !== undefined ? Math.max(20, Math.round(safeNum(input.targetCarbsG, existing.targetCarbsG))) : existing.targetCarbsG,
    targetFatG: input.targetFatG !== undefined ? Math.max(15, Math.round(safeNum(input.targetFatG, existing.targetFatG))) : existing.targetFatG,
    sessionsPerWeek: input.sessionsPerWeek !== undefined ? Math.min(7, Math.max(1, Math.round(safeNum(input.sessionsPerWeek, existing.sessionsPerWeek)))) : existing.sessionsPerWeek,
    injuryNotes: input.injuryNotes !== undefined ? safeStr(input.injuryNotes) : existing.injuryNotes,
    allergyNotes: input.allergyNotes !== undefined ? safeStr(input.allergyNotes) : existing.allergyNotes,
    coachNotes: input.coachNotes !== undefined ? safeStr(input.coachNotes) : existing.coachNotes,
    updatedBy: actor,
    updatedAt: nowIso(),
  };
  await ctx.repo.saveMember(updated);
  await logActivity(ctx, actor, updated.id, "member.updated", `${actor === "agent" ? "Agent" : "教练"} 更新了 ${updated.displayName} 的档案`, { fields: Object.keys(input) });
  return json({ member: toPublicMember(updated) });
}

async function upsertPlanDaysInternal(ctx: WorkbenchContext, memberId: string, input: JsonRecord, actor: ActorType): Promise<Response> {
  const member = await ctx.repo.getMemberById(memberId);
  if (!member) return err("NOT_FOUND", "未找到该会员", 404);
  const rawDays = Array.isArray(input.days) ? input.days : (input.localDate ? [input] : []);
  if (!rawDays.length) return err("INVALID_INPUT", "请提供 days 数组或单日计划对象", 400);
  const defaultSourceRef = safeStr(input.sourceRef);
  const saved: WorkbenchTrainingDay[] = [];
  const now = nowIso();

  for (const item of rawDays) {
    if (!item || typeof item !== "object") continue;
    const rec = item as JsonRecord;
    const localDate = safeStr(rec.localDate || rec.date);
    if (!isCalendarDate(localDate)) {
      return err("INVALID_DATE", `无效日期格式：${localDate || "(空)"}，需要 YYYY-MM-DD`, 400);
    }
    const existing = await ctx.repo.getTrainingDay(member.id, localDate);
    const rawExercises = Array.isArray(rec.exercises) ? (rec.exercises as PlanExercise[]) : (existing?.exercises ?? []);
    const rawPlannedMeals = Array.isArray(rec.plannedMeals) ? (rec.plannedMeals as PlannedMeal[]) : (existing?.plannedMeals ?? []);
    const day: WorkbenchTrainingDay = {
      id: existing?.id ?? makeId("day"),
      memberId: member.id,
      localDate,
      title: safeStr(rec.title) || existing?.title || "训练日",
      dayType: rec.dayType !== undefined ? normalizeDayType(rec.dayType) : (existing?.dayType ?? "training"),
      exercises: normalizePlanExercises(rawExercises),
      plannedMeals: normalizePlannedMeals(rawPlannedMeals),
      dailyKcalTarget: rec.dailyKcalTarget !== undefined ? safeNullableNum(rec.dailyKcalTarget) : (existing?.dailyKcalTarget ?? member.targetKcal),
      coachTip: rec.coachTip !== undefined ? safeStr(rec.coachTip) : (existing?.coachTip ?? ""),
      sourceRef: safeStr(rec.sourceRef) || defaultSourceRef || existing?.sourceRef || "",
      updatedBy: actor,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    saved.push(await ctx.repo.upsertTrainingDay(day));
  }

  const dates = saved.map((d) => d.localDate).sort();
  const rangeLabel = dates.length === 1 ? dates[0] : `${dates[0]} ~ ${dates[dates.length - 1]}`;
  const sourceSuffix = defaultSourceRef ? `（来源：${defaultSourceRef}）` : "";
  await logActivity(
    ctx,
    actor,
    member.id,
    "plan.upserted",
    `${actor === "agent" ? "Agent" : "教练"} 更新了 ${member.displayName} 的 ${saved.length} 天训练计划（${rangeLabel}）${sourceSuffix}`,
    { count: saved.length, dates, sourceRef: defaultSourceRef },
  );
  return json({
    days: saved.map((d) => ({ ...d, exercises: enrichPlanExercises(d.exercises) })),
    count: saved.length,
  });
}

async function createMealInternal(ctx: WorkbenchContext, memberId: string, actor: ActorType): Promise<Response> {
  const member = await ctx.repo.getMemberById(memberId);
  if (!member) return err("NOT_FOUND", "未找到该会员", 404);

  const contentType = ctx.request.headers.get("content-type") ?? "";
  let input: JsonRecord = {};
  let photoKey: string | null = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await ctx.request.formData();
    const file = form.get("photo") ?? form.get("file");
    if (file && typeof file === "object" && "arrayBuffer" in file) {
      const f = file as File;
      const type = (f.type || "image/jpeg").toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.has(type)) return err("INVALID_MEDIA", "仅支持 JPG/PNG/WebP/GIF 图片", 400);
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return err("MEDIA_TOO_LARGE", "图片大小不能超过 8MB", 400);
      photoKey = await storeImage(ctx, bytes, type, `meal_${member.id}`);
    }
    input = {
      localDate: form.get("localDate") ?? form.get("date") ?? undefined,
      mealType: form.get("mealType") ?? undefined,
      mealTime: form.get("mealTime") ?? undefined,
      note: form.get("note") ?? undefined,
      coachFeedback: form.get("coachFeedback") ?? undefined,
      items: form.get("items") ? JSON.parse(String(form.get("items"))) : undefined,
      totalKcal: form.get("totalKcal") ?? undefined,
      proteinG: form.get("proteinG") ?? undefined,
      carbsG: form.get("carbsG") ?? undefined,
      fatG: form.get("fatG") ?? undefined,
      status: form.get("status") ?? undefined,
    };
  } else {
    input = await readJsonBody(ctx.request);
    if (typeof input.photoKey === "string" && input.photoKey.trim()) {
      photoKey = input.photoKey.trim();
    } else if (typeof input.photoDataUrl === "string" || typeof input.photoBase64 === "string") {
      const decoded = decodeBase64Data(
        String(input.photoDataUrl ?? input.photoBase64),
        typeof input.photoContentType === "string" ? input.photoContentType : undefined,
      );
      if (!decoded) return err("INVALID_MEDIA", "无效的图片数据或超过 8MB 限制", 400);
      photoKey = await storeImage(ctx, decoded.bytes, decoded.contentType, `meal_${member.id}`);
    }
  }

  const localDate = safeStr(input.localDate || input.date) || localToday();
  if (!isCalendarDate(localDate)) return err("INVALID_DATE", "无效日期，需要 YYYY-MM-DD", 400);
  const mealType = normalizeMealType(input.mealType);
  const rawItems = Array.isArray(input.items) ? (input.items as MealLogItem[]) : [];
  const items = normalizeMealItems(rawItems);
  const isMemberPending = actor === "member" && input.status !== "calculated";
  const status = isMemberPending ? "pending" : (safeStr(input.status) === "pending" ? "pending" : "calculated");
  const totals = computeMealTotals(items, input);
  const now = nowIso();

  const meal: WorkbenchMealLog = {
    id: makeId("meal"),
    memberId: member.id,
    localDate,
    mealType,
    mealTime: safeStr(input.mealTime) || new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(11, 16),
    photoKey,
    status,
    items,
    totalKcal: totals.totalKcal,
    proteinG: totals.proteinG,
    carbsG: totals.carbsG,
    fatG: totals.fatG,
    note: safeStr(input.note),
    coachFeedback: safeStr(input.coachFeedback),
    loggedBy: actor,
    calculatedBy: status === "calculated" ? actor : null,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repo.saveMealLog(meal);

  const mealNameMap: Record<MealType, string> = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐" };
  const actorLabel = actor === "agent" ? "Agent" : actor === "coach" ? "教练" : member.displayName;
  const summary = status === "pending"
    ? `${actorLabel} 上传了 ${localDate} ${mealNameMap[mealType]}照片（待算热量）`
    : `${actorLabel} 记录了 ${member.displayName} ${localDate} ${mealNameMap[mealType]}（${meal.totalKcal} kcal）`;
  await logActivity(ctx, actor, member.id, status === "pending" ? "meal.photo_uploaded" : "meal.logged", summary, {
    mealId: meal.id,
    localDate,
    mealType,
    totalKcal: meal.totalKcal,
    hasPhoto: Boolean(photoKey),
  });

  return json({ meal: toMealView(meal) }, 201);
}

async function updateMealInternal(ctx: WorkbenchContext, mealId: string, input: JsonRecord, actor: "agent" | "coach"): Promise<Response> {
  const existing = await ctx.repo.getMealLogById(mealId);
  if (!existing) return err("NOT_FOUND", "未找到该饮食记录", 404);
  const member = await ctx.repo.getMemberById(existing.memberId);

  let photoKey = existing.photoKey;
  if (typeof input.photoKey === "string" && input.photoKey.trim()) {
    photoKey = input.photoKey.trim();
  } else if (typeof input.photoDataUrl === "string" || typeof input.photoBase64 === "string") {
    const decoded = decodeBase64Data(
      String(input.photoDataUrl ?? input.photoBase64),
      typeof input.photoContentType === "string" ? input.photoContentType : undefined,
    );
    if (!decoded) return err("INVALID_MEDIA", "无效的图片数据", 400);
    photoKey = await storeImage(ctx, decoded.bytes, decoded.contentType, `meal_${existing.memberId}`);
  }

  const items = Array.isArray(input.items) ? normalizeMealItems(input.items as MealLogItem[]) : existing.items;
  const totals = computeMealTotals(items, {
    totalKcal: input.totalKcal !== undefined ? input.totalKcal : (Array.isArray(input.items) ? undefined : existing.totalKcal),
    proteinG: input.proteinG !== undefined ? input.proteinG : (Array.isArray(input.items) ? undefined : existing.proteinG),
    carbsG: input.carbsG !== undefined ? input.carbsG : (Array.isArray(input.items) ? undefined : existing.carbsG),
    fatG: input.fatG !== undefined ? input.fatG : (Array.isArray(input.items) ? undefined : existing.fatG),
  });
  const nextStatus = safeStr(input.status) === "pending" ? "pending" : "calculated";

  const updated: WorkbenchMealLog = {
    ...existing,
    localDate: input.localDate && isCalendarDate(String(input.localDate)) ? String(input.localDate) : existing.localDate,
    mealType: input.mealType !== undefined ? normalizeMealType(input.mealType) : existing.mealType,
    mealTime: input.mealTime !== undefined ? safeStr(input.mealTime) : existing.mealTime,
    photoKey,
    status: nextStatus,
    items,
    totalKcal: totals.totalKcal,
    proteinG: totals.proteinG,
    carbsG: totals.carbsG,
    fatG: totals.fatG,
    note: input.note !== undefined ? safeStr(input.note) : existing.note,
    coachFeedback: input.coachFeedback !== undefined ? safeStr(input.coachFeedback) : existing.coachFeedback,
    calculatedBy: nextStatus === "calculated" ? actor : existing.calculatedBy,
    updatedAt: nowIso(),
  };
  await ctx.repo.saveMealLog(updated);
  await logActivity(
    ctx,
    actor,
    existing.memberId,
    existing.status === "pending" && nextStatus === "calculated" ? "meal.calculated" : "meal.updated",
    `${actor === "agent" ? "Agent" : "教练"} 更新了 ${member?.displayName ?? existing.memberId} ${updated.localDate} 饮食热量（${updated.totalKcal} kcal）`,
    { mealId: updated.id, totalKcal: updated.totalKcal },
  );
  return json({ meal: toMealView(updated) });
}

async function createReviewInternal(ctx: WorkbenchContext, memberId: string, input: JsonRecord, actor: "agent" | "coach"): Promise<Response> {
  const member = await ctx.repo.getMemberById(memberId);
  if (!member) return err("NOT_FOUND", "未找到该会员", 404);
  const summary = safeStr(input.summary);
  if (!summary) return err("INVALID_INPUT", "复盘内容 summary 不能为空", 400);
  const today = localToday();
  const startDate = isCalendarDate(safeStr(input.startDate)) ? safeStr(input.startDate) : addDays(today, -6);
  const endDate = isCalendarDate(safeStr(input.endDate)) ? safeStr(input.endDate) : today;
  const periodType = (["daily", "weekly", "phase"].includes(safeStr(input.periodType)) ? safeStr(input.periodType) : "weekly") as ReviewPeriodType;
  const highlights = Array.isArray(input.highlights) ? input.highlights.map((h) => String(h).trim()).filter(Boolean) : [];
  const now = nowIso();
  const review: WorkbenchReview = {
    id: safeStr(input.id) || makeId("rev"),
    memberId: member.id,
    periodType,
    startDate,
    endDate,
    title: safeStr(input.title) || (periodType === "daily" ? `${endDate} 每日复盘` : `${startDate} ~ ${endDate} 阶段复盘`),
    summary,
    highlights,
    nextAdjustments: safeStr(input.nextAdjustments),
    authorType: actor,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repo.saveReview(review);
  await logActivity(
    ctx,
    actor,
    member.id,
    "review.written",
    `${actor === "agent" ? "Agent" : "教练"} 为 ${member.displayName} 写了复盘：${review.title}`,
    { reviewId: review.id, startDate, endDate },
  );
  return json({ review }, 201);
}

async function buildMemberContext(ctx: WorkbenchContext, member: WorkbenchMember, daysCount: number) {
  const today = localToday();
  const fromDate = addDays(today, -(daysCount - 1));
  const [trainingDays, meals, checkins, feedback, reviews, pendingMeals] = await Promise.all([
    ctx.repo.listTrainingDays(member.id, fromDate, addDays(today, 7)),
    ctx.repo.listMealLogs({ memberId: member.id, fromDate, toDate: today }),
    ctx.repo.listCheckins(member.id, { fromDate, toDate: today }),
    ctx.repo.listFeedback(member.id, fromDate, today),
    ctx.repo.listReviews(member.id, 5),
    ctx.repo.listMealLogs({ memberId: member.id, status: "pending" }),
  ]);

  const dailyKcalMap = new Map<string, { kcal: number; proteinG: number; carbsG: number; fatG: number; mealCount: number }>();
  for (const meal of meals) {
    if (meal.status !== "calculated") continue;
    const prev = dailyKcalMap.get(meal.localDate) ?? { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, mealCount: 0 };
    dailyKcalMap.set(meal.localDate, {
      kcal: prev.kcal + meal.totalKcal,
      proteinG: Math.round((prev.proteinG + meal.proteinG) * 10) / 10,
      carbsG: Math.round((prev.carbsG + meal.carbsG) * 10) / 10,
      fatG: Math.round((prev.fatG + meal.fatG) * 10) / 10,
      mealCount: prev.mealCount + 1,
    });
  }

  return {
    today,
    window: { fromDate, toDate: today, days: daysCount },
    member: toPublicMember(member),
    trainingDays: trainingDays.map((d) => ({ ...d, exercises: enrichPlanExercises(d.exercises) })),
    meals: meals.map(toMealView),
    pendingMeals: pendingMeals.map(toMealView),
    dailyNutritionSummary: Object.fromEntries(dailyKcalMap.entries()),
    checkins,
    feedback,
    reviews,
  };
}

async function buildDayResponse(ctx: WorkbenchContext, member: WorkbenchMember, localDate: string) {
  const [trainingDay, meals, checkins, feedback, reviews] = await Promise.all([
    ctx.repo.getTrainingDay(member.id, localDate),
    ctx.repo.listMealLogs({ memberId: member.id, localDate }),
    ctx.repo.listCheckins(member.id, { localDate }),
    ctx.repo.getFeedback(member.id, localDate),
    ctx.repo.listReviews(member.id, 3),
  ]);

  const calculatedMeals = meals.filter((m) => m.status === "calculated");
  const intake = {
    totalKcal: calculatedMeals.reduce((sum, m) => sum + m.totalKcal, 0),
    proteinG: Math.round(calculatedMeals.reduce((sum, m) => sum + m.proteinG, 0) * 10) / 10,
    carbsG: Math.round(calculatedMeals.reduce((sum, m) => sum + m.carbsG, 0) * 10) / 10,
    fatG: Math.round(calculatedMeals.reduce((sum, m) => sum + m.fatG, 0) * 10) / 10,
    targetKcal: trainingDay?.dailyKcalTarget ?? member.targetKcal,
    targetProteinG: member.targetProteinG,
    targetCarbsG: member.targetCarbsG,
    targetFatG: member.targetFatG,
    pendingCount: meals.filter((m) => m.status === "pending").length,
  };

  return {
    date: localDate,
    member: toPublicMember(member),
    trainingDay: trainingDay ? { ...trainingDay, exercises: enrichPlanExercises(trainingDay.exercises) } : null,
    meals: meals.map(toMealView),
    intake,
    checkins,
    feedback,
    latestReview: reviews[0] ?? null,
  };
}

async function importBundleInternal(ctx: WorkbenchContext, input: JsonRecord): Promise<Response> {
  const actor: "agent" | "coach" = safeStr(input.actorType) === "coach" ? "coach" : "agent";
  const normalized = normalizeImportBundle(input);

  if (!normalized.member && !normalized.days.length && !normalized.meals.length && !normalized.review) {
    return err(
      "EMPTY_IMPORT",
      "未从 JSON 中识别到可导入的会员档案、训练计划、饮食记录或复盘字段，请检查格式。",
      400,
    );
  }

  let targetMemberId = safeStr(input.memberId);
  let memberResult: PublicMemberView | null = null;

  if (normalized.member) {
    const memberInput = normalized.member as JsonRecord;
    if (!targetMemberId || input.createNewMember === true) {
      const res = await createMemberInternal(ctx, memberInput, actor);
      if (!res.ok) return res;
      const bodyData = (await res.json()) as { member: PublicMemberView };
      targetMemberId = bodyData.member.id;
      memberResult = bodyData.member;
    } else {
      const res = await updateMemberInternal(ctx, targetMemberId, memberInput, actor);
      if (!res.ok) return res;
      const bodyData = (await res.json()) as { member: PublicMemberView };
      memberResult = bodyData.member;
    }
  }

  if (!targetMemberId) {
    return err("INVALID_INPUT", "请先选择一位会员，或在 JSON 中提供 member / client_profile 信息新建会员", 400);
  }
  const member = await ctx.repo.getMemberById(targetMemberId);
  if (!member) return err("NOT_FOUND", "目标会员不存在", 404);

  let daysImported = 0;
  if (normalized.days.length > 0) {
    const res = await upsertPlanDaysInternal(
      ctx,
      member.id,
      { days: normalized.days, sourceRef: normalized.sourceRef ?? "Gemini Skill 导入" },
      actor,
    );
    if (!res.ok) return res;
    const bodyData = (await res.json()) as { count: number };
    daysImported = bodyData.count;
  }

  let sharedPhotoKey: string | null = null;
  if (typeof input.photoDataUrl === "string" && input.photoDataUrl.trim()) {
    const decoded = decodeBase64Data(input.photoDataUrl);
    if (!decoded) return err("INVALID_MEDIA", "附图格式无效或超过 8MB", 400);
    sharedPhotoKey = await storeImage(ctx, decoded.bytes, decoded.contentType, `meal_${member.id}`);
  }

  let mealsImported = 0;
  const now = nowIso();

  for (let i = 0; i < normalized.meals.length; i++) {
    const rec = normalized.meals[i];
    const localDate = rec.localDate && isCalendarDate(rec.localDate) ? rec.localDate : localToday();
    const mealType = normalizeMealType(rec.mealType);
    const items = normalizeMealItems(rec.items);
    const totals = computeMealTotals(items, {
      totalKcal: rec.totalKcal,
      proteinG: rec.proteinG,
      carbsG: rec.carbsG,
      fatG: rec.fatG,
    });
    const mealPhotoKey = rec.photoKey ?? (i === 0 ? sharedPhotoKey : null);
    const meal: WorkbenchMealLog = {
      id: makeId("meal"),
      memberId: member.id,
      localDate,
      mealType,
      mealTime: rec.mealTime || new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(11, 16),
      photoKey: mealPhotoKey,
      status: "calculated",
      items,
      totalKcal: totals.totalKcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      note: rec.note || "",
      coachFeedback: rec.coachFeedback || "",
      loggedBy: actor,
      calculatedBy: actor,
      createdAt: now,
      updatedAt: now,
    };
    await ctx.repo.saveMealLog(meal);
    mealsImported += 1;
    await logActivity(
      ctx,
      actor,
      member.id,
      "meal.logged",
      `Agent 导入了 ${member.displayName} ${localDate} 饮食（${meal.totalKcal} kcal）`,
      { mealId: meal.id, totalKcal: meal.totalKcal, source: "skill-bundle" },
    );
  }

  let reviewImported = false;
  if (normalized.review) {
    const res = await createReviewInternal(ctx, member.id, normalized.review as unknown as JsonRecord, actor);
    if (!res.ok) return res;
    reviewImported = true;
  }

  return json({
    ok: true,
    member: memberResult ?? toPublicMember(member),
    imported: {
      memberUpdated: Boolean(memberResult),
      days: daysImported,
      meals: mealsImported,
      review: reviewImported,
    },
  });
}

async function deleteMemberInternal(ctx: WorkbenchContext, memberId: string, actor: "agent" | "coach"): Promise<Response> {
  const existing = await ctx.repo.getMemberById(memberId);
  if (!existing) return err("NOT_FOUND", "未找到该会员", 404);
  const { deleted, photoKeys } = await ctx.repo.deleteMember(memberId);
  if (!deleted) return err("NOT_FOUND", "未找到该会员", 404);
  for (const key of photoKeys) {
    await ctx.media.delete(key).catch(() => {});
  }
  await logActivity(
    ctx,
    actor,
    null,
    "member.deleted",
    `${actor === "agent" ? "Agent" : "教练"} 删除了会员「${existing.displayName}」及其关联记录`,
    { deletedMemberId: existing.id, displayName: existing.displayName },
  );
  return json({ ok: true, deletedId: existing.id, displayName: existing.displayName });
}

async function seedDemoMember(ctx: WorkbenchContext, actor: "agent" | "coach"): Promise<Response> {
  const today = localToday();
  const now = nowIso();
  const id = makeId("mem");
  const existingMembers = await ctx.repo.listMembers();
  const demoCount = existingMembers.filter((m) => m.displayName.startsWith("小满")).length;
  const displayName = demoCount === 0 ? "小满" : `小满 #${demoCount + 1}`;
  const member: WorkbenchMember = {
    id,
    accessToken: makeAccessToken(),
    pinHash: null,
    displayName,
    avatarText: "满",
    status: "active",
    goal: "30 天温和减脂 · 保留肌肉线条",
    heightCm: 168,
    weightKg: 62.5,
    targetKcal: 1650,
    targetProteinG: 115,
    targetCarbsG: 160,
    targetFatG: 50,
    sessionsPerWeek: 4,
    injuryNotes: "左膝久坐后偶发酸胀，跳跃动作减量",
    allergyNotes: "对花生敏感",
    coachNotes: "上班族，晚间 19:30 训练最稳定；爱吃面食，用杂粮和红薯替代精制碳水。",
    updatedBy: actor,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repo.saveMember(member);

  const sampleDays: Array<{ offset: number; title: string; dayType: DayType; exercises: PlanExercise[]; coachTip: string }> = [
    {
      offset: -2,
      title: "上肢拉推与核心激活",
      dayType: "training",
      coachTip: "划船动作放慢离心 2 秒，感受肩胛骨收拢。",
      exercises: [
        { id: "ex-1", name: "单臂哑铃划船", sets: 4, reps: "10 次/侧", weight: "8kg", restSeconds: 75, cues: ["背部保持平直", "肘部贴近身体向后拉"] },
        { id: "ex-2", name: "上斜俯卧撑", sets: 3, reps: "12 次", weight: "自重", restSeconds: 60 },
        { id: "ex-3", name: "平板支撑", sets: 3, reps: "45 秒", restSeconds: 45 },
      ],
    },
    {
      offset: -1,
      title: "轻有氧与下肢放松",
      dayType: "recovery",
      coachTip: "恢复日不追求出汗，重点把步数走到 8000 步以上。",
      exercises: [
        { id: "ex-1", name: "快走", sets: 1, reps: "35 分钟", notes: "心率保持在 115-130 bpm" },
        { id: "ex-2", name: "泡沫轴大腿前侧与小腿放松", sets: 1, reps: "10 分钟", notes: "PPT 附带拉伸流程" },
      ],
    },
    {
      offset: 0,
      title: "全身力量激活日",
      dayType: "training",
      coachTip: "膝盖微不适时高脚杯深蹲控制幅度在 90° 以内，稳稳发力就好。",
      exercises: [
        { id: "ex-1", name: "高脚杯深蹲", sets: 4, reps: 12, weight: "10kg 哑铃", rpe: "RPE 7.5", restSeconds: 75 },
        { id: "ex-2", name: "单臂哑铃划船", sets: 4, reps: "10 次/侧", weight: "8kg", restSeconds: 75 },
        { id: "ex-3", name: "臀桥", sets: 3, reps: 15, weight: "自重/弹力带", restSeconds: 60 },
        { id: "ex-4", name: "绳索面拉（PPT 自定义动作）", section: "肩袖稳定", sets: 3, reps: 15, weight: "轻重量", restSeconds: 45, notes: "大拇指朝后外旋，顶峰停顿 1 秒" },
      ],
    },
    {
      offset: 1,
      title: "主动恢复 · 散步与拉伸",
      dayType: "recovery",
      coachTip: "保证 7.5 小时睡眠，蛋白质继续吃够 110g+。",
      exercises: [
        { id: "ex-1", name: "快走", sets: 1, reps: "30 分钟" },
        { id: "ex-2", name: "大腿后侧拉伸", sets: 2, reps: "45 秒/侧" },
      ],
    },
    {
      offset: 2,
      title: "下肢与臀部强化日",
      dayType: "training",
      coachTip: "罗马尼亚硬拉全程保持腰背挺直，重量宁轻勿晃。",
      exercises: [
        { id: "ex-1", name: "哑铃罗马尼亚硬拉", sets: 4, reps: 10, weight: "10kg×2", restSeconds: 90 },
        { id: "ex-2", name: "哑铃后撤步", sets: 3, reps: "10 次/侧", weight: "6kg×2", restSeconds: 75 },
        { id: "ex-3", name: "死虫式核心", sets: 3, reps: "12 次", restSeconds: 45 },
      ],
    },
  ];

  for (const d of sampleDays) {
    const localDate = addDays(today, d.offset);
    await ctx.repo.upsertTrainingDay({
      id: makeId("day"),
      memberId: member.id,
      localDate,
      title: d.title,
      dayType: d.dayType,
      exercises: normalizePlanExercises(d.exercises),
      plannedMeals: [],
      dailyKcalTarget: member.targetKcal,
      coachTip: d.coachTip,
      sourceRef: "春季减脂私教计划-W2.pptx",
      updatedBy: "agent",
      createdAt: now,
      updatedAt: now,
    });
  }

  const demoMeals: Array<Omit<WorkbenchMealLog, "id" | "memberId" | "createdAt" | "updatedAt">> = [
    {
      localDate: today,
      mealType: "breakfast",
      mealTime: "08:15",
      photoKey: null,
      status: "calculated",
      items: normalizeMealItems([
        { name: "水煮蛋", portion: "2 个", grams: 100, kcal: 144, proteinG: 12.6, carbsG: 1.1, fatG: 9.5 },
        { name: "全麦吐司", portion: "2 片", grams: 70, kcal: 175, proteinG: 7.2, carbsG: 31, fatG: 2.5 },
        { name: "无糖酸奶", portion: "150g", grams: 150, kcal: 96, proteinG: 6.5, carbsG: 7.5, fatG: 4.5 },
      ]),
      totalKcal: 415,
      proteinG: 26.3,
      carbsG: 39.6,
      fatG: 16.5,
      note: "微信发图由 Agent 估算入库",
      coachFeedback: "早餐蛋白和碳水搭配很稳，继续保持。",
      loggedBy: "agent",
      calculatedBy: "agent",
    },
    {
      localDate: today,
      mealType: "lunch",
      mealTime: "12:30",
      photoKey: null,
      status: "calculated",
      items: normalizeMealItems([
        { name: "香煎鸡胸肉", portion: "160g", grams: 160, kcal: 256, proteinG: 48, carbsG: 0, fatG: 5.6 },
        { name: "糙米饭", portion: "140g", grams: 140, kcal: 162, proteinG: 3.6, carbsG: 33.6, fatG: 1.3 },
        { name: "清炒西兰花", portion: "180g", grams: 180, kcal: 82, proteinG: 5.0, carbsG: 11, fatG: 2.2 },
      ]),
      totalKcal: 500,
      proteinG: 56.6,
      carbsG: 44.6,
      fatG: 9.1,
      note: "外卖轻食碗，酱汁单放只用了一半",
      coachFeedback: "蛋白质非常优秀！下午训练前可以加一根香蕉补碳水。",
      loggedBy: "agent",
      calculatedBy: "agent",
    },
  ];
  for (const m of demoMeals) {
    await ctx.repo.saveMealLog({ ...m, id: makeId("meal"), memberId: member.id, createdAt: now, updatedAt: now });
  }

  await ctx.repo.saveReview({
    id: makeId("rev"),
    memberId: member.id,
    periodType: "weekly",
    startDate: addDays(today, -6),
    endDate: today,
    title: "第 1 周训练与饮食复盘",
    summary: "本周已完成 3 次力量训练，日均摄入约 1590 kcal，基本贴合 1650 kcal 减脂预算，且体重稳步下降 0.4kg。",
    highlights: ["早餐蛋白质连续 5 天达标", "划船重量从 6kg 顺利进阶到 8kg", "左膝无明显疼痛反馈"],
    nextAdjustments: "下周加入 1 个肩袖稳定动作（绳索面拉），训练日晚餐碳水可上调 20g 提升恢复质量。",
    authorType: "agent",
    createdAt: now,
    updatedAt: now,
  });

  await logActivity(ctx, actor, member.id, "demo.seeded", `创建了演示会员「${member.displayName}」（含 PPT 计划、餐食热量与周复盘）`, {
    profilePath: `/m/${member.accessToken}`,
  });

  return json({ member: toPublicMember(member) }, 201);
}

export async function handleWorkbenchApi(request: Request, env: WorkbenchEnv): Promise<Response> {
  const ctx = createWorkbenchContext(request, env);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/v2\/?/, "").replace(/\/$/, "");
  const method = request.method.toUpperCase();

  try {
    if (path === "health" && method === "GET") {
      return json({
        ok: true,
        service: "qinglian-workbench-v2",
        storage: env.DB ? "d1" : "memory",
        media: env.MEDIA ? "r2" : env.DB ? "d1" : "memory",
        today: localToday(),
      });
    }

    // --- Media Serve & Upload ---
    const mediaGetMatch = path.match(/^media\/([^/]+)$/);
    if (mediaGetMatch && method === "GET") {
      const key = decodeURIComponent(mediaGetMatch[1]);
      if (!/^[a-zA-Z0-9._-]+$/.test(key)) return err("INVALID_KEY", "非法媒体键", 400);
      const stored = await ctx.media.get(key);
      if (!stored) return err("NOT_FOUND", "图片不存在", 404);
      const copy = new Uint8Array(stored.data.byteLength);
      copy.set(stored.data);
      return new Response(copy.buffer, {
        status: 200,
        headers: {
          "content-type": stored.contentType,
          "cache-control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (path === "media/upload" && method === "POST") {
      if (!(await isCoachAuthorized(ctx))) return err("UNAUTHORIZED", "需要 Agent Key 或教练登录态", 401);
      const contentType = request.headers.get("content-type") ?? "";
      let bytes: Uint8Array;
      let mime: string;
      if (contentType.includes("multipart/form-data")) {
        const form = await request.formData();
        const file = form.get("file") ?? form.get("photo");
        if (!file || typeof file !== "object" || !("arrayBuffer" in file)) return err("INVALID_MEDIA", "缺少图片文件", 400);
        const f = file as File;
        mime = (f.type || "image/jpeg").toLowerCase();
        if (!ALLOWED_IMAGE_TYPES.has(mime)) return err("INVALID_MEDIA", "仅支持 JPG/PNG/WebP/GIF", 400);
        bytes = new Uint8Array(await f.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return err("MEDIA_TOO_LARGE", "图片大小不能超过 8MB", 400);
      } else {
        const input = await readJsonBody(request);
        const decoded = decodeBase64Data(
          String(input.dataUrl ?? input.base64 ?? ""),
          typeof input.contentType === "string" ? input.contentType : undefined,
        );
        if (!decoded) return err("INVALID_MEDIA", "无效的图片数据或超过 8MB", 400);
        bytes = decoded.bytes;
        mime = decoded.contentType;
      }
      const key = await storeImage(ctx, bytes, mime, "upload");
      return json({ photoKey: key, photoUrl: `/api/v2/media/${encodeURIComponent(key)}` }, 201);
    }

    // --- Coach Session ---
    if (path === "coach/session" && method === "POST") {
      const input = await readJsonBody(request);
      const provided = parseBearer(request) ?? request.headers.get("x-coach-token") ?? safeStr(input.token);
      const expected = env.COACH_TOKEN;
      const devAllowed = (env.DEV_MODE === "true" || (!expected && isLocalhostRequest(request))) && provided === "dev-coach";
      const siteUserId = request.headers.get("oai-authenticated-user-id");
      const siteAllowed = Boolean(env.COACH_ACCESS_USER_ID && siteUserId && siteUserId === env.COACH_ACCESS_USER_ID);
      if (!devAllowed && !siteAllowed && !(expected && provided && provided === expected)) {
        return err("COACH_AUTH_REQUIRED", "教练口令不正确", 401);
      }
      const sessionToken = await signToken(
        JSON.stringify({ kind: "wb_coach", exp: Date.now() + 1000 * 60 * 60 * 24 * 7 }),
        signingSecret(env),
      );
      return json({ sessionToken });
    }

    // --- Agent API (/api/v2/agent/*) ---
    if (path.startsWith("agent/") || path === "agent") {
      if (!isAgentAuthorized(ctx)) return err("AGENT_AUTH_REQUIRED", "缺少或无效的 AGENT_API_KEY", 401);
      const sub = path.replace(/^agent\/?/, "");

      if (sub === "members" && method === "GET") {
        const members = await ctx.repo.listMembers();
        return json({ members: members.map(toPublicMember) });
      }
      if (sub === "members" && method === "POST") {
        return createMemberInternal(ctx, await readJsonBody(request), "agent");
      }
      if (sub === "seed-demo" && method === "POST") {
        return seedDemoMember(ctx, "agent");
      }
      const agentMemberMatch = sub.match(/^members\/([^/]+)$/);
      if (agentMemberMatch && method === "GET") {
        const member = await ctx.repo.getMemberById(agentMemberMatch[1]);
        if (!member) return err("NOT_FOUND", "未找到该会员", 404);
        return json({ member: toPublicMember(member) });
      }
      if (agentMemberMatch && method === "PATCH") {
        return updateMemberInternal(ctx, agentMemberMatch[1], await readJsonBody(request), "agent");
      }
      if (agentMemberMatch && method === "DELETE") {
        return deleteMemberInternal(ctx, agentMemberMatch[1], "agent");
      }
      const agentPlanMatch = sub.match(/^members\/([^/]+)\/plan-days$/);
      if (agentPlanMatch && method === "PUT") {
        return upsertPlanDaysInternal(ctx, agentPlanMatch[1], await readJsonBody(request), "agent");
      }
      if (agentPlanMatch && method === "GET") {
        const member = await ctx.repo.getMemberById(agentPlanMatch[1]);
        if (!member) return err("NOT_FOUND", "未找到该会员", 404);
        const days = await ctx.repo.listTrainingDays(
          member.id,
          url.searchParams.get("from") ?? undefined,
          url.searchParams.get("to") ?? undefined,
        );
        return json({ days: days.map((d) => ({ ...d, exercises: enrichPlanExercises(d.exercises) })) });
      }
      const agentMealsMatch = sub.match(/^members\/([^/]+)\/meals$/);
      if (agentMealsMatch && method === "POST") {
        return createMealInternal(ctx, agentMealsMatch[1], "agent");
      }
      if (agentMealsMatch && method === "GET") {
        const meals = await ctx.repo.listMealLogs({
          memberId: agentMealsMatch[1],
          localDate: url.searchParams.get("date") ?? undefined,
          fromDate: url.searchParams.get("from") ?? undefined,
          toDate: url.searchParams.get("to") ?? undefined,
        });
        return json({ meals: meals.map(toMealView) });
      }
      if (sub === "meals/pending" && method === "GET") {
        const pending = await ctx.repo.listMealLogs({ status: "pending" });
        const members = new Map((await ctx.repo.listMembers()).map((m) => [m.id, m]));
        return json({
          meals: pending.map((m) => ({
            ...toMealView(m),
            memberName: members.get(m.memberId)?.displayName ?? m.memberId,
          })),
        });
      }
      const agentMealIdMatch = sub.match(/^meals\/([^/]+)$/);
      if (agentMealIdMatch && method === "PATCH") {
        return updateMealInternal(ctx, agentMealIdMatch[1], await readJsonBody(request), "agent");
      }
      if (agentMealIdMatch && method === "DELETE") {
        const deleted = await ctx.repo.deleteMealLog(agentMealIdMatch[1]);
        return deleted ? json({ ok: true }) : err("NOT_FOUND", "未找到该饮食记录", 404);
      }
      const agentReviewsMatch = sub.match(/^members\/([^/]+)\/reviews$/);
      if (agentReviewsMatch && method === "POST") {
        return createReviewInternal(ctx, agentReviewsMatch[1], await readJsonBody(request), "agent");
      }
      const agentContextMatch = sub.match(/^members\/([^/]+)\/context$/);
      if (agentContextMatch && method === "GET") {
        const member = await ctx.repo.getMemberById(agentContextMatch[1]);
        if (!member) return err("NOT_FOUND", "未找到该会员", 404);
        const daysCount = Math.min(30, Math.max(1, Math.round(safeNum(url.searchParams.get("days"), 7))));
        return json(await buildMemberContext(ctx, member, daysCount));
      }
      if (sub === "activity" && method === "GET") {
        const logs = await ctx.repo.listActivityLogs({
          memberId: url.searchParams.get("memberId") ?? undefined,
          limit: safeNum(url.searchParams.get("limit"), 30),
        });
        return json({ logs });
      }
      return err("NOT_FOUND", "未找到 Agent API 路由", 404);
    }

    // --- Coach API (/api/v2/coach/*) ---
    if (path.startsWith("coach/")) {
      if (!(await isCoachAuthorized(ctx))) return err("COACH_AUTH_REQUIRED", "请先登录教练工作台", 401);
      const sub = path.replace(/^coach\//, "");

      if (sub === "overview" && method === "GET") {
        const today = localToday();
        const [members, pendingMeals, todayMeals, recentLogs] = await Promise.all([
          ctx.repo.listMembers(),
          ctx.repo.listMealLogs({ status: "pending" }),
          ctx.repo.listMealLogs({ localDate: today }),
          ctx.repo.listActivityLogs({ limit: 30 }),
        ]);

        const enrichedMembers = await Promise.all(
          members.map(async (member) => {
            const [todayPlan, todayCheckins, todayFeedback] = await Promise.all([
              ctx.repo.getTrainingDay(member.id, today),
              ctx.repo.listCheckins(member.id, { localDate: today }),
              ctx.repo.getFeedback(member.id, today),
            ]);
            const memberTodayMeals = todayMeals.filter((m) => m.memberId === member.id && m.status === "calculated");
            const memberPendingCount = pendingMeals.filter((m) => m.memberId === member.id).length;
            const totalExercises = todayPlan?.exercises.length ?? 0;
            const doneExercises = todayCheckins.filter((c) => c.itemType === "exercise" && c.completed).length;
            return {
              ...toPublicMember(member),
              todaySummary: {
                date: today,
                planTitle: todayPlan?.title ?? null,
                dayType: todayPlan?.dayType ?? null,
                totalExercises,
                doneExercises,
                intakeKcal: memberTodayMeals.reduce((s, m) => s + m.totalKcal, 0),
                targetKcal: todayPlan?.dailyKcalTarget ?? member.targetKcal,
                pendingMealsCount: memberPendingCount,
                painLevel: todayFeedback?.painLevel ?? "none",
              },
            };
          }),
        );

        const memberNameMap = new Map(members.map((m) => [m.id, m.displayName]));
        return json({
          today,
          members: enrichedMembers,
          pendingMeals: pendingMeals.map((m) => ({ ...toMealView(m), memberName: memberNameMap.get(m.memberId) ?? m.memberId })),
          recentActivity: recentLogs,
        });
      }

      if (sub === "seed-demo" && method === "POST") {
        return seedDemoMember(ctx, "coach");
      }
      if (sub === "members" && method === "POST") {
        return createMemberInternal(ctx, await readJsonBody(request), "coach");
      }
      const coachMemberMatch = sub.match(/^members\/([^/]+)$/);
      if (coachMemberMatch && method === "GET") {
        const member = await ctx.repo.getMemberById(coachMemberMatch[1]);
        if (!member) return err("NOT_FOUND", "未找到该会员", 404);
        const daysCount = Math.min(30, Math.max(1, Math.round(safeNum(url.searchParams.get("days"), 14))));
        const [contextData, activity] = await Promise.all([
          buildMemberContext(ctx, member, daysCount),
          ctx.repo.listActivityLogs({ memberId: member.id, limit: 40 }),
        ]);
        return json({ ...contextData, activity });
      }
      if (coachMemberMatch && method === "PATCH") {
        return updateMemberInternal(ctx, coachMemberMatch[1], await readJsonBody(request), "coach");
      }
      if (coachMemberMatch && method === "DELETE") {
        return deleteMemberInternal(ctx, coachMemberMatch[1], "coach");
      }
      const coachPlanMatch = sub.match(/^members\/([^/]+)\/plan-days$/);
      if (coachPlanMatch && method === "PUT") {
        return upsertPlanDaysInternal(ctx, coachPlanMatch[1], await readJsonBody(request), "coach");
      }
      const coachMealsMatch = sub.match(/^members\/([^/]+)\/meals$/);
      if (coachMealsMatch && method === "POST") {
        return createMealInternal(ctx, coachMealsMatch[1], "coach");
      }
      const coachMealIdMatch = sub.match(/^meals\/([^/]+)$/);
      if (coachMealIdMatch && method === "PATCH") {
        return updateMealInternal(ctx, coachMealIdMatch[1], await readJsonBody(request), "coach");
      }
      if (coachMealIdMatch && method === "DELETE") {
        const deleted = await ctx.repo.deleteMealLog(coachMealIdMatch[1]);
        return deleted ? json({ ok: true }) : err("NOT_FOUND", "未找到该饮食记录", 404);
      }
      const coachReviewsMatch = sub.match(/^members\/([^/]+)\/reviews$/);
      if (coachReviewsMatch && method === "POST") {
        return createReviewInternal(ctx, coachReviewsMatch[1], await readJsonBody(request), "coach");
      }
      if (sub === "import-bundle" && method === "POST") {
        return importBundleInternal(ctx, await readJsonBody(request));
      }
      return err("NOT_FOUND", "未找到 Coach API 路由", 404);
    }

    // --- Member Profile H5 API (/api/v2/m/:accessToken/*) ---
    const memberRoute = path.match(/^m\/([^/]+)(?:\/(.*))?$/);
    if (memberRoute) {
      const accessToken = decodeURIComponent(memberRoute[1]).trim().replace(/[^a-zA-Z0-9_-]+$/g, "");
      const sub = memberRoute[2] ?? "";
      const member = await ctx.repo.getMemberByAccessToken(accessToken);
      if (!member || member.status === "archived") {
        return err("NOT_FOUND", "专属主页不存在或已归档", 404);
      }

      if (sub === "meta" && method === "GET") {
        const unlocked = await isMemberUnlocked(ctx, member);
        return json({
          displayName: member.displayName,
          avatarText: member.avatarText,
          pinRequired: Boolean(member.pinHash),
          unlocked,
        });
      }

      if (sub === "verify-pin" && method === "POST") {
        if (!member.pinHash) return json({ unlocked: true });
        const input = await readJsonBody(request);
        const pin = safeStr(input.pin);
        if (!pin) return err("INVALID_PIN", "请输入 4 位口令", 400);
        const candidateHash = await hashPin(member.id, pin);
        if (candidateHash !== member.pinHash) return err("PIN_MISMATCH", "口令不正确，请重试", 401);
        const pinToken = await signToken(
          JSON.stringify({ kind: "wb_member_pin", memberId: member.id, pinHash: member.pinHash, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 }),
          signingSecret(env),
        );
        return json(
          { unlocked: true, pinToken },
          200,
          { "set-cookie": `ql_pin_${member.id}=${encodeURIComponent(pinToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000` },
        );
      }

      if (!(await isMemberUnlocked(ctx, member))) {
        return err("PIN_REQUIRED", "请先输入 4 位访问口令", 401);
      }

      if (sub === "profile" && method === "GET") {
        const reviews = await ctx.repo.listReviews(member.id, 10);
        return json({ member: toPublicMember(member), reviews });
      }

      if (sub === "day" && method === "GET") {
        const requestedDate = url.searchParams.get("date") ?? localToday();
        const localDate = isCalendarDate(requestedDate) ? requestedDate : localToday();
        return json(await buildDayResponse(ctx, member, localDate));
      }

      if (sub === "calendar" && method === "GET") {
        const month = url.searchParams.get("month") ?? localToday().slice(0, 7);
        const safeMonth = /^\d{4}-\d{2}$/.test(month) ? month : localToday().slice(0, 7);
        const fromDate = `${safeMonth}-01`;
        const toDate = `${safeMonth}-31`;
        const [days, meals, checkins] = await Promise.all([
          ctx.repo.listTrainingDays(member.id, fromDate, toDate),
          ctx.repo.listMealLogs({ memberId: member.id, fromDate, toDate }),
          ctx.repo.listCheckins(member.id, { fromDate, toDate }),
        ]);

        const byDate = new Map<string, {
          date: string;
          title: string | null;
          dayType: DayType | null;
          totalExercises: number;
          doneExercises: number;
          intakeKcal: number;
          targetKcal: number;
          pendingMeals: number;
        }>();

        const ensure = (date: string) => {
          let entry = byDate.get(date);
          if (!entry) {
            entry = { date, title: null, dayType: null, totalExercises: 0, doneExercises: 0, intakeKcal: 0, targetKcal: member.targetKcal, pendingMeals: 0 };
            byDate.set(date, entry);
          }
          return entry;
        };

        for (const d of days) {
          const entry = ensure(d.localDate);
          entry.title = d.title;
          entry.dayType = d.dayType;
          entry.totalExercises = d.exercises.length;
          entry.targetKcal = d.dailyKcalTarget ?? member.targetKcal;
        }
        for (const m of meals) {
          const entry = ensure(m.localDate);
          if (m.status === "calculated") entry.intakeKcal += m.totalKcal;
          else entry.pendingMeals += 1;
        }
        for (const c of checkins) {
          if (c.itemType === "exercise" && c.completed) {
            ensure(c.localDate).doneExercises += 1;
          }
        }

        return json({
          month: safeMonth,
          days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
        });
      }

      if (sub === "checkins" && method === "PUT") {
        const input = await readJsonBody(request);
        const localDate = isCalendarDate(safeStr(input.localDate || input.date)) ? safeStr(input.localDate || input.date) : localToday();
        const itemKey = safeStr(input.itemKey || input.itemId);
        if (!itemKey) return err("INVALID_INPUT", "缺少 itemKey", 400);
        const itemType = (["exercise", "meal", "water"].includes(safeStr(input.itemType)) ? safeStr(input.itemType) : "exercise") as "exercise" | "meal" | "water";
        const completed = input.completed !== false;
        const now = nowIso();
        const saved = await ctx.repo.upsertCheckin({
          id: makeId("chk"),
          memberId: member.id,
          localDate,
          itemKey,
          itemType,
          completed,
          note: safeStr(input.note),
          createdAt: now,
          updatedAt: now,
        });
        return json({ checkin: saved });
      }

      if (sub === "feedback" && method === "PUT") {
        const input = await readJsonBody(request);
        const localDate = isCalendarDate(safeStr(input.localDate || input.date)) ? safeStr(input.localDate || input.date) : localToday();
        const painLevel = (["none", "mild", "moderate", "severe"].includes(safeStr(input.painLevel)) ? safeStr(input.painLevel) : "none") as PainLevel;
        const energyLevel = (["low", "normal", "high"].includes(safeStr(input.energyLevel)) ? safeStr(input.energyLevel) : "normal") as EnergyLevel;
        const hungerLevel = (["low", "normal", "high"].includes(safeStr(input.hungerLevel)) ? safeStr(input.hungerLevel) : "normal") as HungerLevel;
        const now = nowIso();
        const saved = await ctx.repo.upsertFeedback({
          id: makeId("fb"),
          memberId: member.id,
          localDate,
          painLevel,
          energyLevel,
          hungerLevel,
          note: safeStr(input.note),
          createdAt: now,
          updatedAt: now,
        });
        if (painLevel !== "none") {
          await logActivity(ctx, "member", member.id, "feedback.pain", `${member.displayName} 反馈 ${localDate} 身体不适（${painLevel}）${saved.note ? `：${saved.note}` : ""}`, { localDate, painLevel });
        }
        return json({ feedback: saved });
      }

      if (sub === "meals" && method === "POST") {
        return createMealInternal(ctx, member.id, "member");
      }

      if (sub === "reviews" && method === "GET") {
        const reviews = await ctx.repo.listReviews(member.id, 20);
        return json({ reviews });
      }
    }

    return err("NOT_FOUND", "API v2 route not found", 404);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Unexpected workbench API error";
    return err("INTERNAL_ERROR", env.DEV_MODE === "true" || isLocalhostRequest(request) ? message : "服务暂时不可用", 500);
  }
}
