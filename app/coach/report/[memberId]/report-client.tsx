"use client";

import { useEffect, useMemo, useState } from "react";
import "../../coach.css";
import "./report.css";

type Member = {
  id: string;
  displayName: string;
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
};

type PlanDay = {
  id: string;
  localDate: string;
  title: string;
  dayType: "training" | "recovery" | "rest";
  exercises: Array<{ id: string; name: string; sets?: number | string; reps?: number | string; weight?: string }>;
  coachTip: string;
};

type MealLog = {
  id: string;
  localDate: string;
  mealType: string;
  status: string;
  items: Array<{ name: string; kcal: number }>;
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  coachFeedback: string;
};

type Review = {
  id: string;
  startDate: string;
  endDate: string;
  title: string;
  summary: string;
  highlights: string[];
  nextAdjustments: string;
  authorType: "agent" | "coach";
};

type DetailData = {
  today: string;
  member: Member;
  trainingDays: PlanDay[];
  meals: MealLog[];
  reviews: Review[];
};

function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(dateStr: string, offset: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().slice(0, 10);
}

function shortDate(dateStr: string): string {
  const [, m, d] = dateStr.split("-").map(Number);
  return `${m}/${d}`;
}

export function WeeklyReportClient({ memberId, initialEnd }: { memberId: string; initialEnd?: string }) {
  const [endDate, setEndDate] = useState(initialEnd && /^\d{4}-\d{2}-\d{2}$/.test(initialEnd) ? initialEnd : shanghaiToday());
  const [data, setData] = useState<DetailData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const token = localStorage.getItem("ql_v2_coach_session") || "";
    void (async () => {
      if (!token) {
        if (active) {
          setError("请先在教练工作台（/coach）登录，再打开周报导出页。");
          setLoading(false);
        }
        return;
      }
      try {
        const res = await fetch(`/api/v2/coach/members/${encodeURIComponent(memberId)}?days=30`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error?.message || "加载周报失败");
        if (active) setData(payload as DetailData);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "加载失败");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [memberId]);

  const weekDates = useMemo(() => {
    const start = addDays(endDate, -6);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [endDate]);

  const startDate = weekDates[0];

  const stats = useMemo(() => {
    if (!data) return null;
    const weekSet = new Set(weekDates);
    const weekPlans = data.trainingDays.filter((d) => weekSet.has(d.localDate));
    const weekMeals = data.meals.filter((m) => weekSet.has(m.localDate) && m.status === "calculated");

    const dayNutrition = weekDates.map((date) => {
      const dayMeals = weekMeals.filter((m) => m.localDate === date);
      return {
        date,
        kcal: dayMeals.reduce((s, m) => s + m.totalKcal, 0),
        proteinG: Math.round(dayMeals.reduce((s, m) => s + m.proteinG, 0) * 10) / 10,
        carbsG: Math.round(dayMeals.reduce((s, m) => s + m.carbsG, 0) * 10) / 10,
        fatG: Math.round(dayMeals.reduce((s, m) => s + m.fatG, 0) * 10) / 10,
        mealCount: dayMeals.length,
      };
    });

    const recordedDays = dayNutrition.filter((d) => d.mealCount > 0);
    const avgKcal = recordedDays.length ? Math.round(recordedDays.reduce((s, d) => s + d.kcal, 0) / recordedDays.length) : 0;
    const avgProtein = recordedDays.length ? Math.round((recordedDays.reduce((s, d) => s + d.proteinG, 0) / recordedDays.length) * 10) / 10 : 0;
    const avgCarbs = recordedDays.length ? Math.round((recordedDays.reduce((s, d) => s + d.carbsG, 0) / recordedDays.length) * 10) / 10 : 0;
    const avgFat = recordedDays.length ? Math.round((recordedDays.reduce((s, d) => s + d.fatG, 0) / recordedDays.length) * 10) / 10 : 0;
    const trainingCount = weekPlans.filter((d) => d.dayType === "training").length;
    const recoveryCount = weekPlans.filter((d) => d.dayType === "recovery").length;

    const matchedReview =
      data.reviews.find((r) => r.endDate >= startDate && r.startDate <= endDate) ??
      data.reviews[0] ??
      null;

    const recentFeedbacks = weekMeals.map((m) => m.coachFeedback).filter(Boolean).slice(-3);

    return {
      weekPlans,
      weekMeals,
      dayNutrition,
      avgKcal,
      avgProtein,
      avgCarbs,
      avgFat,
      trainingCount,
      recoveryCount,
      matchedReview,
      recentFeedbacks,
    };
  }, [data, weekDates, startDate, endDate]);

  if (loading) {
    return (
      <main className="rp-page">
        <div className="rp-sheet" style={{ textAlign: "center", padding: 60 }}>正在生成一页纸周报...</div>
      </main>
    );
  }

  if (error || !data || !stats) {
    return (
      <main className="rp-page">
        <div className="rp-sheet" style={{ textAlign: "center", padding: 48 }}>
          <h2 style={{ margin: "0 0 8px" }}>无法加载周报</h2>
          <p style={{ color: "var(--ink-2)", fontSize: 13.5, margin: "0 0 18px" }}>{error || "未找到会员数据"}</p>
          <a className="cw-btn primary" href="/coach">返回教练工作台</a>
        </div>
      </main>
    );
  }

  const { member } = data;

  return (
    <main className="rp-page">
      <div className="rp-toolbar">
        <a className="cw-btn sm" href="/coach">‹ 返回全景看板</a>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button type="button" className="cw-btn sm" onClick={() => setEndDate(addDays(endDate, -7))}>‹ 上一周</button>
          <span className="num" style={{ fontSize: 13, fontWeight: 600, padding: "0 6px" }}>{startDate} ~ {endDate}</span>
          <button type="button" className="cw-btn sm" onClick={() => setEndDate(addDays(endDate, 7))}>下一周 ›</button>
        </div>
        <button type="button" className="cw-btn primary" onClick={() => window.print()}>
          导出 / 打印一页纸 PDF
        </button>
      </div>

      <article className="rp-sheet">
        <header className="rp-header">
          <div>
            <div className="rp-kicker">QINGLIAN · WEEKLY COACHING REPORT</div>
            <h1 className="rp-name">{member.displayName} · 周度训练与饮食报告</h1>
            <p className="rp-goal">核心目标：{member.goal}</p>
          </div>
          <div className="rp-period-box">
            <span className="rp-period-pill">{startDate} — {endDate}</span>
            <div className="rp-body-facts">
              {[
                member.heightCm ? `身高 ${member.heightCm}cm` : "",
                member.weightKg ? `体重 ${member.weightKg}kg` : "",
                `目标 ${member.targetKcal} kcal/日`,
              ].filter(Boolean).join(" · ")}
            </div>
          </div>
        </header>

        <section className="rp-kpi-grid">
          <div className="rp-kpi">
            <span>本周排课</span>
            <strong>{stats.trainingCount} 次力量</strong>
            <small>{stats.recoveryCount > 0 ? `另含 ${stats.recoveryCount} 天恢复` : `目标 ${member.sessionsPerWeek} 次/周`}</small>
          </div>
          <div className="rp-kpi">
            <span>日均摄入热量</span>
            <strong style={{ color: stats.avgKcal > member.targetKcal * 1.08 ? "var(--train)" : "var(--diet)" }}>
              {stats.avgKcal || "--"} kcal
            </strong>
            <small>预算 {member.targetKcal} kcal / 天</small>
          </div>
          <div className="rp-kpi">
            <span>日均蛋白质</span>
            <strong>{stats.avgProtein || "--"} g</strong>
            <small>目标 {member.targetProteinG} g / 天</small>
          </div>
          <div className="rp-kpi">
            <span>本周记录餐次</span>
            <strong>{stats.weekMeals.length} 餐</strong>
            <small>覆盖 {stats.dayNutrition.filter((d) => d.mealCount > 0).length} / 7 天</small>
          </div>
        </section>

        <section className="rp-two-col">
          <div className="rp-section">
            <h2 className="rp-sec-title">
              <span>本周训练安排</span>
              <small>{stats.weekPlans.length} 天记录</small>
            </h2>
            {stats.weekPlans.length === 0 ? (
              <p style={{ fontSize: 12, color: "var(--ink-3)", margin: 0 }}>本周暂未录入训练安排。</p>
            ) : (
              stats.weekPlans.map((day) => (
                <div className="rp-day-row" key={day.id}>
                  <div className="rp-day-head">
                    <strong className="num">{shortDate(day.localDate)}</strong>
                    <span className={`rp-day-tag ${day.dayType}`}>
                      {day.dayType === "training" ? "训练" : day.dayType === "recovery" ? "恢复" : "休息"}
                    </span>
                    <strong>{day.title}</strong>
                  </div>
                  {day.exercises.length > 0 && (
                    <div className="rp-day-moves">
                      {day.exercises
                        .map((ex) => `${ex.name}${ex.sets ? ` ${ex.sets}×${ex.reps ?? ""}` : ""}${ex.weight ? `(${ex.weight})` : ""}`)
                        .join(" · ")}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="rp-section">
            <h2 className="rp-sec-title">
              <span>7 天饮食热量追踪</span>
              <small>目标 {member.targetKcal} kcal</small>
            </h2>
            {stats.dayNutrition.map((d) => {
              const pct = member.targetKcal > 0 ? Math.min(100, Math.round((d.kcal / member.targetKcal) * 100)) : 0;
              const over = d.kcal > member.targetKcal * 1.08;
              return (
                <div className="rp-bar-row" key={d.date}>
                  <span className="num" style={{ color: "var(--ink-2)" }}>{shortDate(d.date)}</span>
                  <div className="rp-bar-track">
                    <div className={`rp-bar-fill ${over ? "over" : ""}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="num" style={{ textAlign: "right", fontWeight: 600, color: d.kcal ? (over ? "var(--train)" : "var(--diet)") : "var(--ink-3)" }}>
                    {d.kcal ? `${d.kcal}` : "--"}
                  </span>
                </div>
              );
            })}

            <div className="rp-macro-summary">
              <div className="rp-macro-pill">
                <span>日均蛋白</span>
                <strong>{stats.avgProtein}g / {member.targetProteinG}g</strong>
              </div>
              <div className="rp-macro-pill">
                <span>日均碳水</span>
                <strong>{stats.avgCarbs}g / {member.targetCarbsG}g</strong>
              </div>
              <div className="rp-macro-pill">
                <span>日均脂肪</span>
                <strong>{stats.avgFat}g / {member.targetFatG}g</strong>
              </div>
            </div>

            {stats.recentFeedbacks.length > 0 && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed var(--line)", fontSize: 11.5, color: "var(--ink-2)", lineHeight: 1.5 }}>
                <strong style={{ color: "var(--ink)" }}>本周饮食要点：</strong>
                {stats.recentFeedbacks[stats.recentFeedbacks.length - 1]}
              </div>
            )}
          </div>
        </section>

        <section className="rp-review-box">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
            <strong style={{ fontSize: 14.5 }}>
              {stats.matchedReview ? stats.matchedReview.title : "本周教练总结与下周建议"}
            </strong>
            <span style={{ fontSize: 11, color: "var(--ink-3)" }}>私教专属复盘</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.65, color: "var(--ink)" }}>
            {stats.matchedReview?.summary ||
              `${member.displayName} 本周共记录 ${stats.weekPlans.length} 天训练排期与 ${stats.weekMeals.length} 餐饮食，日均摄入 ${stats.avgKcal || "--"} kcal。继续保持稳定节奏！`}
          </p>
          {stats.matchedReview && stats.matchedReview.highlights.length > 0 && (
            <div className="rp-highlights">
              {stats.matchedReview.highlights.map((h, i) => <span key={i}>✓ {h}</span>)}
            </div>
          )}
          {(stats.matchedReview?.nextAdjustments || member.injuryNotes || member.coachNotes) && (
            <div className="rp-next-box">
              {stats.matchedReview?.nextAdjustments && (
                <div><strong>下周重点调整：</strong>{stats.matchedReview.nextAdjustments}</div>
              )}
              {member.injuryNotes && (
                <div style={{ marginTop: 4, color: "var(--warn)" }}><strong>安全提醒：</strong>{member.injuryNotes}</div>
              )}
            </div>
          )}
        </section>

        <footer className="rp-footer">
          <span>轻练 · 私人教练定制周报</span>
          <span>生成日期：{shanghaiToday()}</span>
        </footer>
      </article>
    </main>
  );
}
