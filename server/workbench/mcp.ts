import { enrichPlanExercises, normalizeMealItems, normalizePlanExercises } from "./catalog-match";
import { createWorkbenchContext, localToday } from "./handlers";
import { normalizeImportBundle } from "./import-normalizer";
import type { MealLogItem, MealType, PlanExercise, ReviewPeriodType, WorkbenchEnv, WorkbenchMember, WorkbenchReview, WorkbenchTrainingDay } from "./types";

const MCP_PROTOCOL_VERSION = "2025-03-26";

type JsonRecord = Record<string, unknown>;

function corsHeaders(origin?: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin || "*",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, mcp-session-id, mcp-protocol-version",
    "access-control-expose-headers": "mcp-session-id",
  };
}

function jsonResp(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders(), ...extraHeaders },
  });
}

function htmlResp(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function signingSecret(env: WorkbenchEnv): string {
  return env.DATA_ENCRYPTION_KEY || env.AGENT_API_KEY || env.COACH_TOKEN || "qinglian-local-workbench-secret";
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return toBase64Url(new Uint8Array(digest));
}

async function signPayload(payloadObj: Record<string, unknown>, secret: string): Promise<string> {
  const jsonText = JSON.stringify(payloadObj);
  const encoded = toBase64Url(new TextEncoder().encode(jsonText));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded));
  return `${encoded}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyPayload<T extends Record<string, unknown>>(token: string, secret: string): Promise<T | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expectedSig = toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded))));
  if (expectedSig !== sig) return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (encoded.length % 4)) % 4);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const decoded = JSON.parse(new TextDecoder().decode(bytes)) as T;
    if (typeof decoded.exp === "number" && decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

function isLocalhost(request: Request): boolean {
  try {
    const host = new URL(request.url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function parseBearer(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() || null : null;
}

async function isMcpAuthorized(request: Request, env: WorkbenchEnv): Promise<boolean> {
  const token = parseBearer(request) ?? request.headers.get("x-agent-key");
  if (!token) return false;
  if (env.AGENT_API_KEY && token === env.AGENT_API_KEY) return true;
  if (env.COACH_TOKEN && token === env.COACH_TOKEN) return true;
  if ((env.DEV_MODE === "true" || (!env.AGENT_API_KEY && isLocalhost(request))) && (token === "dev-agent" || token === "dev-coach")) {
    return true;
  }
  const verified = await verifyPayload<{ kind?: string }>(token, signingSecret(env));
  return verified?.kind === "mcp_oauth_access";
}

function addDays(dateStr: string, delta: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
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

function normalizeMealType(value: unknown): MealType {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "breakfast" || v === "早餐") return "breakfast";
  if (v === "lunch" || v === "午餐") return "lunch";
  if (v === "dinner" || v === "晚餐") return "dinner";
  return "snack";
}

async function resolveMember(repo: ReturnType<typeof createWorkbenchContext>["repo"], args: JsonRecord): Promise<WorkbenchMember | null> {
  const memberId = typeof args.memberId === "string" ? args.memberId.trim() : "";
  if (memberId) {
    const byId = await repo.getMemberById(memberId);
    if (byId) return byId;
  }
  const nameQuery = String(args.memberName ?? args.displayName ?? args.name ?? "").trim();
  if (!nameQuery) return null;
  const all = await repo.listMembers();
  return (
    all.find((m) => m.displayName === nameQuery) ??
    all.find((m) => m.displayName.toLowerCase() === nameQuery.toLowerCase()) ??
    all.find((m) => m.displayName.includes(nameQuery) || nameQuery.includes(m.displayName)) ??
    null
  );
}

const MCP_TOOLS = [
  {
    name: "list_members",
    description: "列出轻练私教工作台中的所有会员及今日训练与热量概览。在不知道会员 ID 时可先调用此工具。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_member_context",
    description: "获取某位会员的完整全景数据：身体档案、热量/三大营养素目标、近 N 天训练计划、每日实际饮食记录与热量汇总、身体不适反馈与历史复盘。写周复盘或调整计划前应先调用。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "会员 ID（与 memberName 二选一）" },
        memberName: { type: "string", description: "会员昵称，例如 小满（与 memberId 二选一）" },
        days: { type: "number", description: "回溯天数，默认 7，最大 30" },
      },
    },
  },
  {
    name: "upsert_member",
    description: "新建会员档案或更新已有会员的档案与每日营养目标（身高、体重、目标、热量、蛋白/碳水/脂肪预算、伤痛与过敏备注、教练备忘）。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "更新已有会员时可传 ID；不传则按 displayName 查找或新建" },
        displayName: { type: "string", description: "会员昵称（新建时必填）" },
        goal: { type: "string", description: "训练目标，如 30天温和减脂" },
        heightCm: { type: "number", description: "身高（cm）" },
        weightKg: { type: "number", description: "体重（kg）" },
        targetKcal: { type: "number", description: "每日热量目标（kcal）" },
        targetProteinG: { type: "number", description: "每日蛋白质目标（g）" },
        targetCarbsG: { type: "number", description: "每日碳水目标（g）" },
        targetFatG: { type: "number", description: "每日脂肪目标（g）" },
        sessionsPerWeek: { type: "number", description: "每周训练次数（1-7）" },
        injuryNotes: { type: "string", description: "伤痛与禁忌说明" },
        allergyNotes: { type: "string", description: "食物过敏说明" },
        coachNotes: { type: "string", description: "教练备忘" },
      },
      required: ["displayName"],
    },
  },
  {
    name: "upsert_training_plan",
    description: "为指定会员批量写入或更新 1 天至多天的训练计划（支持把教练的 PPT / 文字课表原样结构化写入，支持任意自定义动作、组数、次数、重量、RPE、备注；匹配内置 49 动作库会自动挂载动作演示）。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "会员 ID（与 memberName 二选一）" },
        memberName: { type: "string", description: "会员昵称（与 memberId 二选一）" },
        sourceRef: { type: "string", description: "计划来源说明，如 春季减脂-W2.pptx" },
        days: {
          type: "array",
          description: "每日训练计划数组",
          items: {
            type: "object",
            properties: {
              localDate: { type: "string", description: "日期 YYYY-MM-DD" },
              title: { type: "string", description: "当日主题，如 全身力量日" },
              dayType: { type: "string", enum: ["training", "recovery", "rest"] },
              dailyKcalTarget: { type: "number", description: "当日热量目标（可选）" },
              coachTip: { type: "string", description: "教练当日提醒" },
              exercises: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string", description: "动作名称" },
                    section: { type: "string", description: "区块，如 热身 / 主项 / 拉伸" },
                    sets: { type: ["number", "string"], description: "组数" },
                    reps: { type: ["number", "string"], description: "次数或时长" },
                    weight: { type: "string", description: "重量/器械负荷" },
                    rpe: { type: "string", description: "RPE 强度" },
                    restSeconds: { type: "number", description: "组间休息秒数" },
                    notes: { type: "string", description: "动作要点或备注" },
                  },
                  required: ["name"],
                },
              },
            },
            required: ["localDate", "title"],
          },
        },
      },
      required: ["days"],
    },
  },
  {
    name: "log_meal",
    description: "为指定会员记录一餐实际饮食（通常在看图分析完会员发来的饭菜照片后直接调用）。自动计算并保存食物明细、总热量 kcal、蛋白质/碳水/脂肪克数与教练点评。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "会员 ID（与 memberName 二选一）" },
        memberName: { type: "string", description: "会员昵称（与 memberId 二选一）" },
        localDate: { type: "string", description: "用餐日期 YYYY-MM-DD，默认今天" },
        mealType: { type: "string", enum: ["breakfast", "lunch", "dinner", "snack"], description: "餐次" },
        mealTime: { type: "string", description: "用餐时间 HH:MM（可选）" },
        items: {
          type: "array",
          description: "食物明细列表",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "菜名/食物名" },
              portion: { type: "string", description: "份量描述，如 150g / 1碗" },
              grams: { type: "number", description: "克重（可选）" },
              kcal: { type: "number", description: "热量 kcal" },
              proteinG: { type: "number", description: "蛋白质 g" },
              carbsG: { type: "number", description: "碳水 g" },
              fatG: { type: "number", description: "脂肪 g" },
            },
            required: ["name", "kcal"],
          },
        },
        totalKcal: { type: "number", description: "总热量 kcal（不传则自动求和）" },
        proteinG: { type: "number", description: "总蛋白质 g" },
        carbsG: { type: "number", description: "总碳水 g" },
        fatG: { type: "number", description: "总脂肪 g" },
        note: { type: "string", description: "备注，如饮水量或烹饪方式" },
        coachFeedback: { type: "string", description: "教练饮食点评与改进建议" },
      },
      required: ["mealType", "items"],
    },
  },
  {
    name: "write_weekly_review",
    description: "为指定会员撰写本周/阶段复盘报告（总结、亮点列表、下周调整建议）。写入后会自动出现在该会员的「一页纸周报 PDF」里。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "会员 ID（与 memberName 二选一）" },
        memberName: { type: "string", description: "会员昵称（与 memberId 二选一）" },
        periodType: { type: "string", enum: ["daily", "weekly", "phase"] },
        startDate: { type: "string", description: "周期开始日期 YYYY-MM-DD" },
        endDate: { type: "string", description: "周期结束日期 YYYY-MM-DD" },
        title: { type: "string", description: "复盘标题，如 第 2 周训练与饮食复盘" },
        summary: { type: "string", description: "复盘正文总结" },
        highlights: { type: "array", items: { type: "string" }, description: "本周亮点标签列表" },
        nextAdjustments: { type: "string", description: "下周训练与饮食调整建议" },
      },
      required: ["summary"],
    },
  },
  {
    name: "get_weekly_report_url",
    description: "获取指定会员本周「一页纸周报 PDF」的网页直达链接，供教练打开一键导出 PDF 发给会员。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "会员 ID（与 memberName 二选一）" },
        memberName: { type: "string", description: "会员昵称（与 memberId 二选一）" },
        endDate: { type: "string", description: "周报结束日期 YYYY-MM-DD（默认今天）" },
      },
    },
  },
  {
    name: "delete_member",
    description: "永久删除指定会员及其所有训练计划、饮食记录与复盘。",
    inputSchema: {
      type: "object",
      properties: {
        memberId: { type: "string", description: "会员 ID（与 memberName 二选一）" },
        memberName: { type: "string", description: "会员昵称（与 memberId 二选一）" },
      },
    },
  },
];

async function executeMcpTool(request: Request, env: WorkbenchEnv, name: string, args: JsonRecord): Promise<{ ok: boolean; data: unknown }> {
  const ctx = createWorkbenchContext(request, env);
  const origin = new URL(request.url).origin;
  const today = localToday();
  const now = new Date().toISOString();

  if (name === "list_members") {
    const members = await ctx.repo.listMembers();
    const todayMeals = await ctx.repo.listMealLogs({ localDate: today });
    const rows = await Promise.all(
      members.map(async (m) => {
        const plan = await ctx.repo.getTrainingDay(m.id, today);
        const meals = todayMeals.filter((item) => item.memberId === m.id && item.status === "calculated");
        return {
          id: m.id,
          displayName: m.displayName,
          goal: m.goal,
          weightKg: m.weightKg,
          targetKcal: m.targetKcal,
          todayPlanTitle: plan?.title ?? null,
          todayIntakeKcal: meals.reduce((s, item) => s + item.totalKcal, 0),
          todayMealCount: meals.length,
          weeklyReportUrl: `${origin}/coach/report/${m.id}`,
        };
      }),
    );
    return { ok: true, data: { today, count: rows.length, members: rows } };
  }

  if (name === "get_member_context") {
    const member = await resolveMember(ctx.repo, args);
    if (!member) return { ok: false, data: { error: "未找到该会员，请先用 list_members 查看或用 upsert_member 新建" } };
    const daysCount = Math.min(30, Math.max(1, Math.round(Number(args.days) || 7)));
    const fromDate = addDays(today, -(daysCount - 1));
    const [trainingDays, meals, checkins, feedback, reviews] = await Promise.all([
      ctx.repo.listTrainingDays(member.id, fromDate, addDays(today, 7)),
      ctx.repo.listMealLogs({ memberId: member.id, fromDate, toDate: today }),
      ctx.repo.listCheckins(member.id, { fromDate, toDate: today }),
      ctx.repo.listFeedback(member.id, fromDate, today),
      ctx.repo.listReviews(member.id, 5),
    ]);
    const dailyTotals: Record<string, { kcal: number; proteinG: number; carbsG: number; fatG: number; meals: number }> = {};
    for (const m of meals) {
      if (m.status !== "calculated") continue;
      const cur = dailyTotals[m.localDate] ?? { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, meals: 0 };
      cur.kcal += m.totalKcal;
      cur.proteinG = Math.round((cur.proteinG + m.proteinG) * 10) / 10;
      cur.carbsG = Math.round((cur.carbsG + m.carbsG) * 10) / 10;
      cur.fatG = Math.round((cur.fatG + m.fatG) * 10) / 10;
      cur.meals += 1;
      dailyTotals[m.localDate] = cur;
    }
    return {
      ok: true,
      data: {
        today,
        window: { fromDate, toDate: today, days: daysCount },
        member: {
          id: member.id,
          displayName: member.displayName,
          goal: member.goal,
          heightCm: member.heightCm,
          weightKg: member.weightKg,
          targetKcal: member.targetKcal,
          targetProteinG: member.targetProteinG,
          targetCarbsG: member.targetCarbsG,
          targetFatG: member.targetFatG,
          sessionsPerWeek: member.sessionsPerWeek,
          injuryNotes: member.injuryNotes,
          allergyNotes: member.allergyNotes,
          coachNotes: member.coachNotes,
          weeklyReportUrl: `${origin}/coach/report/${member.id}`,
        },
        dailyNutritionTotals: dailyTotals,
        trainingDays: trainingDays.map((d) => ({ ...d, exercises: enrichPlanExercises(d.exercises) })),
        meals,
        checkins,
        feedback,
        reviews,
      },
    };
  }

  if (name === "upsert_member") {
    const existing = await resolveMember(ctx.repo, args);
    const displayName = String(args.displayName ?? existing?.displayName ?? "").trim();
    if (!displayName) return { ok: false, data: { error: "displayName 不能为空" } };
    const member: WorkbenchMember = existing
      ? {
          ...existing,
          displayName,
          goal: args.goal !== undefined ? String(args.goal).trim() : existing.goal,
          heightCm: args.heightCm !== undefined ? (args.heightCm === null ? null : Number(args.heightCm)) : existing.heightCm,
          weightKg: args.weightKg !== undefined ? (args.weightKg === null ? null : Number(args.weightKg)) : existing.weightKg,
          targetKcal: args.targetKcal !== undefined ? Math.max(800, Math.round(Number(args.targetKcal))) : existing.targetKcal,
          targetProteinG: args.targetProteinG !== undefined ? Math.max(20, Math.round(Number(args.targetProteinG))) : existing.targetProteinG,
          targetCarbsG: args.targetCarbsG !== undefined ? Math.max(20, Math.round(Number(args.targetCarbsG))) : existing.targetCarbsG,
          targetFatG: args.targetFatG !== undefined ? Math.max(15, Math.round(Number(args.targetFatG))) : existing.targetFatG,
          sessionsPerWeek: args.sessionsPerWeek !== undefined ? Math.min(7, Math.max(1, Math.round(Number(args.sessionsPerWeek)))) : existing.sessionsPerWeek,
          injuryNotes: args.injuryNotes !== undefined ? String(args.injuryNotes).trim() : existing.injuryNotes,
          allergyNotes: args.allergyNotes !== undefined ? String(args.allergyNotes).trim() : existing.allergyNotes,
          coachNotes: args.coachNotes !== undefined ? String(args.coachNotes).trim() : existing.coachNotes,
          updatedBy: "agent",
          updatedAt: now,
        }
      : {
          id: makeId("mem"),
          accessToken: makeAccessToken(),
          pinHash: null,
          displayName,
          avatarText: displayName.slice(0, 1).toUpperCase(),
          status: "active",
          goal: String(args.goal ?? "减脂塑形").trim(),
          heightCm: args.heightCm !== undefined && args.heightCm !== null ? Number(args.heightCm) : null,
          weightKg: args.weightKg !== undefined && args.weightKg !== null ? Number(args.weightKg) : null,
          targetKcal: Math.max(800, Math.round(Number(args.targetKcal) || 1700)),
          targetProteinG: Math.max(20, Math.round(Number(args.targetProteinG) || 110)),
          targetCarbsG: Math.max(20, Math.round(Number(args.targetCarbsG) || 170)),
          targetFatG: Math.max(15, Math.round(Number(args.targetFatG) || 55)),
          sessionsPerWeek: Math.min(7, Math.max(1, Math.round(Number(args.sessionsPerWeek) || 3))),
          injuryNotes: String(args.injuryNotes ?? "").trim(),
          allergyNotes: String(args.allergyNotes ?? "").trim(),
          coachNotes: String(args.coachNotes ?? "").trim(),
          updatedBy: "agent",
          createdAt: now,
          updatedAt: now,
        };
    await ctx.repo.saveMember(member);
    await ctx.repo.appendActivityLog({
      id: makeId("act"),
      memberId: member.id,
      actorType: "agent",
      action: existing ? "member.updated" : "member.created",
      summary: `MCP Agent ${existing ? "更新了" : "新建了"}会员「${member.displayName}」的档案`,
      payload: { via: "mcp" },
      createdAt: now,
    });
    return {
      ok: true,
      data: {
        action: existing ? "updated" : "created",
        member: {
          id: member.id,
          displayName: member.displayName,
          goal: member.goal,
          targetKcal: member.targetKcal,
          dashboardUrl: `${origin}/coach`,
          weeklyReportUrl: `${origin}/coach/report/${member.id}`,
        },
      },
    };
  }

  if (name === "upsert_training_plan") {
    const member = await resolveMember(ctx.repo, args);
    if (!member) return { ok: false, data: { error: "未找到该会员，请提供正确的 memberId 或 memberName" } };
    const norm = normalizeImportBundle(args);
    if (!norm.days.length) return { ok: false, data: { error: "未解析到有效的训练日 days（需要 YYYY-MM-DD 格式的 localDate）" } };
    const sourceRef = String(args.sourceRef ?? norm.sourceRef ?? "MCP 同步").trim();
    const saved: WorkbenchTrainingDay[] = [];
    for (const d of norm.days) {
      const existing = await ctx.repo.getTrainingDay(member.id, d.localDate);
      const day: WorkbenchTrainingDay = {
        id: existing?.id ?? makeId("day"),
        memberId: member.id,
        localDate: d.localDate,
        title: d.title,
        dayType: d.dayType ?? existing?.dayType ?? "training",
        exercises: normalizePlanExercises(d.exercises as PlanExercise[]),
        plannedMeals: existing?.plannedMeals ?? [],
        dailyKcalTarget: d.dailyKcalTarget ?? existing?.dailyKcalTarget ?? member.targetKcal,
        coachTip: d.coachTip ?? existing?.coachTip ?? "",
        sourceRef: d.sourceRef || sourceRef,
        updatedBy: "agent",
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      saved.push(await ctx.repo.upsertTrainingDay(day));
    }
    await ctx.repo.appendActivityLog({
      id: makeId("act"),
      memberId: member.id,
      actorType: "agent",
      action: "plan.upserted",
      summary: `MCP Agent 更新了 ${member.displayName} 的 ${saved.length} 天训练计划（${sourceRef}）`,
      payload: { via: "mcp", count: saved.length },
      createdAt: now,
    });
    return {
      ok: true,
      data: {
        member: member.displayName,
        count: saved.length,
        dates: saved.map((d) => d.localDate),
        dashboardUrl: `${origin}/coach`,
      },
    };
  }

  if (name === "log_meal") {
    const member = await resolveMember(ctx.repo, args);
    if (!member) return { ok: false, data: { error: "未找到该会员，请提供正确的 memberId 或 memberName" } };
    const norm = normalizeImportBundle({ meals: [args] });
    const parsed = norm.meals[0];
    if (!parsed) return { ok: false, data: { error: "缺少有效的食物明细 items 或热量" } };
    const items = normalizeMealItems(parsed.items as MealLogItem[]);
    const sumKcal = items.reduce((s, it) => s + it.kcal, 0);
    const sumP = items.reduce((s, it) => s + (it.proteinG ?? 0), 0);
    const sumC = items.reduce((s, it) => s + (it.carbsG ?? 0), 0);
    const sumF = items.reduce((s, it) => s + (it.fatG ?? 0), 0);
    const localDate = parsed.localDate ?? today;
    const mealType = normalizeMealType(parsed.mealType);
    const totalKcal = parsed.totalKcal !== undefined ? Math.round(parsed.totalKcal) : Math.round(sumKcal);
    const proteinG = Math.round((parsed.proteinG ?? sumP) * 10) / 10;
    const carbsG = Math.round((parsed.carbsG ?? sumC) * 10) / 10;
    const fatG = Math.round((parsed.fatG ?? sumF) * 10) / 10;

    const meal = await ctx.repo.saveMealLog({
      id: makeId("meal"),
      memberId: member.id,
      localDate,
      mealType,
      mealTime: parsed.mealTime || new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(11, 16),
      photoKey: null,
      status: "calculated",
      items,
      totalKcal,
      proteinG,
      carbsG,
      fatG,
      note: parsed.note || "",
      coachFeedback: parsed.coachFeedback || "",
      loggedBy: "agent",
      calculatedBy: "agent",
      createdAt: now,
      updatedAt: now,
    });
    const mealLabels: Record<MealType, string> = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐" };
    await ctx.repo.appendActivityLog({
      id: makeId("act"),
      memberId: member.id,
      actorType: "agent",
      action: "meal.logged",
      summary: `MCP Agent 记录了 ${member.displayName} ${localDate} ${mealLabels[mealType]}（${totalKcal} kcal）`,
      payload: { via: "mcp", mealId: meal.id, totalKcal },
      createdAt: now,
    });
    const allDayMeals = (await ctx.repo.listMealLogs({ memberId: member.id, localDate })).filter((m) => m.status === "calculated");
    const dayTotalKcal = allDayMeals.reduce((s, m) => s + m.totalKcal, 0);
    return {
      ok: true,
      data: {
        mealId: meal.id,
        member: member.displayName,
        localDate,
        mealType,
        totalKcal,
        proteinG,
        carbsG,
        fatG,
        dayAccumulatedKcal: dayTotalKcal,
        dayTargetKcal: member.targetKcal,
      },
    };
  }

  if (name === "write_weekly_review") {
    const member = await resolveMember(ctx.repo, args);
    if (!member) return { ok: false, data: { error: "未找到该会员" } };
    const summary = String(args.summary ?? "").trim();
    if (!summary) return { ok: false, data: { error: "summary 不能为空" } };
    const endDate = typeof args.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.endDate) ? args.endDate : today;
    const startDate = typeof args.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.startDate) ? args.startDate : addDays(endDate, -6);
    const periodType = (["daily", "weekly", "phase"].includes(String(args.periodType)) ? String(args.periodType) : "weekly") as ReviewPeriodType;
    const review: WorkbenchReview = {
      id: makeId("rev"),
      memberId: member.id,
      periodType,
      startDate,
      endDate,
      title: String(args.title ?? `${startDate} ~ ${endDate} 周度复盘`).trim(),
      summary,
      highlights: Array.isArray(args.highlights) ? args.highlights.map((x) => String(x).trim()).filter(Boolean) : [],
      nextAdjustments: String(args.nextAdjustments ?? "").trim(),
      authorType: "agent",
      createdAt: now,
      updatedAt: now,
    };
    await ctx.repo.saveReview(review);
    await ctx.repo.appendActivityLog({
      id: makeId("act"),
      memberId: member.id,
      actorType: "agent",
      action: "review.written",
      summary: `MCP Agent 为 ${member.displayName} 生成了复盘：${review.title}`,
      payload: { via: "mcp", reviewId: review.id },
      createdAt: now,
    });
    return {
      ok: true,
      data: {
        reviewId: review.id,
        member: member.displayName,
        title: review.title,
        weeklyReportUrl: `${origin}/coach/report/${member.id}?end=${endDate}`,
      },
    };
  }

  if (name === "get_weekly_report_url") {
    const member = await resolveMember(ctx.repo, args);
    if (!member) return { ok: false, data: { error: "未找到该会员" } };
    const endDate = typeof args.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.endDate) ? args.endDate : today;
    return {
      ok: true,
      data: {
        member: member.displayName,
        weeklyReportUrl: `${origin}/coach/report/${member.id}?end=${endDate}`,
        hint: "在浏览器打开此链接，点击「导出 / 打印一页纸 PDF」即可保存并发送给会员。",
      },
    };
  }

  if (name === "delete_member") {
    const member = await resolveMember(ctx.repo, args);
    if (!member) return { ok: false, data: { error: "未找到该会员" } };
    const { deleted, photoKeys } = await ctx.repo.deleteMember(member.id);
    if (!deleted) return { ok: false, data: { error: "删除失败" } };
    for (const k of photoKeys) await ctx.media.delete(k).catch(() => {});
    await ctx.repo.appendActivityLog({
      id: makeId("act"),
      memberId: null,
      actorType: "agent",
      action: "member.deleted",
      summary: `MCP Agent 删除了会员「${member.displayName}」`,
      payload: { via: "mcp", deletedMemberId: member.id },
      createdAt: now,
    });
    return { ok: true, data: { deleted: true, memberId: member.id, displayName: member.displayName } };
  }

  return { ok: false, data: { error: `未知工具：${name}` } };
}

// --- OAuth 2.0 Discovery, Dynamic Client Registration, PKCE Authorize & Token ---

export async function handleMcpAndOAuth(request: Request, env: WorkbenchEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const origin = url.origin;

  if (method === "OPTIONS" && (path === "/mcp" || path.startsWith("/.well-known/oauth") || path.startsWith("/oauth/"))) {
    return new Response(null, { status: 204, headers: corsHeaders(request.headers.get("origin")) });
  }

  // RFC 9728 Protected Resource Metadata
  if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp") {
    return jsonResp({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: ["workbench:read", "workbench:write"],
    });
  }

  // RFC 8414 Authorization Server Metadata
  if (path === "/.well-known/oauth-authorization-server") {
    return jsonResp({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      scopes_supported: ["workbench:read", "workbench:write"],
    });
  }

  // RFC 7591 Dynamic Client Registration (stateless, accepts any MCP client)
  if (path === "/oauth/register" && method === "POST") {
    let body: JsonRecord = {};
    try {
      body = (await request.json()) as JsonRecord;
    } catch {
      body = {};
    }
    const clientId = `mcp_client_${makeAccessToken().slice(0, 12)}`;
    return jsonResp(
      {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: typeof body.client_name === "string" ? body.client_name : "MCP Client",
        redirect_uris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      201,
    );
  }

  // OAuth Authorize Screen (GET shows simple coach token approval page; POST validates coach token and redirects with code)
  if (path === "/oauth/authorize" && method === "GET") {
    const clientId = url.searchParams.get("client_id") ?? "";
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    const state = url.searchParams.get("state") ?? "";
    const codeChallenge = url.searchParams.get("code_challenge") ?? "";
    const scope = url.searchParams.get("scope") ?? "workbench:read workbench:write";
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return htmlResp(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>授权接入 · 轻练 MCP 工作台</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F3EEE3;color:#2E2A24;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;padding:20px}
    .card{width:100%;max-width:400px;background:#fff;border:1px solid #E6DDC9;border-radius:24px;padding:26px;box-shadow:0 20px 44px rgba(46,42,36,.12)}
    h1{margin:0 0 6px;font-size:20px}
    p{margin:0 0 18px;font-size:13px;color:#6B6255;line-height:1.6}
    label{display:block;font-size:12px;font-weight:600;color:#6B6255;margin-bottom:6px}
    input[type=password]{width:100%;box-sizing:border-box;border:1.5px solid #D8CBAE;background:#FBF6EA;border-radius:12px;padding:11px 12px;font-size:15px;margin-bottom:16px}
    button{width:100%;border:none;background:#D85C28;color:#fff;border-radius:14px;padding:12px;font-size:14.5px;font-weight:700;cursor:pointer}
  </style>
</head>
<body>
  <form class="card" method="POST" action="/oauth/authorize">
    <h1>授权 Agent 接入「轻练」</h1>
    <p>授权后，你的 MCP Agent（如 Gemini / Claude / Antigravity）即可直接读写会员档案、训练计划、饮食热量与周报。</p>
    <input type="hidden" name="client_id" value="${esc(clientId)}" />
    <input type="hidden" name="redirect_uri" value="${esc(redirectUri)}" />
    <input type="hidden" name="state" value="${esc(state)}" />
    <input type="hidden" name="code_challenge" value="${esc(codeChallenge)}" />
    <input type="hidden" name="scope" value="${esc(scope)}" />
    <label for="token">输入你的轻练教练口令（COACH_TOKEN 或 AGENT_API_KEY）</label>
    <input id="token" name="coach_token" type="password" placeholder="输入口令以确认授权" required autofocus />
    <button type="submit">允许接入轻练 MCP</button>
  </form>
</body>
</html>`);
  }

  if (path === "/oauth/authorize" && method === "POST") {
    const form = await request.formData();
    const provided = String(form.get("coach_token") ?? "").trim();
    const redirectUri = String(form.get("redirect_uri") ?? "").trim();
    const state = String(form.get("state") ?? "").trim();
    const clientId = String(form.get("client_id") ?? "").trim();
    const codeChallenge = String(form.get("code_challenge") ?? "").trim();

    const valid =
      Boolean(env.COACH_TOKEN && provided === env.COACH_TOKEN) ||
      Boolean(env.AGENT_API_KEY && provided === env.AGENT_API_KEY) ||
      ((env.DEV_MODE === "true" || (!env.COACH_TOKEN && isLocalhost(request))) && (provided === "dev-coach" || provided === "dev-agent"));

    if (!valid) {
      return htmlResp(`<p style="font-family:sans-serif;padding:40px;color:#B4382A">口令不正确，请返回重试。</p>`, 401);
    }
    if (!redirectUri) return jsonResp({ error: "invalid_request", error_description: "Missing redirect_uri" }, 400);

    const code = await signPayload(
      { kind: "mcp_oauth_code", clientId, redirectUri, codeChallenge, exp: Date.now() + 1000 * 60 * 5 },
      signingSecret(env),
    );
    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    if (state) target.searchParams.set("state", state);
    return Response.redirect(target.toString(), 302);
  }

  if (path === "/oauth/token" && method === "POST") {
    const contentType = request.headers.get("content-type") ?? "";
    let code = "";
    let codeVerifier = "";
    let redirectUri = "";
    if (contentType.includes("application/json")) {
      const body = (await request.json().catch(() => ({}))) as JsonRecord;
      code = String(body.code ?? "");
      codeVerifier = String(body.code_verifier ?? "");
      redirectUri = String(body.redirect_uri ?? "");
    } else {
      const form = await request.formData();
      code = String(form.get("code") ?? "");
      codeVerifier = String(form.get("code_verifier") ?? "");
      redirectUri = String(form.get("redirect_uri") ?? "");
    }

    const parsed = await verifyPayload<{ kind?: string; redirectUri?: string; codeChallenge?: string }>(code, signingSecret(env));
    if (!parsed || parsed.kind !== "mcp_oauth_code") {
      return jsonResp({ error: "invalid_grant", error_description: "Authorization code is invalid or expired" }, 400);
    }
    if (parsed.redirectUri && redirectUri && parsed.redirectUri !== redirectUri) {
      return jsonResp({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400);
    }
    if (parsed.codeChallenge) {
      const computed = await sha256Base64Url(codeVerifier);
      if (computed !== parsed.codeChallenge) {
        return jsonResp({ error: "invalid_grant", error_description: "PKCE code_verifier mismatch" }, 400);
      }
    }

    const accessToken = await signPayload(
      { kind: "mcp_oauth_access", exp: Date.now() + 1000 * 60 * 60 * 24 * 90 },
      signingSecret(env),
    );
    return jsonResp({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 60 * 60 * 24 * 90,
      scope: "workbench:read workbench:write",
    });
  }

  // --- Streamable HTTP MCP Endpoint (/mcp) ---
  if (path !== "/mcp") return null;

  if (method === "GET") {
    return jsonResp({
      name: "qinglian-coach-mcp",
      version: "1.0.0",
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: "streamable-http",
      endpoint: `${origin}/mcp`,
      tools: MCP_TOOLS.map((t) => t.name),
    });
  }

  if (method === "DELETE") {
    return new Response(null, { status: 204, headers: corsHeaders(request.headers.get("origin")) });
  }

  if (method !== "POST") {
    return jsonResp({ error: "Method not allowed" }, 405);
  }

  if (!(await isMcpAuthorized(request, env))) {
    return jsonResp(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized: Bearer token or OAuth required" } },
      401,
      { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` },
    );
  }

  let body: JsonRecord;
  try {
    body = (await request.json()) as JsonRecord;
  } catch {
    return jsonResp({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }

  const rpcId = body.id !== undefined ? body.id : null;
  const rpcMethod = String(body.method ?? "");
  const params = (body.params && typeof body.params === "object" ? body.params : {}) as JsonRecord;

  if (rpcMethod === "notifications/initialized" || rpcMethod === "notifications/cancelled") {
    return new Response(null, { status: 202, headers: corsHeaders(request.headers.get("origin")) });
  }

  if (rpcMethod === "ping") {
    return jsonResp({ jsonrpc: "2.0", id: rpcId, result: {} });
  }

  if (rpcMethod === "initialize") {
    return jsonResp(
      {
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "qinglian-coach-mcp", version: "1.0.0" },
          instructions:
            "你是轻练私教全景看板的 MCP 服务。当教练发来会员资料、训练计划 PPT/文字、饭菜照片估算或周度总结时，请直接调用对应工具写入数据库，无需让教练手动复制粘贴。",
        },
      },
      200,
      { "mcp-session-id": `ql_${makeAccessToken().slice(0, 12)}` },
    );
  }

  if (rpcMethod === "tools/list") {
    return jsonResp({
      jsonrpc: "2.0",
      id: rpcId,
      result: { tools: MCP_TOOLS },
    });
  }

  if (rpcMethod === "tools/call") {
    const toolName = String(params.name ?? "");
    const toolArgs = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as JsonRecord;
    const outcome = await executeMcpTool(request, env, toolName, toolArgs);
    return jsonResp({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        content: [{ type: "text", text: JSON.stringify(outcome.data, null, 2) }],
        isError: !outcome.ok,
      },
    });
  }

  return jsonResp({ jsonrpc: "2.0", id: rpcId, error: { code: -32601, message: `Method not found: ${rpcMethod}` } }, 200);
}
