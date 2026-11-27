"use client";

/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { composeExerciseSvg, foodCharacters, type CharacterKind } from "../../../packages/illustrations/src/index";
import { CheckMark, HandIcon } from "../../components/illustrations";
import "./member.css";

type MemberInfo = {
  id: string;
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
  pinEnabled: boolean;
};

type EnrichedExercise = {
  id: string;
  name: string;
  catalogId?: string | null;
  pattern: CharacterKind | null;
  section?: string;
  sets?: number | string;
  reps?: number | string;
  weight?: string;
  rpe?: string;
  restSeconds?: number;
  target: string;
  equipment: string;
  cues?: string[];
  steps: string[];
  notes?: string;
};

type TrainingDay = {
  id: string;
  localDate: string;
  title: string;
  dayType: "training" | "recovery" | "rest";
  exercises: EnrichedExercise[];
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
  foodCatalogId?: string | null;
};

type MealLog = {
  id: string;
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

type Checkin = { itemKey: string; itemType: string; completed: boolean };
type Feedback = { painLevel: "none" | "mild" | "moderate" | "severe"; energyLevel: "low" | "normal" | "high"; hungerLevel: "low" | "normal" | "high"; note: string };
type Review = { id: string; periodType: string; startDate: string; endDate: string; title: string; summary: string; highlights: string[]; nextAdjustments: string; authorType: "agent" | "coach"; createdAt: string };

type DayPayload = {
  date: string;
  member: MemberInfo;
  trainingDay: TrainingDay | null;
  meals: MealLog[];
  intake: {
    totalKcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    targetKcal: number;
    targetProteinG: number;
    targetCarbsG: number;
    targetFatG: number;
    pendingCount: number;
  };
  checkins: Checkin[];
  feedback: Feedback | null;
  latestReview: Review | null;
};

type CalendarDay = {
  date: string;
  title: string | null;
  dayType: string | null;
  totalExercises: number;
  doneExercises: number;
  intakeKcal: number;
  targetKcal: number;
  pendingMeals: number;
};

const mealTypeLabels: Record<MealLog["mealType"], string> = {
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  snack: "加餐",
};

const weekdayLabels = ["日", "一", "二", "三", "四", "五", "六"];

function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(dateStr: string, offset: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().slice(0, 10);
}

function getWeekDates(centerDate: string): string[] {
  const dt = new Date(`${centerDate}T00:00:00Z`);
  const day = dt.getUTCDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = addDays(centerDate, mondayOffset);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

function formatMonthDay(dateStr: string): string {
  const [, m, d] = dateStr.split("-").map(Number);
  return `${m}月${d}日`;
}

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(String(reader.result));
      img.onload = () => {
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(String(reader.result));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function MemberProfileClient({ token }: { token: string }) {
  const today = useMemo(() => shanghaiToday(), []);
  const [tab, setTab] = useState<"today" | "plan" | "profile">("today");
  const [selectedDate, setSelectedDate] = useState(today);
  const [calendarMonth, setCalendarMonth] = useState(today.slice(0, 7));

  const [meta, setMeta] = useState<{ displayName: string; avatarText: string; pinRequired: boolean; unlocked: boolean } | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [pinToken, setPinToken] = useState<string>(() => (typeof window === "undefined" ? "" : localStorage.getItem(`ql_pin_${token}`) || ""));

  const [dayData, setDayData] = useState<DayPayload | null>(null);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [openExerciseId, setOpenExerciseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [toast, setToast] = useState("");

  // Upload meal photo state
  const [showUpload, setShowUpload] = useState(false);
  const [uploadMealType, setUploadMealType] = useState<MealLog["mealType"]>("lunch");
  const [uploadNote, setUploadNote] = useState("");
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Feedback state
  const [painLevel, setPainLevel] = useState<Feedback["painLevel"]>("none");
  const [feedbackNote, setFeedbackNote] = useState("");
  const [savingFeedback, setSavingFeedback] = useState(false);

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((cur) => (cur === text ? "" : cur)), 2400);
  }, []);

  const memberFetch = useCallback(
    async <T,>(subPath: string, init: RequestInit = {}, overridePinToken?: string): Promise<T> => {
      const activePin = overridePinToken ?? pinToken;
      const res = await fetch(`/api/v2/m/${encodeURIComponent(token)}/${subPath}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(activePin ? { "x-member-pin-token": activePin } : {}),
          ...(init.headers ?? {}),
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "请求失败");
      return data as T;
    },
    [token, pinToken],
  );

  const loadDay = useCallback(
    async (dateStr: string, overridePinToken?: string) => {
      const data = await memberFetch<DayPayload>(`day?date=${encodeURIComponent(dateStr)}`, {}, overridePinToken);
      setDayData(data);
      setPainLevel(data.feedback?.painLevel ?? "none");
      setFeedbackNote(data.feedback?.note ?? "");
    },
    [memberFetch],
  );

  const loadCalendarAndReviews = useCallback(
    async (monthStr: string, overridePinToken?: string) => {
      const [cal, rev] = await Promise.all([
        memberFetch<{ month: string; days: CalendarDay[] }>(`calendar?month=${encodeURIComponent(monthStr)}`, {}, overridePinToken),
        memberFetch<{ reviews: Review[] }>("reviews", {}, overridePinToken),
      ]);
      setCalendarDays(cal.days);
      setReviews(rev.reviews);
    },
    [memberFetch],
  );

  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      setErrorMsg("");
      try {
        const metaData = await memberFetch<{ displayName: string; avatarText: string; pinRequired: boolean; unlocked: boolean }>("meta");
        if (!active) return;
        setMeta(metaData);
        if (!metaData.pinRequired || metaData.unlocked) {
          await Promise.all([loadDay(selectedDate), loadCalendarAndReviews(calendarMonth)]);
        }
      } catch (e) {
        if (active) setErrorMsg(e instanceof Error ? e.message : "页面加载失败");
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => { active = false; };
  }, [memberFetch, loadDay, loadCalendarAndReviews, selectedDate, calendarMonth]);

  async function handleVerifyPin(e: React.FormEvent) {
    e.preventDefault();
    setPinError("");
    try {
      const res = await memberFetch<{ unlocked: boolean; pinToken?: string }>("verify-pin", {
        method: "POST",
        body: JSON.stringify({ pin: pinInput.trim() }),
      });
      const nextToken = res.pinToken || "";
      if (nextToken) {
        localStorage.setItem(`ql_pin_${token}`, nextToken);
        setPinToken(nextToken);
      }
      setMeta((prev) => (prev ? { ...prev, unlocked: true } : prev));
      await Promise.all([loadDay(selectedDate, nextToken), loadCalendarAndReviews(calendarMonth, nextToken)]);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "口令验证失败");
    }
  }

  async function toggleExerciseCheckin(exId: string) {
    if (!dayData) return;
    const isDone = dayData.checkins.some((c) => c.itemKey === exId && c.completed);
    const nextCompleted = !isDone;
    setDayData((prev) => {
      if (!prev) return prev;
      const others = prev.checkins.filter((c) => c.itemKey !== exId);
      return { ...prev, checkins: [...others, { itemKey: exId, itemType: "exercise", completed: nextCompleted }] };
    });
    try {
      await memberFetch("checkins", {
        method: "PUT",
        body: JSON.stringify({ localDate: selectedDate, itemKey: exId, itemType: "exercise", completed: nextCompleted }),
      });
      showToast(nextCompleted ? "已完成打卡" : "已取消打卡");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "保存失败");
      await loadDay(selectedDate);
    }
  }

  async function saveFeedback(nextPain: Feedback["painLevel"], noteText: string) {
    setPainLevel(nextPain);
    setSavingFeedback(true);
    try {
      await memberFetch("feedback", {
        method: "PUT",
        body: JSON.stringify({ localDate: selectedDate, painLevel: nextPain, energyLevel: "normal", hungerLevel: "normal", note: noteText }),
      });
      showToast(nextPain === "none" ? "状态已记录" : "已记录不适反馈，教练和 Agent 会看到");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "保存反馈失败");
    } finally {
      setSavingFeedback(false);
    }
  }

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setUploadPreview(dataUrl);
      setShowUpload(true);
    } catch {
      showToast("图片处理失败，请重试");
    }
  }

  async function submitMealPhoto() {
    if (!uploadPreview && !uploadNote.trim()) {
      showToast("请先选择饭菜照片或填写备注");
      return;
    }
    setUploading(true);
    try {
      await memberFetch("meals", {
        method: "POST",
        body: JSON.stringify({
          localDate: selectedDate,
          mealType: uploadMealType,
          photoDataUrl: uploadPreview ?? undefined,
          note: uploadNote.trim(),
        }),
      });
      setUploadPreview(null);
      setUploadNote("");
      setShowUpload(false);
      await Promise.all([loadDay(selectedDate), loadCalendarAndReviews(calendarMonth)]);
      showToast("已上传！等待教练 / Agent 计算热量");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "上传失败");
    } finally {
      setUploading(false);
    }
  }

  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);
  const calendarByDate = useMemo(() => new Map(calendarDays.map((d) => [d.date, d])), [calendarDays]);

  if (loading && !meta && !dayData) {
    return (
      <main className="mh5-shell">
        <div className="mh5-container">
          <div className="mh5-pin-card">
            <div className="brand" style={{ justifyContent: "center", marginBottom: 12 }}>
              <span className="brand-mark">轻</span>
              <span>轻练</span>
            </div>
            <p style={{ color: "var(--ink-2)", fontSize: 13 }}>正在打开专属训练主页...</p>
          </div>
        </div>
      </main>
    );
  }

  if (errorMsg) {
    return (
      <main className="mh5-shell">
        <div className="mh5-container">
          <div className="mh5-pin-card">
            <h2 style={{ margin: "0 0 8px" }}>无法打开主页</h2>
            <p style={{ color: "var(--ink-2)", fontSize: 13, margin: 0 }}>{errorMsg}</p>
          </div>
        </div>
      </main>
    );
  }

  if (meta && meta.pinRequired && !meta.unlocked) {
    return (
      <main className="mh5-shell">
        <div className="mh5-container">
          <form className="mh5-pin-card" onSubmit={handleVerifyPin}>
            <div className="avatar" style={{ margin: "0 auto 12px", width: 48, height: 48, fontSize: 20 }}>{meta.avatarText}</div>
            <h2 style={{ margin: "0 0 6px" }}>{meta.displayName} 的专属档案</h2>
            <p style={{ color: "var(--ink-2)", fontSize: 13, margin: "0 0 18px" }}>请输入教练设置的 4 位访问口令</p>
            <input
              className="mh5-input"
              type="password"
              inputMode="numeric"
              maxLength={4}
              placeholder="输入 4 位数字口令"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
              style={{ textAlign: "center", fontSize: 20, letterSpacing: "0.4em", marginBottom: 12 }}
            />
            {pinError && <p style={{ color: "var(--train)", fontSize: 12, margin: "0 0 10px" }}>{pinError}</p>}
            <button type="submit" className="mh5-btn-primary" style={{ width: "100%" }}>解锁进入</button>
          </form>
        </div>
      </main>
    );
  }

  const member = dayData?.member;
  const plan = dayData?.trainingDay ?? null;
  const exercises = plan?.exercises ?? [];
  const doneCount = exercises.filter((ex) => dayData?.checkins.some((c) => c.itemKey === ex.id && c.completed)).length;
  const progressPct = exercises.length ? Math.round((doneCount / exercises.length) * 100) : 0;
  const ringOffset = 188.5 * (1 - progressPct / 100);
  const intake = dayData?.intake;
  const kcalPct = intake && intake.targetKcal > 0 ? Math.min(100, Math.round((intake.totalKcal / intake.targetKcal) * 100)) : 0;
  const kcalOver = Boolean(intake && intake.totalKcal > intake.targetKcal * 1.08);

  return (
    <main className="mh5-shell">
      {toast && <div className="mh5-toast">{toast}</div>}
      <div className="mh5-container">
        <header className="mh5-topbar">
          <div className="brand">
            <span className="brand-mark">轻</span>
            <span>轻练</span>
          </div>
          <div className="mh5-topbar-right">
            {selectedDate !== today && (
              <button type="button" className="mh5-date-pill" onClick={() => setSelectedDate(today)}>回到今天</button>
            )}
            <span className="avatar" title={member?.displayName}>{member?.avatarText ?? "M"}</span>
          </div>
        </header>

        {tab === "today" && member && (
          <div className="rise">
            <section className="greet">
              <div>
                <div className="eyebrow">{selectedDate === today ? "TODAY · 今日节奏" : `${formatMonthDay(selectedDate)} · 历史/排期`}</div>
                <h1>你好，{member.displayName}</h1>
                <p>{member.goal}</p>
              </div>
            </section>

            {/* 7-day strip */}
            <section className="mh5-week-strip" aria-label="本周日期切换">
              <button type="button" className="mh5-week-arrow" aria-label="上一周" onClick={() => setSelectedDate(addDays(selectedDate, -7))}>‹</button>
              <div className="mh5-week-cells">
                {weekDates.map((d) => {
                  const dt = new Date(`${d}T00:00:00Z`);
                  const wd = weekdayLabels[dt.getUTCDay()];
                  const cal = calendarByDate.get(d);
                  return (
                    <button
                      type="button"
                      key={d}
                      className={`mh5-day-cell ${d === selectedDate ? "sel" : ""} ${d === today ? "today" : ""}`}
                      onClick={() => setSelectedDate(d)}
                    >
                      <span className="wd">{wd}</span>
                      <span className="dn">{dt.getUTCDate()}</span>
                      <span className="dots">
                        {cal?.totalExercises ? <i className="dot-train" /> : null}
                        {cal && (cal.intakeKcal > 0 || cal.pendingMeals > 0) ? <i className="dot-diet" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button type="button" className="mh5-week-arrow" aria-label="下一周" onClick={() => setSelectedDate(addDays(selectedDate, 7))}>›</button>
            </section>

            {/* Hero Training Summary Card */}
            <section className="mh5-card hero">
              <div className="hero-top">
                <span className={`mh5-source-badge ${plan?.updatedBy ?? "coach"}`}>
                  {plan ? (plan.updatedBy === "agent" ? "Agent 同步计划" : "教练已确认") : "今日暂无排课"}
                </span>
                {plan?.sourceRef && <span className="mh5-source-badge">{plan.sourceRef}</span>}
                <span className="dayof" style={{ marginLeft: "auto" }}>{formatMonthDay(selectedDate)}</span>
              </div>
              <div className="hero-mid">
                <div>
                  <div className="eyebrow">{plan?.dayType === "recovery" ? "RECOVERY DAY" : plan?.dayType === "rest" ? "REST DAY" : "TRAINING PLAN"}</div>
                  <h2>{plan?.title ?? "自由活动 / 休息日"}</h2>
                  <div className="metachips">
                    <span>动作 {doneCount}/{exercises.length}</span>
                    <span>目标 {intake?.targetKcal ?? member.targetKcal} kcal</span>
                  </div>
                </div>
                {exercises.length > 0 && (
                  <div className={`progress-ring ${progressPct === 100 ? "full" : ""}`}>
                    <svg width="74" height="74" viewBox="0 0 74 74">
                      <circle cx="37" cy="37" r="30" fill="none" stroke="var(--line)" strokeWidth="6" />
                      <circle className="arc" cx="37" cy="37" r="30" fill="none" stroke={progressPct === 100 ? "var(--diet)" : "var(--train)"} strokeWidth="6" strokeLinecap="round" strokeDasharray="188.5" strokeDashoffset={ringOffset} />
                    </svg>
                    <div className="ring-txt">
                      <b>{progressPct}%</b>
                      <span>{progressPct === 100 ? "完成啦" : "训练进度"}</span>
                    </div>
                  </div>
                )}
              </div>
              {plan?.coachTip && <div className="quote">{plan.coachTip}</div>}
            </section>

            {/* Training Exercises */}
            <div className="sec-head">
              <span className="eyebrow">WORKOUT</span>
              <h3>今天练什么</h3>
              <span className="count">{exercises.length} 项</span>
            </div>
            {exercises.length > 0 ? (
              <section className="exlist">
                {exercises.map((ex, idx) => {
                  const checked = dayData?.checkins.some((c) => c.itemKey === ex.id && c.completed) ?? false;
                  const isOpen = openExerciseId === ex.id;
                  const detailText = [ex.sets ? `${ex.sets} 组` : "", ex.reps ? `${ex.reps}${typeof ex.reps === "number" ? " 次" : ""}` : ""].filter(Boolean).join(" × ");
                  return (
                    <div className="exercise-item" key={ex.id}>
                      <div
                        className={`exrow ${isOpen ? "open" : ""}`}
                        onClick={() => setOpenExerciseId(isOpen ? null : ex.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setOpenExerciseId(isOpen ? null : ex.id); }}
                      >
                        <span className="exidx">{String(idx + 1).padStart(2, "0")}</span>
                        {ex.pattern ? (
                          <div className="exdemo-tile">
                            <span className="exercise-illustration" dangerouslySetInnerHTML={{ __html: composeExerciseSvg(ex.pattern) }} />
                          </div>
                        ) : (
                          <div className="mh5-ex-custom-tile">
                            <span>{String(idx + 1).padStart(2, "0")}</span>
                            <small>{ex.section || "动作"}</small>
                          </div>
                        )}
                        <div className="exb">
                          <div className="n">{ex.name}</div>
                          {detailText && <div className="s"><span className="num">{detailText}</span></div>}
                          <div className="mh5-ex-meta">
                            {ex.weight && <span className="mh5-ex-tag">{ex.weight}</span>}
                            {ex.rpe && <span className="mh5-ex-tag">{ex.rpe}</span>}
                            {ex.restSeconds ? <span className="mh5-ex-tag">休 {ex.restSeconds}s</span> : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`check-button cat-train ${checked ? "on pulse" : ""}`}
                          aria-label={checked ? `取消 ${ex.name} 打卡` : `打卡 ${ex.name}`}
                          onClick={(e) => { e.stopPropagation(); toggleExerciseCheckin(ex.id); }}
                        >
                          <CheckMark />
                        </button>
                      </div>
                      <div className="exdetail">
                        <div className="exdetail-clip">
                          <div className="exdetail-in">
                            <div className="exdetail-head">
                              <span className="lb">{ex.steps.length ? "动作要领" : "教练备注"}</span>
                              {ex.steps.length > 0 && <span className="steps-n">{ex.steps.length} 步</span>}
                            </div>
                            {(ex.target || ex.equipment) && (
                              <div className="tagrow">
                                {ex.target && <span>目标：{ex.target}</span>}
                                {ex.equipment && <span>器械：{ex.equipment}</span>}
                              </div>
                            )}
                            {ex.cues && ex.cues.length > 0 && (
                              <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--train)", fontWeight: 600 }}>
                                要点：{ex.cues.join(" · ")}
                              </p>
                            )}
                            {ex.steps.length > 0 && (
                              <div className="steplist">
                                {ex.steps.map((step, sIdx) => (
                                  <div className="step" key={sIdx}><b>{sIdx + 1}</b><span>{step}</span></div>
                                ))}
                              </div>
                            )}
                            {ex.notes && <div className="safenote">教练备注：{ex.notes}</div>}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </section>
            ) : (
              <section className="mh5-card" style={{ textAlign: "center", color: "var(--ink-2)", fontSize: 13 }}>
                今天没有安排固定训练，可以散步放松或让教练/Agent 更新排课。
              </section>
            )}

            {/* Quick Body / Pain Feedback */}
            <section className="mh5-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <strong style={{ fontSize: 13.5 }}>今日体感反馈</strong>
                <span style={{ fontSize: 11, color: "var(--ink-3)" }}>实时同步教练与 Agent</span>
              </div>
              <div className="mh5-feedback-pills">
                {([
                  ["none", "状态良好"],
                  ["mild", "轻微酸胀"],
                  ["moderate", "明显不适"],
                  ["severe", "疼痛需停止"],
                ] as const).map(([level, label]) => (
                  <button
                    key={level}
                    type="button"
                    className={`mh5-chip-btn ${level !== "none" ? "warn" : ""} ${painLevel === level ? "active" : ""}`}
                    onClick={() => saveFeedback(level, feedbackNote)}
                    disabled={savingFeedback}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {painLevel !== "none" && (
                <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                  <input
                    className="mh5-input"
                    placeholder="简单说下哪个部位不舒服，方便调整..."
                    value={feedbackNote}
                    onChange={(e) => setFeedbackNote(e.target.value)}
                  />
                  <button type="button" className="mh5-btn-secondary" onClick={() => saveFeedback(painLevel, feedbackNote)}>保存</button>
                </div>
              )}
            </section>

            {/* Diet & Calorie Tracking */}
            <div className="sec-head" style={{ marginTop: 18 }}>
              <span className="eyebrow">NUTRITION</span>
              <h3>今天吃什么 · 热量记录</h3>
              <span className="count">{dayData?.meals.length ?? 0} 餐</span>
            </div>

            {intake && (
              <section className="mh5-kcal-summary">
                <div className="mh5-kcal-top">
                  <div>
                    <span className="mh5-kcal-big">{intake.totalKcal}</span>
                    <span className="mh5-kcal-target"> / {intake.targetKcal} kcal</span>
                  </div>
                  {intake.pendingCount > 0 && (
                    <span className="mh5-source-badge pending">{intake.pendingCount} 餐待算热量</span>
                  )}
                </div>
                <div className="mh5-bar-track">
                  <div className={`mh5-bar-fill ${kcalOver ? "over" : ""}`} style={{ width: `${kcalPct}%` }} />
                </div>
                <div className="mh5-macros">
                  <div className="mh5-macro">
                    <span>蛋白质</span>
                    <strong>{intake.proteinG}g</strong>
                    <small>目标 {intake.targetProteinG}g</small>
                  </div>
                  <div className="mh5-macro">
                    <span>碳水</span>
                    <strong>{intake.carbsG}g</strong>
                    <small>目标 {intake.targetCarbsG}g</small>
                  </div>
                  <div className="mh5-macro">
                    <span>脂肪</span>
                    <strong>{intake.fatG}g</strong>
                    <small>目标 {intake.targetFatG}g</small>
                  </div>
                </div>
              </section>
            )}

            {/* Upload Meal Photo (Path B) */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={handlePhotoSelected}
            />
            {!showUpload ? (
              <button type="button" className="mh5-upload-cta" onClick={() => fileInputRef.current?.click()}>
                <span>拍一餐 / 上传饭菜照片 · 等教练 & Agent 帮你算热量</span>
              </button>
            ) : (
              <section className="mh5-upload-box">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 14 }}>上传这顿饭</strong>
                  <button type="button" className="mh5-date-pill" onClick={() => { setShowUpload(false); setUploadPreview(null); }}>取消</button>
                </div>
                {uploadPreview && <img className="mh5-upload-preview" src={uploadPreview} alt="待上传的饭菜照片" />}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {(["breakfast", "lunch", "dinner", "snack"] as const).map((mt) => (
                    <button
                      key={mt}
                      type="button"
                      className={`mh5-chip-btn ${uploadMealType === mt ? "active" : ""}`}
                      onClick={() => setUploadMealType(mt)}
                    >
                      {mealTypeLabels[mt]}
                    </button>
                  ))}
                </div>
                <input
                  className="mh5-input"
                  placeholder="补充说明（比如：米饭只吃了一半、加了半勺油醋汁）"
                  value={uploadNote}
                  onChange={(e) => setUploadNote(e.target.value)}
                />
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="mh5-btn-secondary" onClick={() => fileInputRef.current?.click()}>重选图片</button>
                  <button type="button" className="mh5-btn-primary diet" style={{ flex: 1 }} disabled={uploading} onClick={submitMealPhoto}>
                    {uploading ? "上传中..." : "提交给教练 / Agent 算热量"}
                  </button>
                </div>
              </section>
            )}

            {/* Meal Log Cards */}
            {dayData?.meals.length ? (
              dayData.meals.map((meal) => (
                <section className="meal" key={meal.id}>
                  <div className="meal-head">
                    <span className="meal-time">{meal.mealTime || "--:--"}</span>
                    <span className="meal-name">{mealTypeLabels[meal.mealType]}</span>
                    <span className={`mh5-source-badge ${meal.status}`} style={{ marginLeft: "auto" }}>
                      {meal.status === "pending"
                        ? "待计算热量"
                        : meal.calculatedBy === "agent"
                          ? "Agent 已核算"
                          : "教练已核算"}
                    </span>
                  </div>
                  {meal.photoUrl && <img className="mh5-meal-photo" src={meal.photoUrl} alt={`${mealTypeLabels[meal.mealType]}实拍`} />}
                  {meal.items.length > 0 && (
                    <div className="mh5-food-rows">
                      {meal.items.map((item, idx) => {
                        const iconSvg = item.foodCatalogId ? foodCharacters[item.foodCatalogId] : null;
                        return (
                          <div className="mh5-food-row" key={`${meal.id}-${idx}`}>
                            <div className="mh5-food-icon">
                              {iconSvg ? <span dangerouslySetInnerHTML={{ __html: iconSvg }} /> : <span style={{ fontSize: 15 }}>🍽</span>}
                            </div>
                            <div className="mh5-food-name">
                              <strong>{item.name}</strong>
                              <span>{[item.portion, item.grams ? `${item.grams}g` : ""].filter(Boolean).join(" · ") || "份量已估算"}</span>
                            </div>
                            <span className="mh5-food-kcal">{item.kcal} kcal</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {meal.note && <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--ink-3)" }}>备注：{meal.note}</p>}
                  {meal.status === "calculated" && (
                    <div className="mealsum">
                      <span className="lb">
                        蛋白 {meal.proteinG}g · 碳水 {meal.carbsG}g · 脂肪 {meal.fatG}g
                      </span>
                      <span className="vv">{meal.totalKcal} kcal</span>
                    </div>
                  )}
                  {meal.coachFeedback && (
                    <div className="mh5-meal-feedback">
                      <strong>点评：</strong>{meal.coachFeedback}
                    </div>
                  )}
                </section>
              ))
            ) : (
              <section className="mh5-card" style={{ textAlign: "center", color: "var(--ink-2)", fontSize: 13 }}>
                今天还没有饮食记录。你可以微信发餐食图给教练，或直接点上方按钮拍照上传。
              </section>
            )}
          </div>
        )}

        {tab === "plan" && (
          <div className="rise">
            <section className="greet">
              <div>
                <div className="eyebrow">SCHEDULE & REVIEWS</div>
                <h1>计划与复盘</h1>
                <p>点选日期可直达当天训练与饮食记录</p>
              </div>
            </section>

            <section className="mh5-card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <button
                  type="button"
                  className="mh5-date-pill"
                  onClick={() => {
                    const [y, m] = calendarMonth.split("-").map(Number);
                    const prev = new Date(Date.UTC(y, m - 2, 1));
                    setCalendarMonth(prev.toISOString().slice(0, 7));
                  }}
                >
                  ‹ 上月
                </button>
                <strong className="num" style={{ fontSize: 15 }}>{calendarMonth}</strong>
                <button
                  type="button"
                  className="mh5-date-pill"
                  onClick={() => {
                    const [y, m] = calendarMonth.split("-").map(Number);
                    const next = new Date(Date.UTC(y, m, 1));
                    setCalendarMonth(next.toISOString().slice(0, 7));
                  }}
                >
                  下月 ›
                </button>
              </div>

              <div className="mh5-cal-grid">
                {weekdayLabels.map((w) => (
                  <div key={w} style={{ textAlign: "center", fontSize: 11, color: "var(--ink-3)", paddingBottom: 4 }}>{w}</div>
                ))}
                {(() => {
                  const [y, m] = calendarMonth.split("-").map(Number);
                  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
                  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
                  const cells: React.ReactNode[] = [];
                  for (let i = 0; i < firstWeekday; i++) cells.push(<div key={`empty-${i}`} />);
                  for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
                    const dateStr = `${calendarMonth}-${String(dayNum).padStart(2, "0")}`;
                    const info = calendarByDate.get(dateStr);
                    cells.push(
                      <button
                        type="button"
                        key={dateStr}
                        className={`mh5-cal-cell ${info?.totalExercises ? "has-plan" : ""} ${dateStr === selectedDate ? "selected" : ""}`}
                        onClick={() => { setSelectedDate(dateStr); setTab("today"); }}
                      >
                        <span className="dnum">{dayNum}</span>
                        {info?.totalExercises ? (
                          <span style={{ fontSize: 9, color: dateStr === selectedDate ? "var(--train-soft)" : "var(--train)", fontWeight: 700 }}>
                            {info.doneExercises}/{info.totalExercises}
                          </span>
                        ) : <span />}
                        {info?.intakeKcal ? <span className="dkcal">{info.intakeKcal}</span> : <span />}
                      </button>,
                    );
                  }
                  return cells;
                })()}
              </div>
            </section>

            <div className="sec-head" style={{ marginTop: 14 }}>
              <span className="eyebrow">REVIEWS</span>
              <h3>教练 & Agent 阶段复盘</h3>
              <span className="count">{reviews.length} 篇</span>
            </div>

            {reviews.length ? (
              reviews.map((rev) => (
                <article className="mh5-review-card" key={rev.id}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <strong style={{ fontSize: 15, flex: 1 }}>{rev.title}</strong>
                    <span className={`mh5-source-badge ${rev.authorType}`}>{rev.authorType === "agent" ? "Agent 复盘" : "教练复盘"}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--ink-3)", marginBottom: 8 }}>{rev.startDate} ~ {rev.endDate}</div>
                  <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.65, color: "var(--ink)" }}>{rev.summary}</p>
                  {rev.highlights.length > 0 && (
                    <div className="mh5-review-highlights">
                      {rev.highlights.map((h, i) => <span key={i}>{h}</span>)}
                    </div>
                  )}
                  {rev.nextAdjustments && (
                    <div className="mh5-meal-feedback">
                      <strong>下阶段调整：</strong>{rev.nextAdjustments}
                    </div>
                  )}
                </article>
              ))
            ) : (
              <section className="mh5-card" style={{ textAlign: "center", color: "var(--ink-2)", fontSize: 13 }}>
                暂无复盘报告，完成一周打卡与饮食记录后会自动生成。
              </section>
            )}
          </div>
        )}

        {tab === "profile" && member && (
          <div className="rise">
            <section className="mh5-card" style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div className="avatar" style={{ width: 52, height: 52, fontSize: 22, marginLeft: 0 }}>{member.avatarText}</div>
              <div>
                <div style={{ fontSize: 11, color: "var(--train)", fontWeight: 700, letterSpacing: ".08em" }}>MEMBER PROFILE</div>
                <h2 style={{ margin: "2px 0 4px", fontSize: 20 }}>{member.displayName}</h2>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink-2)" }}>{member.goal}</p>
              </div>
            </section>

            <section className="mh5-card">
              <strong style={{ fontSize: 15 }}>身体档案与每日营养预算</strong>
              <div className="mh5-facts-grid">
                <div className="mh5-fact"><span>身高</span><strong>{member.heightCm ? `${member.heightCm} cm` : "待补充"}</strong></div>
                <div className="mh5-fact"><span>当前体重</span><strong>{member.weightKg ? `${member.weightKg} kg` : "待补充"}</strong></div>
                <div className="mh5-fact"><span>每周训练频率</span><strong>{member.sessionsPerWeek} 次 / 周</strong></div>
                <div className="mh5-fact"><span>每日热量目标</span><strong className="num">{member.targetKcal} kcal</strong></div>
                <div className="mh5-fact"><span>蛋白质目标</span><strong className="num">{member.targetProteinG} g</strong></div>
                <div className="mh5-fact"><span>碳水 / 脂肪目标</span><strong className="num">{member.targetCarbsG}g / {member.targetFatG}g</strong></div>
              </div>
            </section>

            {(member.injuryNotes || member.allergyNotes || member.coachNotes) && (
              <section className="mh5-card">
                <strong style={{ fontSize: 15 }}>注意事项与教练备忘</strong>
                {member.injuryNotes && <p style={{ fontSize: 13, color: "var(--warn)", margin: "10px 0 6px" }}>伤痛/禁忌：{member.injuryNotes}</p>}
                {member.allergyNotes && <p style={{ fontSize: 13, color: "var(--ink-2)", margin: "6px 0" }}>饮食过敏：{member.allergyNotes}</p>}
                {member.coachNotes && <p style={{ fontSize: 13, color: "var(--ink-2)", margin: "6px 0 0", lineHeight: 1.6 }}>{member.coachNotes}</p>}
              </section>
            )}
          </div>
        )}
      </div>

      {/* Floating Capsule Bottom Navigation */}
      <div className="mh5-capsule-nav-wrap">
        <nav className="mh5-capsule-nav" aria-label="轻练会员导航">
          <button type="button" className={`mh5-capsule-tab ${tab === "today" ? "active" : ""}`} onClick={() => setTab("today")}>
            <HandIcon name="sun" /> <span>今日</span>
          </button>
          <button type="button" className={`mh5-capsule-tab ${tab === "plan" ? "active" : ""}`} onClick={() => setTab("plan")}>
            <HandIcon name="calendar" /> <span>计划复盘</span>
          </button>
          <button type="button" className={`mh5-capsule-tab ${tab === "profile" ? "active" : ""}`} onClick={() => setTab("profile")}>
            <HandIcon name="person" /> <span>档案</span>
          </button>
        </nav>
      </div>
    </main>
  );
}
