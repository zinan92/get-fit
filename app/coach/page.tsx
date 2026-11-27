"use client";

/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useState } from "react";
import { normalizeImportBundle } from "../../server/workbench/import-normalizer";
import "./coach.css";

type MemberSummary = {
  id: string;
  accessToken: string;
  profilePath: string;
  pinEnabled: boolean;
  displayName: string;
  avatarText: string;
  status: string;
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
  updatedBy: "agent" | "coach" | "member";
  todaySummary: {
    date: string;
    planTitle: string | null;
    dayType: string | null;
    totalExercises: number;
    doneExercises: number;
    intakeKcal: number;
    targetKcal: number;
    pendingMealsCount: number;
    painLevel: string;
  };
};

type PlanExercise = {
  id: string;
  name: string;
  sets?: number | string;
  reps?: number | string;
  weight?: string;
  rpe?: string;
  restSeconds?: number;
  notes?: string;
  catalogId?: string | null;
};

type TrainingDay = {
  id: string;
  localDate: string;
  title: string;
  dayType: "training" | "recovery" | "rest";
  exercises: PlanExercise[];
  dailyKcalTarget: number | null;
  coachTip: string;
  sourceRef: string;
  updatedBy: "agent" | "coach" | "member";
};

type MealItem = {
  name: string;
  portion?: string;
  grams?: number;
  kcal: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
};

type MealLog = {
  id: string;
  memberId: string;
  memberName?: string;
  localDate: string;
  mealType: "breakfast" | "lunch" | "dinner" | "snack";
  mealTime: string;
  photoUrl: string | null;
  status: "pending" | "calculated";
  items: MealItem[];
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  note: string;
  coachFeedback: string;
  loggedBy: "agent" | "coach" | "member";
  calculatedBy: "agent" | "coach" | "member" | null;
};

type Review = {
  id: string;
  periodType: "daily" | "weekly" | "phase";
  startDate: string;
  endDate: string;
  title: string;
  summary: string;
  highlights: string[];
  nextAdjustments: string;
  authorType: "agent" | "coach";
  createdAt: string;
};

type ActivityLog = {
  id: string;
  memberId: string | null;
  actorType: "agent" | "coach" | "member";
  action: string;
  summary: string;
  createdAt: string;
};

type MemberDetailPayload = {
  today: string;
  member: MemberSummary;
  trainingDays: TrainingDay[];
  meals: MealLog[];
  pendingMeals: MealLog[];
  reviews: Review[];
  activity: ActivityLog[];
};

const mealTypeLabels: Record<MealLog["mealType"], string> = {
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  snack: "加餐",
};

const actorLabels: Record<"agent" | "coach" | "member", string> = {
  agent: "Agent",
  coach: "教练",
  member: "会员",
};

const GEM_SYSTEM_PROMPT = `你是「轻练」健身私教工作台的专属数据整理助手。我会给你发新会员资料、训练计划 PPT/文字、会员饭菜照片或打卡复盘信息。
你必须先用 2-3 句中文简短确认要点，再输出唯一一个标准 JSON 代码块（\`\`\`json ... \`\`\`），字段按需填写、不需要的省略：
{
  "member": { "displayName": "昵称", "goal": "目标", "heightCm": 168, "weightKg": 62, "targetKcal": 1650, "targetProteinG": 115, "targetCarbsG": 160, "targetFatG": 50, "injuryNotes": "", "allergyNotes": "", "coachNotes": "" },
  "sourceRef": "来源说明，如 春季减脂-W2.pptx",
  "days": [{ "localDate": "YYYY-MM-DD", "title": "当日主题", "dayType": "training|recovery|rest", "dailyKcalTarget": 1650, "coachTip": "一句话提醒", "exercises": [{ "name": "动作名", "section": "可选", "sets": 4, "reps": "12", "weight": "10kg", "rpe": "RPE 7.5", "restSeconds": 75, "notes": "备注" }] }],
  "meals": [{ "localDate": "YYYY-MM-DD", "mealType": "breakfast|lunch|dinner|snack", "mealTime": "12:30", "items": [{ "name": "食物名", "portion": "150g", "kcal": 248, "proteinG": 46, "carbsG": 0, "fatG": 5 }], "totalKcal": 500, "proteinG": 49, "carbsG": 45, "fatG": 12, "note": "", "coachFeedback": "给会员的一句点评" }],
  "review": { "periodType": "weekly", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "title": "复盘标题", "summary": "总结", "highlights": ["亮点1"], "nextAdjustments": "下阶段调整建议" }
}
要求：日期一律 YYYY-MM-DD；估算餐食热量时合理计入烹饪用油；JSON 严格合法无注释无尾逗号。`;

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatTimeShort(iso: string): string {
  const dt = new Date(Date.parse(iso) + 8 * 60 * 60 * 1000);
  return `${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")} ${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}

export default function CoachWorkbenchPage() {
  const [sessionToken, setSessionToken] = useState("");
  const [authReady, setAuthReady] = useState(false);
  const [loginInput, setLoginInput] = useState("");
  const [toast, setToast] = useState<{ text: string; tone: "info" | "success" | "error" } | null>(null);
  const [loading, setLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [pendingMeals, setPendingMeals] = useState<MealLog[]>([]);
  const [globalActivity, setGlobalActivity] = useState<ActivityLog[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [detail, setDetail] = useState<MemberDetailPayload | null>(null);
  const [detailTab, setDetailTab] = useState<"plan" | "meals" | "profile" | "activity">("plan");

  // Mobile native drill-down state: "root" (list/todo/activity) vs "detail" (single member focus)
  const [mobileView, setMobileView] = useState<"root" | "detail">("root");
  const [mobileRootTab, setMobileRootTab] = useState<"members" | "todo" | "activity">("members");
  const [showMemberSwitcher, setShowMemberSwitcher] = useState(false);
  const [showActivity, setShowActivity] = useState(false);

  // Modals / Bottom sheets
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newGoal, setNewGoal] = useState("减脂塑形");
  const [newKcal, setNewKcal] = useState("1700");
  const [newPin, setNewPin] = useState("");

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importPhoto, setImportPhoto] = useState<string | null>(null);
  const [importCreateNew, setImportCreateNew] = useState(false);
  const [importing, setImporting] = useState(false);

  const [showPlanModal, setShowPlanModal] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [editDayDate, setEditDayDate] = useState(shanghaiToday());
  const [editDayTitle, setEditDayTitle] = useState("");
  const [editDayType, setEditDayType] = useState<"training" | "recovery" | "rest">("training");
  const [editDayTip, setEditDayTip] = useState("");
  const [editDayExercisesText, setEditDayExercisesText] = useState("");

  const [showPinModal, setShowPinModal] = useState(false);
  const [showMcpModal, setShowMcpModal] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  const [savingPin, setSavingPin] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{ id: string; displayName: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Calculate pending meal inline
  const [calcMealId, setCalcMealId] = useState<string | null>(null);
  const [calcItemsText, setCalcItemsText] = useState("");
  const [calcTotalKcal, setCalcTotalKcal] = useState("");
  const [calcProtein, setCalcProtein] = useState("");
  const [calcCarbs, setCalcCarbs] = useState("");
  const [calcFat, setCalcFat] = useState("");
  const [calcFeedback, setCalcFeedback] = useState("");

  // New review form
  const [reviewTitle, setReviewTitle] = useState("");
  const [reviewSummary, setReviewSummary] = useState("");
  const [reviewNext, setReviewNext] = useState("");

  // Profile edit form
  const [profileForm, setProfileForm] = useState({
    goal: "",
    heightCm: "",
    weightKg: "",
    targetKcal: "1700",
    targetProteinG: "110",
    targetCarbsG: "170",
    targetFatG: "55",
    injuryNotes: "",
    allergyNotes: "",
    coachNotes: "",
  });

  const showToast = useCallback((text: string, tone: "info" | "success" | "error" = "success") => {
    setToast({ text, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.text === text ? null : cur));
    }, 3800);
  }, []);

  const apiFetch = useCallback(
    async <T,>(path: string, init: RequestInit = {}, overrideToken?: string): Promise<T> => {
      const auth = overrideToken ?? sessionToken;
      const res = await fetch(`/api/v2/${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
          ...(init.headers ?? {}),
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "请求失败");
      return data as T;
    },
    [sessionToken],
  );

  const loadMemberDetail = useCallback(
    async (memberId: string, overrideToken?: string) => {
      const data = await apiFetch<MemberDetailPayload>(`coach/members/${memberId}?days=14`, {}, overrideToken);
      setDetail(data);
      const m = data.member;
      setProfileForm({
        goal: m.goal,
        heightCm: m.heightCm !== null ? String(m.heightCm) : "",
        weightKg: m.weightKg !== null ? String(m.weightKg) : "",
        targetKcal: String(m.targetKcal),
        targetProteinG: String(m.targetProteinG),
        targetCarbsG: String(m.targetCarbsG),
        targetFatG: String(m.targetFatG),
        injuryNotes: m.injuryNotes,
        allergyNotes: m.allergyNotes,
        coachNotes: m.coachNotes,
      });
    },
    [apiFetch],
  );

  const loadOverview = useCallback(
    async (overrideToken?: string, keepMemberId?: string): Promise<number> => {
      setLoading(true);
      try {
        const data = await apiFetch<{
          today: string;
          members: MemberSummary[];
          pendingMeals: MealLog[];
          recentActivity: ActivityLog[];
        }>("coach/overview", {}, overrideToken);
        setMembers(data.members);
        setPendingMeals(data.pendingMeals);
        setGlobalActivity(data.recentActivity);
        const preferred = keepMemberId ?? selectedId;
        const nextId = data.members.some((m) => m.id === preferred) ? preferred : (data.members[0]?.id || "");
        if (nextId) {
          setSelectedId(nextId);
          await loadMemberDetail(nextId, overrideToken);
        } else {
          setSelectedId("");
          setDetail(null);
          setMobileView("root");
        }
        return data.members.length;
      } catch (e) {
        showToast(e instanceof Error ? e.message : "加载失败", "error");
        return 0;
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, loadMemberDetail, selectedId, showToast],
  );

  useEffect(() => {
    const saved = localStorage.getItem("ql_v2_coach_session") || "";
    let active = true;
    void (async () => {
      if (!saved) {
        if (active) setAuthReady(true);
        return;
      }
      if (active) {
        setSessionToken(saved);
        setAuthReady(true);
      }
      try {
        const data = await apiFetch<{
          today: string;
          members: MemberSummary[];
          pendingMeals: MealLog[];
          recentActivity: ActivityLog[];
        }>("coach/overview", {}, saved);
        if (!active) return;
        setMembers(data.members);
        setPendingMeals(data.pendingMeals);
        setGlobalActivity(data.recentActivity);
        const firstId = data.members[0]?.id || "";
        if (firstId) {
          setSelectedId(firstId);
          await loadMemberDetail(firstId, saved);
        }
      } catch (e) {
        if (active) showToast(e instanceof Error ? e.message : "加载失败", "error");
      }
    })();
    return () => { active = false; };
  }, [apiFetch, loadMemberDetail, showToast]);

  const openMember = useCallback(
    async (memberId: string, switchTab?: "plan" | "meals" | "profile" | "activity") => {
      setSelectedId(memberId);
      if (switchTab) setDetailTab(switchTab);
      setMobileView("detail");
      setShowMemberSwitcher(false);
      try {
        await loadMemberDetail(memberId);
      } catch (e) {
        showToast(e instanceof Error ? e.message : "加载会员详情失败", "error");
      }
    },
    [loadMemberDetail, showToast],
  );

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/v2/coach/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: loginInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "登录失败");
      localStorage.setItem("ql_v2_coach_session", data.sessionToken);
      setSessionToken(data.sessionToken);
      await loadOverview(data.sessionToken);
      showToast("已登录教练工作台");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "登录失败", "error");
    }
  }

  async function handleSeedDemo() {
    if (seeding) return;
    setSeeding(true);
    try {
      const res = await apiFetch<{ member: MemberSummary }>("coach/seed-demo", { method: "POST" });
      const total = await loadOverview(sessionToken, res.member.id);
      setMobileView("detail");
      showToast(`已生成演示会员「${res.member.displayName}」（当前共 ${total} 位会员）`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "生成演示会员失败", "error");
    } finally {
      setSeeding(false);
    }
  }

  async function handleCreateMember(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      const res = await apiFetch<{ member: MemberSummary }>("coach/members", {
        method: "POST",
        body: JSON.stringify({
          displayName: newName.trim(),
          goal: newGoal.trim(),
          targetKcal: Number(newKcal) || 1700,
          pin: newPin.trim() || undefined,
        }),
      });
      setShowCreate(false);
      setNewName("");
      setNewPin("");
      const total = await loadOverview(sessionToken, res.member.id);
      setMobileView("detail");
      showToast(`已新建会员「${res.member.displayName}」（当前共 ${total} 位）`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "新建失败", "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiFetch(`coach/members/${deleteTarget.id}`, { method: "DELETE" });
      const deletedName = deleteTarget.displayName;
      setDeleteTarget(null);
      setMobileView("root");
      const remaining = await loadOverview(sessionToken, "");
      showToast(`已删除会员「${deletedName}」（剩余 ${remaining} 位）`, "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除失败", "error");
    } finally {
      setDeleting(false);
    }
  }

  function openPlanEditor(day?: TrainingDay) {
    if (day) {
      setEditDayDate(day.localDate);
      setEditDayTitle(day.title);
      setEditDayType(day.dayType);
      setEditDayTip(day.coachTip);
      setEditDayExercisesText(
        day.exercises.map((e) => [e.name, e.sets ?? "", e.reps ?? "", e.weight ?? "", e.notes ?? ""].join(" | ")).join("\n"),
      );
    } else {
      setEditDayDate(detail?.today || shanghaiToday());
      setEditDayTitle("全身力量训练");
      setEditDayType("training");
      setEditDayTip("");
      setEditDayExercisesText("高脚杯深蹲 | 4 | 12 | 10kg | 膝盖与脚尖同向");
    }
    setShowPlanModal(true);
  }

  async function handleSaveTrainingDay(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || savingPlan) return;
    setSavingPlan(true);
    const exercises: PlanExercise[] = editDayExercisesText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const [name, sets, reps, weight, notes] = line.split("|").map((p) => p.trim());
        return {
          id: `ex-${idx + 1}`,
          name: name || `动作 ${idx + 1}`,
          sets: sets ? (Number.isFinite(Number(sets)) ? Number(sets) : sets) : undefined,
          reps: reps ? (Number.isFinite(Number(reps)) ? Number(reps) : reps) : undefined,
          weight: weight || undefined,
          notes: notes || undefined,
        };
      });

    try {
      await apiFetch(`coach/members/${detail.member.id}/plan-days`, {
        method: "PUT",
        body: JSON.stringify({
          days: [
            {
              localDate: editDayDate,
              title: editDayTitle.trim() || "训练日",
              dayType: editDayType,
              coachTip: editDayTip.trim(),
              exercises,
            },
          ],
        }),
      });
      setShowPlanModal(false);
      await loadOverview(sessionToken, detail.member.id);
      showToast(`已保存 ${editDayDate} 计划并同步到会员 H5`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存计划失败", "error");
    } finally {
      setSavingPlan(false);
    }
  }

  function openMealCalc(meal: MealLog) {
    setCalcMealId(meal.id);
    setCalcItemsText(meal.items.map((i) => `${i.name} | ${i.portion || ""} | ${i.kcal}`).join("\n"));
    setCalcTotalKcal(meal.totalKcal ? String(meal.totalKcal) : "");
    setCalcProtein(meal.proteinG ? String(meal.proteinG) : "");
    setCalcCarbs(meal.carbsG ? String(meal.carbsG) : "");
    setCalcFat(meal.fatG ? String(meal.fatG) : "");
    setCalcFeedback(meal.coachFeedback || "");
  }

  async function handleSaveMealCalc(mealId: string) {
    const items: MealItem[] = calcItemsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, portion, kcalStr] = line.split("|").map((s) => s.trim());
        return { name: name || "食物", portion: portion || undefined, kcal: Number(kcalStr) || 0 };
      });
    try {
      await apiFetch(`coach/meals/${mealId}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "calculated",
          items,
          totalKcal: calcTotalKcal ? Number(calcTotalKcal) : undefined,
          proteinG: calcProtein ? Number(calcProtein) : 0,
          carbsG: calcCarbs ? Number(calcCarbs) : 0,
          fatG: calcFat ? Number(calcFat) : 0,
          coachFeedback: calcFeedback.trim(),
        }),
      });
      setCalcMealId(null);
      await loadOverview(sessionToken, detail?.member.id);
      showToast("已保存该餐热量与点评");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存热量失败", "error");
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`coach/members/${detail.member.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          goal: profileForm.goal,
          heightCm: profileForm.heightCm ? Number(profileForm.heightCm) : null,
          weightKg: profileForm.weightKg ? Number(profileForm.weightKg) : null,
          targetKcal: Number(profileForm.targetKcal) || 1700,
          targetProteinG: Number(profileForm.targetProteinG) || 110,
          targetCarbsG: Number(profileForm.targetCarbsG) || 170,
          targetFatG: Number(profileForm.targetFatG) || 55,
          injuryNotes: profileForm.injuryNotes,
          allergyNotes: profileForm.allergyNotes,
          coachNotes: profileForm.coachNotes,
        }),
      });
      await loadOverview(sessionToken, detail.member.id);
      showToast("会员档案已保存");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存档案失败", "error");
    }
  }

  async function handleSavePin(clear: boolean) {
    if (!detail || savingPin) return;
    if (!clear && !/^\d{4}$/.test(pinDraft.trim())) {
      showToast("请输入 4 位数字口令", "error");
      return;
    }
    setSavingPin(true);
    try {
      await apiFetch(`coach/members/${detail.member.id}`, {
        method: "PATCH",
        body: JSON.stringify(clear ? { clearPin: true } : { pin: pinDraft.trim() }),
      });
      setShowPinModal(false);
      setPinDraft("");
      await loadOverview(sessionToken, detail.member.id);
      showToast(clear ? "已关闭 4 位 PIN 口令保护" : "已开启 4 位 PIN 口令保护");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "PIN 设置失败", "error");
    } finally {
      setSavingPin(false);
    }
  }

  async function handleSaveReview(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !reviewSummary.trim()) return;
    try {
      await apiFetch(`coach/members/${detail.member.id}/reviews`, {
        method: "POST",
        body: JSON.stringify({
          title: reviewTitle.trim() || "教练阶段复盘",
          summary: reviewSummary.trim(),
          nextAdjustments: reviewNext.trim(),
          periodType: "weekly",
        }),
      });
      setReviewTitle("");
      setReviewSummary("");
      setReviewNext("");
      await loadOverview(sessionToken, detail.member.id);
      showToast("已发布复盘至会员主页");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发布复盘失败", "error");
    }
  }

  const importPreview = useMemo(() => {
    if (!importText.trim()) return null;
    try {
      const parsed = JSON.parse(extractJsonText(importText)) as Record<string, unknown>;
      const norm = normalizeImportBundle(parsed);
      const parts: string[] = [];
      if (norm.member) {
        parts.push(importCreateNew || !selectedId ? `新建会员「${norm.member.displayName || "未命名"}」` : `更新当前会员档案`);
      }
      if (norm.days.length) parts.push(`${norm.days.length} 天训练计划`);
      if (norm.meals.length) {
        const kcalSum = norm.meals.reduce((s, m) => s + (m.totalKcal ?? m.items.reduce((a, it) => a + it.kcal, 0)), 0);
        parts.push(`${norm.meals.length} 餐饮食记录（共 ${kcalSum} kcal）`);
      }
      if (norm.review) parts.push("1 篇阶段复盘");
      if (!parts.length) {
        return { ok: false as const, error: "已解析 JSON，但未找到可导入的会员档案、训练计划、饮食记录或复盘字段" };
      }
      return { ok: true as const, parsed, summary: parts.join(" · ") };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "JSON 格式有误" };
    }
  }, [importText, importCreateNew, selectedId]);

  async function handleImportPhotoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportPhoto(String(reader.result));
    reader.readAsDataURL(file);
  }

  async function handleRunImport(e: React.FormEvent) {
    e.preventDefault();
    if (!importPreview || !importPreview.ok) return;
    setImporting(true);
    try {
      const payload = {
        ...importPreview.parsed,
        memberId: importCreateNew ? undefined : (selectedId || undefined),
        createNewMember: importCreateNew,
        photoDataUrl: importPhoto ?? undefined,
      };
      const res = await apiFetch<{ member: MemberSummary; imported: { days: number; meals: number; review: boolean; memberUpdated: boolean } }>(
        "coach/import-bundle",
        { method: "POST", body: JSON.stringify(payload) },
      );
      setShowImport(false);
      setImportText("");
      setImportPhoto(null);
      setImportCreateNew(false);
      await loadOverview(sessionToken, res.member.id);
      setMobileView("detail");
      showToast(`导入成功（${res.member.displayName}）：计划 ${res.imported.days} 天 · 饮食 ${res.imported.meals} 餐`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导入失败", "error");
    } finally {
      setImporting(false);
    }
  }

  const mcpServerUrl = useMemo(() => {
    if (typeof window === "undefined") return "/mcp";
    return `${window.location.origin}/mcp`;
  }, []);

  const painMembers = useMemo(
    () => members.filter((m) => m.todaySummary.painLevel !== "none"),
    [members],
  );
  const todoCount = pendingMeals.length + painMembers.length;

  if (!authReady) {
    return (
      <main className="cw-shell">
        <div className="cw-login-card" style={{ textAlign: "center" }}>
          <div className="cw-brand-group" style={{ justifyContent: "center", marginBottom: 10 }}>
            <span className="brand-mark">轻</span>
            <span style={{ fontWeight: 700, fontSize: 16 }}>轻练 · 教练工作台</span>
          </div>
          <p style={{ color: "var(--ink-2)", fontSize: 13, margin: 0 }}>正在载入工作台...</p>
        </div>
      </main>
    );
  }

  if (!sessionToken) {
    return (
      <main className="cw-shell">
        {toast && <div className={`cw-toast ${toast.tone}`}>{toast.text}</div>}
        <form className="cw-login-card" onSubmit={handleLogin}>
          <div className="cw-brand-group" style={{ marginBottom: 18 }}>
            <span className="brand-mark">轻</span>
            <div>
              <h1 className="cw-title">轻练 · 教练工作台</h1>
              <p className="cw-subtitle">管理会员独立 H5、训练计划与饮食热量</p>
            </div>
          </div>
          <label className="cw-field" style={{ marginBottom: 16 }}>
            <span>教练口令（本地开发默认 `dev-coach`）</span>
            <input
              className="cw-input"
              type="password"
              placeholder="输入 COACH_TOKEN"
              value={loginInput}
              onChange={(e) => setLoginInput(e.target.value)}
            />
          </label>
          <button type="submit" className="cw-btn primary" style={{ width: "100%" }}>
            进入教练工作台
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className={`cw-shell ${mobileView === "detail" ? "mobile-detail" : "mobile-root"}`}>
      {toast && <div className={`cw-toast ${toast.tone}`}>{toast.text}</div>}

      {/* Desktop Topbar */}
      <header className="cw-topbar">
        <div className="cw-brand-group">
          <span className="brand-mark">轻</span>
          <div>
            <h1 className="cw-title">轻练 · 私教全景看板</h1>
            <p className="cw-subtitle">
              会员 {members.length} 位 · MCP Agent 自动同步 · 每周一页纸 PDF 周报
            </p>
          </div>
        </div>
        <div className="cw-actions">
          <button type="button" className="cw-btn" onClick={() => setShowMcpModal(true)}>MCP 接入</button>
          <button type="button" className="cw-btn diet" onClick={() => setShowImport(true)}>粘贴 Skill 导入</button>
          <button type="button" className="cw-btn primary" onClick={() => setShowCreate(true)}>+ 新建会员</button>
          <button type="button" className="cw-btn" onClick={handleSeedDemo} disabled={seeding}>
            {seeding ? "生成中..." : "生成演示会员"}
          </button>
          <button type="button" className="cw-btn" onClick={() => loadOverview(sessionToken, selectedId)} disabled={loading}>
            {loading ? "同步中..." : "刷新"}
          </button>
          <button
            type="button"
            className="cw-btn"
            onClick={() => {
              localStorage.removeItem("ql_v2_coach_session");
              setSessionToken("");
            }}
          >
            退出
          </button>
        </div>
      </header>

      {/* Mobile Root Header */}
      <header className="cw-mobile-header">
        <div className="cw-brand-group">
          <span className="brand-mark">轻</span>
          <div>
            <div style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.2 }}>教练工作台</div>
            <div style={{ fontSize: 11, color: "var(--ink-2)" }}>
              {members.length} 位会员{todoCount ? ` · ${todoCount} 条待办` : ""}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="cw-btn diet sm" onClick={() => setShowImport(true)}>Skill导入</button>
          <button type="button" className="cw-btn primary sm" onClick={() => setShowCreate(true)}>+ 新建</button>
        </div>
      </header>

      {/* Mobile Member Detail Sticky Sub-header */}
      <header className="cw-mobile-detail-bar">
        <button type="button" className="cw-btn sm ghost" onClick={() => setMobileView("root")}>
          ‹ 会员
        </button>
        {detail && (
          <button type="button" className="cw-switcher-pill" onClick={() => setShowMemberSwitcher(true)}>
            <span className="avatar" style={{ marginLeft: 0, width: 24, height: 24, fontSize: 12 }}>{detail.member.avatarText}</span>
            <span className="name">{detail.member.displayName}</span>
            <span style={{ fontSize: 11, color: "var(--ink-3)" }}>▾</span>
          </button>
        )}
        {detail && (
          <a className="cw-btn sm primary" href={`/coach/report/${detail.member.id}`}>
            周报 PDF
          </a>
        )}
      </header>

      <div className="cw-layout">
        {/* Left Sidebar (Desktop) / Root Views (Mobile) */}
        <aside className="cw-sidebar">
          {/* Mobile Quick Utility Bar on Members tab */}
          {mobileRootTab === "members" && (
            <div className="cw-mobile-quickbar">
              <button type="button" className="cw-btn sm" onClick={() => setShowMcpModal(true)}>MCP 接入</button>
              <button type="button" className="cw-btn sm" onClick={handleSeedDemo} disabled={seeding}>
                {seeding ? "生成中..." : "+ 演示会员"}
              </button>
              <button type="button" className="cw-btn sm" onClick={() => loadOverview(sessionToken, selectedId)} disabled={loading}>
                {loading ? "同步中..." : "刷新"}
              </button>
              <button
                type="button"
                className="cw-btn sm"
                onClick={() => {
                  localStorage.removeItem("ql_v2_coach_session");
                  setSessionToken("");
                }}
              >
                退出
              </button>
            </div>
          )}

          {/* Members List Panel — always shown on desktop; shown on mobile when rootTab === "members" */}
          <section
            className="cw-panel"
            style={mobileRootTab !== "members" ? undefined : undefined}
            data-mobile-hide={mobileRootTab !== "members" ? "true" : undefined}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>会员列表</strong>
              <span className="cw-badge">{members.length} 人</span>
            </div>
            <div className="cw-member-list">
              {members.length === 0 ? (
                <div style={{ padding: "18px 8px", textAlign: "center" }}>
                  <p style={{ fontSize: 13, color: "var(--ink-2)", margin: "0 0 12px" }}>
                    还没有会员。你可以新建一位，或一键生成演示会员体验。
                  </p>
                  <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                    <button type="button" className="cw-btn primary sm" onClick={() => setShowCreate(true)}>+ 新建会员</button>
                    <button type="button" className="cw-btn sm" onClick={handleSeedDemo} disabled={seeding}>
                      {seeding ? "生成中..." : "生成演示会员"}
                    </button>
                  </div>
                </div>
              ) : (
                members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`cw-member-item ${m.id === selectedId ? "active" : ""}`}
                    onClick={() => openMember(m.id)}
                  >
                    <div className="cw-member-row">
                      <span className="avatar" style={{ marginLeft: 0 }}>{m.avatarText}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong style={{ display: "block", fontSize: 14.5 }}>{m.displayName}</strong>
                        <span style={{ fontSize: 11.5, color: "var(--ink-2)", display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {m.goal}
                        </span>
                      </div>
                      <span className={`cw-badge ${m.updatedBy}`}>{actorLabels[m.updatedBy]}</span>
                      <span className="cw-member-chevron">›</span>
                    </div>
                    <div className="cw-member-stats">
                      <span className="cw-badge">训练 {m.todaySummary.doneExercises}/{m.todaySummary.totalExercises}</span>
                      <span className="cw-badge">热量 {m.todaySummary.intakeKcal}/{m.todaySummary.targetKcal}</span>
                      {m.todaySummary.pendingMealsCount > 0 && (
                        <span className="cw-badge warn">待算 {m.todaySummary.pendingMealsCount} 餐</span>
                      )}
                      {m.todaySummary.painLevel !== "none" && (
                        <span className="cw-badge danger">不适反馈</span>
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Mobile Todo Panel (also visible on desktop when there are pending items) */}
          {(todoCount > 0 || mobileRootTab === "todo") && (
            <section className="cw-panel" data-mobile-hide={mobileRootTab !== "todo" ? "true" : undefined}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <strong>今日待办（待算餐食 & 不适提醒）</strong>
                <span className={`cw-badge ${todoCount ? "warn" : ""}`}>{todoCount}</span>
              </div>
              {todoCount === 0 ? (
                <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>目前没有待算照片或身体不适反馈，一切平稳。</p>
              ) : (
                <>
                  {painMembers.map((m) => (
                    <div className="cw-card-item" key={`pain-${m.id}`} style={{ borderColor: "#F0BEB8", background: "#FFF8F7" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <div>
                          <strong>{m.displayName}</strong>
                          <span className="cw-badge danger" style={{ marginLeft: 8 }}>不适反馈 ({m.todaySummary.painLevel})</span>
                        </div>
                        <button type="button" className="cw-btn xs" onClick={() => openMember(m.id, "plan")}>去查看</button>
                      </div>
                    </div>
                  ))}
                  {pendingMeals.map((meal) => (
                    <div className="cw-card-item pending" key={`todo-meal-${meal.id}`}>
                      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        {meal.photoUrl && <img className="cw-meal-thumb" style={{ width: 64, height: 64 }} src={meal.photoUrl} alt="待算餐食" />}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <strong style={{ fontSize: 13.5 }}>{meal.memberName} · {mealTypeLabels[meal.mealType]}</strong>
                          <div style={{ fontSize: 11.5, color: "var(--ink-2)", marginTop: 2 }}>{meal.localDate} {meal.mealTime}</div>
                          {meal.note && <div style={{ fontSize: 11.5, color: "var(--ink-3)", marginTop: 2 }}>{meal.note}</div>}
                        </div>
                        <button
                          type="button"
                          className="cw-btn diet sm"
                          onClick={() => { openMember(meal.memberId, "meals"); openMealCalc(meal); }}
                        >
                          算热量
                        </button>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </section>
          )}

          {/* Global Activity Feed — collapsed by default on desktop to reduce visual clutter */}
          <section className="cw-panel" data-mobile-hide={mobileRootTab !== "activity" ? "true" : undefined}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong>动态</strong>
                <span className="cw-badge">{globalActivity.length}</span>
              </div>
              {mobileRootTab !== "activity" && (
                <button
                  type="button"
                  className="cw-btn xs ghost"
                  onClick={() => setShowActivity((v) => !v)}
                  aria-expanded={showActivity}
                >
                  {showActivity ? "收起 ▴" : "展开 ▾"}
                </button>
              )}
            </div>
            {(showActivity || mobileRootTab === "activity") && (
              <div style={{ marginTop: 10 }}>
                {globalActivity.length === 0 ? (
                  <p style={{ fontSize: 12.5, color: "var(--ink-3)", margin: 0 }}>暂无动态记录</p>
                ) : (
                  globalActivity.slice(0, 15).map((act) => (
                    <div className="cw-activity-item" key={act.id}>
                      <span className={`cw-badge ${act.actorType}`} style={{ marginRight: 6 }}>{actorLabels[act.actorType]}</span>
                      <span>{act.summary}</span>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 3 }}>
                        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{formatTimeShort(act.createdAt)}</span>
                        {act.memberId && members.some((m) => m.id === act.memberId) && (
                          <button type="button" className="cw-btn xs ghost" onClick={() => openMember(act.memberId!)}>查看会员</button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </aside>

        {/* Right Detail Panel (Desktop) / Focused Member View (Mobile) */}
        <section className="cw-main">
          {!detail ? (
            <div className="cw-panel" style={{ textAlign: "center", padding: 48, color: "var(--ink-2)" }}>
              请从左侧选择一位会员，或点击上方「+ 新建会员 / 生成演示会员」。
            </div>
          ) : (
            <>
              <div className="cw-panel">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="avatar" style={{ marginLeft: 0, width: 44, height: 44, fontSize: 18 }}>{detail.member.avatarText}</span>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 19 }}>{detail.member.displayName}</h2>
                      <p style={{ margin: "3px 0 0", fontSize: 12.5, color: "var(--ink-2)" }}>
                        {detail.member.goal} · 目标 {detail.member.targetKcal} kcal（蛋白 {detail.member.targetProteinG}g · 碳水 {detail.member.targetCarbsG}g · 脂肪 {detail.member.targetFatG}g）
                      </p>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <a className="cw-btn sm primary" href={`/coach/report/${detail.member.id}`}>
                      导出本周一页纸 PDF ↗
                    </a>
                    <a className="cw-btn sm" href={detail.member.profilePath} target="_blank" rel="noreferrer">
                      会员页 ↗
                    </a>
                    <button
                      type="button"
                      className="cw-btn sm danger"
                      onClick={() => setDeleteTarget({ id: detail.member.id, displayName: detail.member.displayName })}
                    >
                      删除会员
                    </button>
                  </div>
                </div>
              </div>

              <div className="cw-panel">
                <div className="cw-tabs">
                  <button type="button" className={`cw-tab ${detailTab === "plan" ? "active" : ""}`} onClick={() => setDetailTab("plan")}>
                    计划 ({detail.trainingDays.length})
                  </button>
                  <button type="button" className={`cw-tab ${detailTab === "meals" ? "active" : ""}`} onClick={() => setDetailTab("meals")}>
                    饮食 ({detail.meals.length}{detail.pendingMeals.length ? ` · 待算${detail.pendingMeals.length}` : ""})
                  </button>
                  <button type="button" className={`cw-tab ${detailTab === "profile" ? "active" : ""}`} onClick={() => setDetailTab("profile")}>
                    档案复盘 ({detail.reviews.length})
                  </button>
                  <button type="button" className={`cw-tab ${detailTab === "activity" ? "active" : ""}`} onClick={() => setDetailTab("activity")}>
                    动态 ({detail.activity.length})
                  </button>
                </div>

                {detailTab === "plan" && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                      <strong style={{ fontSize: 14 }}>已排期训练日</strong>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" className="cw-btn diet sm" onClick={() => setShowImport(true)}>粘贴 Gem 导计划</button>
                        <button type="button" className="cw-btn primary sm" onClick={() => openPlanEditor()}>+ 新增某天计划</button>
                      </div>
                    </div>

                    {detail.trainingDays.length === 0 ? (
                      <p style={{ fontSize: 13, color: "var(--ink-3)", textAlign: "center", padding: "24px 0" }}>
                        暂无排课，可以点右上角「粘贴 Gem 导计划」或「+ 新增某天计划」。
                      </p>
                    ) : (
                      detail.trainingDays.map((day) => (
                        <div className="cw-card-item" key={day.id}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                            <strong className="num">{day.localDate}</strong>
                            <span style={{ fontWeight: 600 }}>{day.title}</span>
                            <span className={`cw-badge ${day.updatedBy}`} style={{ marginLeft: "auto" }}>{actorLabels[day.updatedBy]}</span>
                            {day.sourceRef && <span className="cw-badge">{day.sourceRef}</span>}
                          </div>
                          <div style={{ fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.65 }}>
                            {day.exercises.map((ex, i) => (
                              <div key={ex.id}>
                                {i + 1}. {ex.name} {ex.sets ? `${ex.sets}×${ex.reps ?? ""}` : ""} {ex.weight || ""}
                              </div>
                            ))}
                          </div>
                          {day.coachTip && <div style={{ fontSize: 12, color: "var(--train)", marginTop: 6 }}>提示：{day.coachTip}</div>}
                          <div style={{ marginTop: 10 }}>
                            <button type="button" className="cw-btn sm" onClick={() => openPlanEditor(day)}>编辑这一天</button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {detailTab === "meals" && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                      <strong style={{ fontSize: 14 }}>饮食记录与拍照算热量</strong>
                      <button type="button" className="cw-btn diet sm" onClick={() => setShowImport(true)}>粘贴 Gem 录一餐</button>
                    </div>

                    {detail.pendingMeals.length > 0 && (
                      <div style={{ marginBottom: 14 }}>
                        <strong style={{ display: "block", fontSize: 13, marginBottom: 8, color: "var(--warn)" }}>待计算热量的会员照片</strong>
                        {detail.pendingMeals.map((meal) => (
                          <div className="cw-card-item pending" key={meal.id}>
                            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                              {meal.photoUrl && <img className="cw-meal-thumb" src={meal.photoUrl} alt="待算饭菜图" />}
                              <div style={{ flex: 1, minWidth: 200 }}>
                                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                                  <strong>{meal.localDate} · {mealTypeLabels[meal.mealType]} {meal.mealTime}</strong>
                                  <span className="cw-badge warn">待核算</span>
                                </div>
                                {meal.note && <p style={{ fontSize: 12.5, margin: "0 0 8px", color: "var(--ink-2)" }}>会员备注：{meal.note}</p>}
                                {calcMealId === meal.id ? (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                    <textarea className="cw-textarea" rows={3} placeholder="每行：食物名 | 份量 | kcal" value={calcItemsText} onChange={(e) => setCalcItemsText(e.target.value)} />
                                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 6 }}>
                                      <input className="cw-input" placeholder="总 kcal" value={calcTotalKcal} onChange={(e) => setCalcTotalKcal(e.target.value)} />
                                      <input className="cw-input" placeholder="蛋白 g" value={calcProtein} onChange={(e) => setCalcProtein(e.target.value)} />
                                      <input className="cw-input" placeholder="碳水 g" value={calcCarbs} onChange={(e) => setCalcCarbs(e.target.value)} />
                                      <input className="cw-input" placeholder="脂肪 g" value={calcFat} onChange={(e) => setCalcFat(e.target.value)} />
                                    </div>
                                    <input className="cw-input" placeholder="点评（可选）" value={calcFeedback} onChange={(e) => setCalcFeedback(e.target.value)} />
                                    <div style={{ display: "flex", gap: 8 }}>
                                      <button type="button" className="cw-btn diet sm" onClick={() => handleSaveMealCalc(meal.id)}>保存热量</button>
                                      <button type="button" className="cw-btn sm" onClick={() => setCalcMealId(null)}>取消</button>
                                    </div>
                                  </div>
                                ) : (
                                  <button type="button" className="cw-btn diet sm" onClick={() => openMealCalc(meal)}>填写热量明细</button>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {detail.meals.length === 0 ? (
                      <p style={{ fontSize: 13, color: "var(--ink-3)", textAlign: "center", padding: "20px 0" }}>
                        近 14 天暂无饮食记录。
                      </p>
                    ) : (
                      detail.meals.map((meal) => (
                        <div className="cw-card-item" key={meal.id}>
                          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                            {meal.photoUrl && <img className="cw-meal-thumb" src={meal.photoUrl} alt="餐食实拍" />}
                            <div style={{ flex: 1, minWidth: 200 }}>
                              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
                                <strong>{meal.localDate} · {mealTypeLabels[meal.mealType]} {meal.mealTime}</strong>
                                <span className={`cw-badge ${meal.status === "pending" ? "warn" : (meal.calculatedBy ?? "agent")}`}>
                                  {meal.status === "pending" ? "待算热量" : `${actorLabels[meal.calculatedBy ?? "agent"]} · ${meal.totalKcal} kcal`}
                                </span>
                                <span className="cw-badge">蛋白 {meal.proteinG}g · 碳水 {meal.carbsG}g · 脂肪 {meal.fatG}g</span>
                                <button type="button" className="cw-btn xs" style={{ marginLeft: "auto" }} onClick={() => openMealCalc(meal)}>修改</button>
                              </div>
                              {meal.items.length > 0 && (
                                <div style={{ fontSize: 12.5, color: "var(--ink-2)", marginBottom: 5 }}>
                                  {meal.items.map((it) => `${it.name}${it.portion ? `(${it.portion})` : ""} ${it.kcal}kcal`).join(" · ")}
                                </div>
                              )}
                              {meal.coachFeedback && <div style={{ fontSize: 12, color: "var(--diet)" }}>点评：{meal.coachFeedback}</div>}
                              {calcMealId === meal.id && meal.status === "calculated" && (
                                <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                                  <textarea className="cw-textarea" rows={3} value={calcItemsText} onChange={(e) => setCalcItemsText(e.target.value)} />
                                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 6 }}>
                                    <input className="cw-input" placeholder="总 kcal" value={calcTotalKcal} onChange={(e) => setCalcTotalKcal(e.target.value)} />
                                    <input className="cw-input" placeholder="蛋白 g" value={calcProtein} onChange={(e) => setCalcProtein(e.target.value)} />
                                    <input className="cw-input" placeholder="碳水 g" value={calcCarbs} onChange={(e) => setCalcCarbs(e.target.value)} />
                                    <input className="cw-input" placeholder="脂肪 g" value={calcFat} onChange={(e) => setCalcFat(e.target.value)} />
                                  </div>
                                  <input className="cw-input" placeholder="教练点评" value={calcFeedback} onChange={(e) => setCalcFeedback(e.target.value)} />
                                  <div style={{ display: "flex", gap: 8 }}>
                                    <button type="button" className="cw-btn diet sm" onClick={() => handleSaveMealCalc(meal.id)}>保存修改</button>
                                    <button type="button" className="cw-btn sm" onClick={() => setCalcMealId(null)}>取消</button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {detailTab === "profile" && (
                  <div className="cw-grid-2">
                    <form onSubmit={handleSaveProfile}>
                      <strong style={{ display: "block", marginBottom: 10 }}>会员基础档案与营养目标</strong>
                      <label className="cw-field" style={{ marginBottom: 8 }}>
                        <span>核心目标</span>
                        <input className="cw-input" value={profileForm.goal} onChange={(e) => setProfileForm({ ...profileForm, goal: e.target.value })} />
                      </label>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8, marginBottom: 8 }}>
                        <label className="cw-field"><span>身高 (cm)</span><input className="cw-input" value={profileForm.heightCm} onChange={(e) => setProfileForm({ ...profileForm, heightCm: e.target.value })} /></label>
                        <label className="cw-field"><span>体重 (kg)</span><input className="cw-input" value={profileForm.weightKg} onChange={(e) => setProfileForm({ ...profileForm, weightKg: e.target.value })} /></label>
                        <label className="cw-field"><span>热量目标 (kcal)</span><input className="cw-input" value={profileForm.targetKcal} onChange={(e) => setProfileForm({ ...profileForm, targetKcal: e.target.value })} /></label>
                        <label className="cw-field"><span>蛋白质 (g)</span><input className="cw-input" value={profileForm.targetProteinG} onChange={(e) => setProfileForm({ ...profileForm, targetProteinG: e.target.value })} /></label>
                        <label className="cw-field"><span>碳水 (g)</span><input className="cw-input" value={profileForm.targetCarbsG} onChange={(e) => setProfileForm({ ...profileForm, targetCarbsG: e.target.value })} /></label>
                        <label className="cw-field"><span>脂肪 (g)</span><input className="cw-input" value={profileForm.targetFatG} onChange={(e) => setProfileForm({ ...profileForm, targetFatG: e.target.value })} /></label>
                      </div>
                      <label className="cw-field" style={{ marginBottom: 8 }}><span>伤痛/禁忌</span><input className="cw-input" value={profileForm.injuryNotes} onChange={(e) => setProfileForm({ ...profileForm, injuryNotes: e.target.value })} /></label>
                      <label className="cw-field" style={{ marginBottom: 8 }}><span>饮食过敏</span><input className="cw-input" value={profileForm.allergyNotes} onChange={(e) => setProfileForm({ ...profileForm, allergyNotes: e.target.value })} /></label>
                      <label className="cw-field" style={{ marginBottom: 12 }}><span>教练备忘（会员可见）</span><textarea className="cw-textarea" rows={3} value={profileForm.coachNotes} onChange={(e) => setProfileForm({ ...profileForm, coachNotes: e.target.value })} /></label>
                      <button type="submit" className="cw-btn primary">保存档案</button>

                      <div className="cw-danger-zone">
                        <div>
                          <strong style={{ fontSize: 13, color: "#B4382A", display: "block" }}>删除该会员</strong>
                          <span style={{ fontSize: 11.5, color: "var(--ink-2)" }}>将永久清理其计划、饮食与复盘，专属链接同步失效</span>
                        </div>
                        <button
                          type="button"
                          className="cw-btn sm danger"
                          onClick={() => setDeleteTarget({ id: detail.member.id, displayName: detail.member.displayName })}
                        >
                          删除会员
                        </button>
                      </div>
                    </form>

                    <div>
                      <form onSubmit={handleSaveReview} style={{ marginBottom: 16 }}>
                        <strong style={{ display: "block", marginBottom: 10 }}>写阶段复盘</strong>
                        <label className="cw-field" style={{ marginBottom: 8 }}>
                          <span>标题</span>
                          <input className="cw-input" value={reviewTitle} onChange={(e) => setReviewTitle(e.target.value)} placeholder="例如：第 2 周训练与饮食复盘" />
                        </label>
                        <label className="cw-field" style={{ marginBottom: 8 }}>
                          <span>复盘总结</span>
                          <textarea className="cw-textarea" rows={3} value={reviewSummary} onChange={(e) => setReviewSummary(e.target.value)} required />
                        </label>
                        <label className="cw-field" style={{ marginBottom: 10 }}>
                          <span>下阶段调整建议</span>
                          <input className="cw-input" value={reviewNext} onChange={(e) => setReviewNext(e.target.value)} />
                        </label>
                        <button type="submit" className="cw-btn diet">发布复盘</button>
                      </form>

                      <strong style={{ display: "block", marginBottom: 8 }}>历史复盘</strong>
                      {detail.reviews.map((rev) => (
                        <div className="cw-card-item" key={rev.id}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                            <strong>{rev.title}</strong>
                            <span className={`cw-badge ${rev.authorType}`} style={{ marginLeft: "auto" }}>{actorLabels[rev.authorType]}</span>
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--ink-3)", marginBottom: 6 }}>{rev.startDate} ~ {rev.endDate}</div>
                          <p style={{ fontSize: 12.5, margin: 0, lineHeight: 1.6 }}>{rev.summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {detailTab === "activity" && (
                  <div>
                    {detail.activity.length === 0 ? (
                      <p style={{ fontSize: 13, color: "var(--ink-3)" }}>暂无动态记录</p>
                    ) : (
                      detail.activity.map((act) => (
                        <div className="cw-activity-item" key={act.id}>
                          <span className={`cw-badge ${act.actorType}`} style={{ marginRight: 8 }}>{actorLabels[act.actorType]}</span>
                          <strong>{act.summary}</strong>
                          <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>{formatTimeShort(act.createdAt)}</div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Mobile Bottom Capsule Nav (Root View) */}
      <div className="cw-mobile-nav-wrap">
        <nav className="cw-mobile-nav" aria-label="教练端移动导航">
          <button
            type="button"
            className={`cw-mobile-nav-btn ${mobileRootTab === "members" ? "active" : ""}`}
            onClick={() => setMobileRootTab("members")}
          >
            <span>会员</span>
            <span style={{ opacity: .75 }}>({members.length})</span>
          </button>
          <button
            type="button"
            className={`cw-mobile-nav-btn ${mobileRootTab === "todo" ? "active" : ""}`}
            onClick={() => setMobileRootTab("todo")}
          >
            <span>待办</span>
            {todoCount > 0 && <span className="cw-nav-dot">{todoCount}</span>}
          </button>
          <button
            type="button"
            className={`cw-mobile-nav-btn ${mobileRootTab === "activity" ? "active" : ""}`}
            onClick={() => setMobileRootTab("activity")}
          >
            <span>动态</span>
          </button>
        </nav>
      </div>

      {/* Mobile Quick Member Switcher Bottom Sheet */}
      {showMemberSwitcher && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setShowMemberSwitcher(false); }} role="presentation">
          <div className="cw-modal" role="dialog" aria-label="切换会员">
            <div className="cw-modal-head">
              <h3>快速切换会员 ({members.length})</h3>
              <button type="button" className="cw-btn sm" onClick={() => setShowMemberSwitcher(false)}>关闭</button>
            </div>
            <div className="cw-member-list" style={{ marginTop: 0 }}>
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`cw-member-item ${m.id === selectedId ? "active" : ""}`}
                  onClick={() => openMember(m.id)}
                >
                  <div className="cw-member-row">
                    <span className="avatar" style={{ marginLeft: 0 }}>{m.avatarText}</span>
                    <div style={{ flex: 1 }}>
                      <strong style={{ display: "block", fontSize: 14 }}>{m.displayName}</strong>
                      <span style={{ fontSize: 11.5, color: "var(--ink-2)" }}>{m.goal}</span>
                    </div>
                    {m.id === selectedId && <span className="cw-badge member">当前</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Create Member Modal */}
      {showCreate && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setShowCreate(false); }} role="presentation">
          <form className="cw-modal" onSubmit={handleCreateMember}>
            <div className="cw-modal-head">
              <h3>新建会员独立 Profile</h3>
              <button type="button" className="cw-btn sm" onClick={() => setShowCreate(false)}>取消</button>
            </div>
            <div className="cw-grid-2">
              <label className="cw-field">
                <span>会员昵称 *</span>
                <input className="cw-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例如：林夕" required />
              </label>
              <label className="cw-field">
                <span>训练目标</span>
                <input className="cw-input" value={newGoal} onChange={(e) => setNewGoal(e.target.value)} placeholder="减脂 / 增肌 / 体态改善" />
              </label>
              <label className="cw-field">
                <span>每日目标热量 (kcal)</span>
                <input className="cw-input" type="number" value={newKcal} onChange={(e) => setNewKcal(e.target.value)} />
              </label>
              <label className="cw-field">
                <span>可选 4 位访问口令</span>
                <input className="cw-input" maxLength={4} value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))} placeholder="留空则免密直达" />
              </label>
            </div>
            <div style={{ marginTop: 16, display: "flex", gap: 8 }}>
              <button type="submit" className="cw-btn primary" style={{ flex: 1 }} disabled={creating}>
                {creating ? "创建中..." : "创建并生成专属链接"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Gem JSON Import Modal */}
      {showImport && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setShowImport(false); }} role="presentation">
          <form className="cw-modal" onSubmit={handleRunImport}>
            <div className="cw-modal-head">
              <h3>一键粘贴导入（Gemini Skill / Agent）</h3>
              <button type="button" className="cw-btn sm" onClick={() => setShowImport(false)}>关闭</button>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "var(--ink-2)" }}>
                目标：{importCreateNew || !detail ? "新建会员" : `当前会员「${detail.member.displayName}」`}
              </span>
              <button
                type="button"
                className="cw-btn xs"
                onClick={() => { navigator.clipboard?.writeText(GEM_SYSTEM_PROMPT); showToast("已复制 Gemini Skill 提示词"); }}
              >
                复制 Skill 提示词
              </button>
            </div>
            <label className="cw-field" style={{ marginBottom: 10 }}>
              <span>粘贴 Gem 回复的 JSON 代码块</span>
              <textarea
                className="cw-textarea"
                rows={6}
                placeholder="直接粘贴整段 ```json ... ``` 内容..."
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer" }}>
                <input type="checkbox" checked={importCreateNew} onChange={(e) => setImportCreateNew(e.target.checked)} />
                <span>按 JSON 中的 member 新建一位会员</span>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
                <span>可选附图：</span>
                <input type="file" accept="image/*" onChange={handleImportPhotoFile} style={{ fontSize: 12 }} />
              </label>
              {importPhoto && <span className="cw-badge member" style={{ alignSelf: "flex-start" }}>已选附图</span>}
            </div>
            {importPreview && (
              <p style={{ margin: "0 0 12px", fontSize: 12.5, color: importPreview.ok ? "var(--diet)" : "var(--train)", fontWeight: 600 }}>
                {importPreview.ok ? `识别成功：${importPreview.summary}` : `格式提示：${importPreview.error}`}
              </p>
            )}
            <button type="submit" className="cw-btn diet" style={{ width: "100%" }} disabled={!importPreview?.ok || importing}>
              {importing ? "导入中..." : "确认导入并同步会员 H5"}
            </button>
          </form>
        </div>
      )}

      {/* Edit Training Day Modal */}
      {showPlanModal && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setShowPlanModal(false); }} role="presentation">
          <form className="cw-modal" onSubmit={handleSaveTrainingDay}>
            <div className="cw-modal-head">
              <h3>编辑训练计划（{detail?.member.displayName}）</h3>
              <button type="button" className="cw-btn sm" onClick={() => setShowPlanModal(false)}>取消</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
              <label className="cw-field">
                <span>日期</span>
                <input className="cw-input" type="date" value={editDayDate} onChange={(e) => setEditDayDate(e.target.value)} required />
              </label>
              <label className="cw-field">
                <span>类型</span>
                <select className="cw-select" value={editDayType} onChange={(e) => setEditDayType(e.target.value as "training" | "recovery" | "rest")}>
                  <option value="training">训练日</option>
                  <option value="recovery">恢复日</option>
                  <option value="rest">休息日</option>
                </select>
              </label>
            </div>
            <label className="cw-field" style={{ marginBottom: 10 }}>
              <span>当日主题</span>
              <input className="cw-input" value={editDayTitle} onChange={(e) => setEditDayTitle(e.target.value)} />
            </label>
            <label className="cw-field" style={{ marginBottom: 10 }}>
              <span>动作列表（每行：动作名 | 组数 | 次数/时长 | 重量 | 备注）</span>
              <textarea className="cw-textarea" rows={6} value={editDayExercisesText} onChange={(e) => setEditDayExercisesText(e.target.value)} />
            </label>
            <label className="cw-field" style={{ marginBottom: 14 }}>
              <span>教练当日提醒</span>
              <input className="cw-input" value={editDayTip} onChange={(e) => setEditDayTip(e.target.value)} placeholder="给会员看的一句话提示" />
            </label>
            <button type="submit" className="cw-btn primary" style={{ width: "100%" }} disabled={savingPlan}>
              {savingPlan ? "保存中..." : "保存并同步会员 H5"}
            </button>
          </form>
        </div>
      )}

      {/* PIN Settings Modal */}
      {showPinModal && detail && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setShowPinModal(false); }} role="presentation">
          <div className="cw-modal" role="dialog" aria-label="设置访问口令">
            <div className="cw-modal-head">
              <h3>{detail.member.displayName} · 访问口令设置</h3>
              <button type="button" className="cw-btn sm" onClick={() => setShowPinModal(false)}>取消</button>
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-2)", margin: "0 0 12px" }}>
              当前状态：{detail.member.pinEnabled ? "已开启 4 位数字口令保护" : "免密直达（点开链接即可访问）"}
            </p>
            <label className="cw-field" style={{ marginBottom: 14 }}>
              <span>设置新的 4 位数字口令</span>
              <input
                className="cw-input"
                inputMode="numeric"
                maxLength={4}
                placeholder="例如：2026"
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, "").slice(0, 4))}
              />
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="cw-btn primary" style={{ flex: 1 }} disabled={savingPin} onClick={() => handleSavePin(false)}>
                保存 4 位口令
              </button>
              {detail.member.pinEnabled && (
                <button type="button" className="cw-btn danger" disabled={savingPin} onClick={() => handleSavePin(true)}>
                  关闭口令
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MCP Server Info Modal */}
      {showMcpModal && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setShowMcpModal(false); }} role="presentation">
          <div className="cw-modal" role="dialog" aria-label="MCP Agent 接入配置">
            <div className="cw-modal-head">
              <h3>轻练 Remote MCP 接入地址</h3>
              <button type="button" className="cw-btn sm" onClick={() => setShowMcpModal(false)}>关闭</button>
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: "0 0 12px" }}>
              任何支持 Streamable HTTP 的 MCP Agent（Gemini / Claude / Antigravity / Cursor / OpenClaw）都可以直接接入以下地址，自动读写会员档案、训练计划、饮食热量与周报：
            </p>
            <div className="cw-link-bar" style={{ marginTop: 0, marginBottom: 14 }}>
              <code className="cw-link-code">{mcpServerUrl}</code>
              <button
                type="button"
                className="cw-btn sm primary"
                onClick={() => { navigator.clipboard?.writeText(mcpServerUrl); showToast("已复制 MCP 接入地址"); }}
              >
                复制地址
              </button>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.7 }}>
              <div><strong>方式一（OAuth 网页授权，适用于支持远端 MCP 的网页/手机客户端）：</strong>直接粘贴上面的地址，跳出授权页时输入你的教练口令即可。</div>
              <div style={{ marginTop: 6 }}><strong>方式二（Bearer Header，适用于 Antigravity / CLI / Cursor）：</strong>请求头带 <code>Authorization: Bearer 你的口令</code>。</div>
              <div style={{ marginTop: 8 }}><strong>已开放 8 个 MCP 工具：</strong><code>list_members</code> · <code>get_member_context</code> · <code>upsert_member</code> · <code>upsert_training_plan</code> · <code>log_meal</code> · <code>write_weekly_review</code> · <code>get_weekly_report_url</code> · <code>delete_member</code></div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Member Confirmation Modal */}
      {deleteTarget && (
        <div className="cw-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setDeleteTarget(null); }} role="presentation">
          <div className="cw-modal" role="dialog" aria-label="确认删除会员">
            <div className="cw-modal-head">
              <h3 style={{ color: "#B4382A" }}>确认删除会员「{deleteTarget.displayName}」？</h3>
              <button type="button" className="cw-btn sm" onClick={() => setDeleteTarget(null)}>取消</button>
            </div>
            <p style={{ fontSize: 13.5, color: "var(--ink-2)", lineHeight: 1.6, margin: "0 0 16px" }}>
              删除后将永久清空该会员的所有训练计划、餐食照片、打卡记录与复盘，其专属 H5 链接也将立即失效且无法恢复。
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="cw-btn" style={{ flex: 1 }} onClick={() => setDeleteTarget(null)}>暂不删除</button>
              <button type="button" className="cw-btn danger-solid" style={{ flex: 1 }} disabled={deleting} onClick={handleConfirmDelete}>
                {deleting ? "删除中..." : "确认永久删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
