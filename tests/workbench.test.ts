import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkbenchApi } from "../server/workbench/handlers";
import type { WorkbenchEnv } from "../server/workbench/types";

const env: WorkbenchEnv = {
  AGENT_API_KEY: "test-agent-key",
  COACH_TOKEN: "test-coach-token",
  DATA_ENCRYPTION_KEY: "test-signing-secret",
  DEV_MODE: "false",
};

const TINY_PNG_BASE64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function req(path: string, init: RequestInit = {}) {
  const response = await handleWorkbenchApi(new Request(`https://qinglian.example/api/v2/${path}`, init), env);
  const contentType = response.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json") ? await response.json() : await response.arrayBuffer();
  return { status: response.status, headers: response.headers, data };
}

test("Human + Agent co-management workbench full flow", async () => {
  // 1. Agent creates a member with 4-digit PIN
  const unauthorized = await req("agent/members", { method: "GET" });
  assert.equal(unauthorized.status, 401);

  const created = await req("agent/members", {
    method: "POST",
    headers: { authorization: "Bearer test-agent-key", "content-type": "application/json" },
    body: JSON.stringify({
      displayName: "测试小满",
      goal: "30天温和减脂",
      heightCm: 168,
      weightKg: 62,
      targetKcal: 1650,
      targetProteinG: 115,
      pin: "2026",
    }),
  });
  assert.equal(created.status, 201);
  const member = (created.data as { member: { id: string; accessToken: string; profilePath: string; pinEnabled: boolean } }).member;
  assert.ok(member.id.startsWith("mem_"));
  assert.equal(member.pinEnabled, true);
  assert.equal(member.profilePath, `/m/${member.accessToken}`);

  // 2. Agent imports PPT training plan with both catalog-matching & custom exercises
  const planUpsert = await req(`agent/members/${member.id}/plan-days`, {
    method: "PUT",
    headers: { authorization: "Bearer test-agent-key", "content-type": "application/json" },
    body: JSON.stringify({
      sourceRef: "春季减脂-W1.pptx",
      days: [
        {
          localDate: "2026-11-26",
          title: "全身力量日",
          dayType: "training",
          coachTip: "膝盖与脚尖保持同向",
          exercises: [
            { name: "高脚杯深蹲", sets: 4, reps: 12, weight: "10kg", rpe: "RPE 7.5" },
            { name: "绳索面拉", section: "肩袖稳定", sets: 3, reps: 15, notes: "PPT自定义动作" },
          ],
        },
      ],
    }),
  });
  assert.equal(planUpsert.status, 200);
  const savedDays = (planUpsert.data as { days: Array<{ exercises: Array<{ name: string; catalogId: string | null; pattern: string | null }> }> }).days;
  assert.equal(savedDays.length, 1);
  assert.equal(savedDays[0].exercises[0].catalogId, "ex-goblet-squat");
  assert.equal(savedDays[0].exercises[0].pattern, "squat");
  assert.equal(savedDays[0].exercises[1].name, "绳索面拉");
  assert.equal(savedDays[0].exercises[1].catalogId, null);

  // 3. Member PIN gate prevents reading before unlock, succeeds after unlock
  const lockedDay = await req(`m/${member.accessToken}/day?date=2026-11-26`);
  assert.equal(lockedDay.status, 401);

  const wrongPin = await req(`m/${member.accessToken}/verify-pin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: "0000" }),
  });
  assert.equal(wrongPin.status, 401);

  const unlock = await req(`m/${member.accessToken}/verify-pin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: "2026" }),
  });
  assert.equal(unlock.status, 200);
  const pinToken = (unlock.data as { pinToken: string }).pinToken;
  assert.ok(pinToken);

  // 4. Dual-path meal photo flow:
  // Path A: Agent uploads WeChat meal photo + calculated calories
  const agentMeal = await req(`agent/members/${member.id}/meals`, {
    method: "POST",
    headers: { authorization: "Bearer test-agent-key", "content-type": "application/json" },
    body: JSON.stringify({
      localDate: "2026-11-26",
      mealType: "lunch",
      photoDataUrl: TINY_PNG_BASE64,
      items: [
        { name: "香煎鸡胸肉", portion: "150g", kcal: 248, proteinG: 46, carbsG: 0, fatG: 5 },
        { name: "糙米饭", portion: "120g", kcal: 139, proteinG: 3, carbsG: 29, fatG: 1 },
      ],
      coachFeedback: "蛋白质达标！",
    }),
  });
  assert.equal(agentMeal.status, 201);
  const loggedMeal = (agentMeal.data as { meal: { id: string; photoKey: string; photoUrl: string; totalKcal: number } }).meal;
  assert.equal(loggedMeal.totalKcal, 387);
  assert.ok(loggedMeal.photoUrl.startsWith("/api/v2/media/"));

  // Verify photo is served back from media storage
  const servedPhoto = await req(`media/${encodeURIComponent(loggedMeal.photoKey)}`);
  assert.equal(servedPhoto.status, 200);
  assert.equal(servedPhoto.headers.get("content-type"), "image/png");

  // Path B: Member uploads dinner photo on H5 -> pending -> Coach calculates calories
  const memberUpload = await req(`m/${member.accessToken}/meals`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-member-pin-token": pinToken },
    body: JSON.stringify({
      localDate: "2026-11-26",
      mealType: "dinner",
      photoDataUrl: TINY_PNG_BASE64,
      note: "晚饭吃了三文鱼沙拉",
    }),
  });
  assert.equal(memberUpload.status, 201);
  const pendingMeal = (memberUpload.data as { meal: { id: string; status: string } }).meal;
  assert.equal(pendingMeal.status, "pending");

  // Agent sees pending meal in queue
  const pendingQueue = await req("agent/meals/pending", {
    headers: { authorization: "Bearer test-agent-key" },
  });
  assert.equal(pendingQueue.status, 200);
  assert.ok((pendingQueue.data as { meals: Array<{ id: string }> }).meals.some((m) => m.id === pendingMeal.id));

  // Coach logs in and calculates the pending meal
  const coachSession = await req("coach/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: "test-coach-token" }),
  });
  assert.equal(coachSession.status, 200);
  const coachToken = (coachSession.data as { sessionToken: string }).sessionToken;

  const coachCalc = await req(`coach/meals/${pendingMeal.id}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${coachToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      items: [{ name: "三文鱼沙拉", portion: "1份", kcal: 460, proteinG: 36, carbsG: 18, fatG: 26 }],
      coachFeedback: "优质脂肪很棒",
    }),
  });
  assert.equal(coachCalc.status, 200);

  // 5. Member checks in exercise and submits mild pain feedback
  const checkin = await req(`m/${member.accessToken}/checkins`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-member-pin-token": pinToken },
    body: JSON.stringify({ localDate: "2026-11-26", itemKey: "ex-1", itemType: "exercise", completed: true }),
  });
  assert.equal(checkin.status, 200);

  const feedback = await req(`m/${member.accessToken}/feedback`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-member-pin-token": pinToken },
    body: JSON.stringify({ localDate: "2026-11-26", painLevel: "mild", note: "左膝轻微酸" }),
  });
  assert.equal(feedback.status, 200);

  // 6. Member views day summary -> sees combined kcal (387 + 460 = 847) and checkin
  const dayView = await req(`m/${member.accessToken}/day?date=2026-11-26`, {
    headers: { "x-member-pin-token": pinToken },
  });
  assert.equal(dayView.status, 200);
  const dayPayload = dayView.data as { intake: { totalKcal: number; pendingCount: number }; checkins: Array<{ itemKey: string; completed: boolean }> };
  assert.equal(dayPayload.intake.totalKcal, 847);
  assert.equal(dayPayload.intake.pendingCount, 0);
  assert.ok(dayPayload.checkins.some((c) => c.itemKey === "ex-1" && c.completed));

  // 7. Agent reads member context & writes weekly review
  const contextRes = await req(`agent/members/${member.id}/context?days=7`, {
    headers: { authorization: "Bearer test-agent-key" },
  });
  assert.equal(contextRes.status, 200);

  const reviewRes = await req(`agent/members/${member.id}/reviews`, {
    method: "POST",
    headers: { authorization: "Bearer test-agent-key", "content-type": "application/json" },
    body: JSON.stringify({
      title: "第 1 周复盘",
      summary: "饮食蛋白质达标，深蹲稳定。",
      highlights: ["完成高脚杯深蹲打卡", "蛋白质充足"],
      nextAdjustments: "左膝微酸，下周减少跳跃类动作。",
    }),
  });
  assert.equal(reviewRes.status, 201);

  // 8. Coach overview reflects member + activity timeline from both Agent and Coach
  const overview = await req("coach/overview", {
    headers: { authorization: `Bearer ${coachToken}` },
  });
  assert.equal(overview.status, 200);
  const ov = overview.data as { members: Array<{ id: string }>; recentActivity: Array<{ actorType: string }> };
  assert.ok(ov.members.some((m) => m.id === member.id));
  assert.ok(ov.recentActivity.some((a) => a.actorType === "agent"));
  assert.ok(ov.recentActivity.some((a) => a.actorType === "coach"));
  assert.ok(ov.recentActivity.some((a) => a.actorType === "member"));

  // 9. Coach unified Gem JSON bundle import creates/updates member + plan + meal + photo + review in one shot
  const bundleRes = await req("coach/import-bundle", {
    method: "POST",
    headers: { authorization: `Bearer ${coachToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      createNewMember: true,
      member: { displayName: "Gem新会员", goal: "增肌塑形", targetKcal: 2100 },
      sourceRef: "增肌PPT-W1.pptx",
      days: [
        {
          localDate: "2026-11-27",
          title: "推举与胸肩日",
          dayType: "training",
          exercises: [{ name: "俯卧撑", sets: 4, reps: 15 }],
        },
      ],
      photoDataUrl: TINY_PNG_BASE64,
      meals: [
        {
          localDate: "2026-11-27",
          mealType: "lunch",
          items: [{ name: "牛肉面", portion: "1碗", kcal: 680, proteinG: 32, carbsG: 86, fatG: 20 }],
          coachFeedback: "训练日碳水补充很好",
        },
      ],
      review: {
        title: "首周 Gem 复盘",
        summary: "训练起步很稳。",
      },
    }),
  });
  assert.equal(bundleRes.status, 200);
  const bundleData = bundleRes.data as { member: { id: string; accessToken: string }; imported: { memberUpdated: boolean; days: number; meals: number; review: boolean } };
  assert.equal(bundleData.imported.memberUpdated, true);
  assert.equal(bundleData.imported.days, 1);
  assert.equal(bundleData.imported.meals, 1);
  assert.equal(bundleData.imported.review, true);

  // 10. Trailing punctuation on member link still resolves cleanly
  const dirtyMeta = await req(`m/${encodeURIComponent(`${bundleData.member.accessToken}。`)}/meta`);
  assert.equal(dirtyMeta.status, 200);

  // 11. Coach deletes the newly created member -> cascade deletes all data and invalidates link
  const delRes = await req(`coach/members/${bundleData.member.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${coachToken}` },
  });
  assert.equal(delRes.status, 200);
  const afterDelMeta = await req(`m/${bundleData.member.accessToken}/meta`);
  assert.equal(afterDelMeta.status, 404);

  // 12. Real-world Gemini Skill snake_case JSON (diet_records / food_name / portion_g / calories_kcal / total / coach_notes)
  const geminiSnakeRes = await req("coach/import-bundle", {
    method: "POST",
    headers: { authorization: `Bearer ${coachToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      memberId: member.id,
      schema_version: "qinglian_v1",
      exported_at: "2026-11-26",
      client_profile: null,
      training_plan: null,
      diet_records: [
        {
          meal_type: "lunch",
          recorded_date: "2026-11-26",
          items: [
            { food_name: "土豆炖鸡块", portion_g: 400, calories_kcal: 700, protein_g: 26.0, carbs_g: 46.0, fat_g: 44.0 },
            { food_name: "手抓饼（残留部分）", portion_g: 80, calories_kcal: 240, protein_g: 6.0, carbs_g: 30.0, fat_g: 11.0 },
          ],
          total: { calories_kcal: 940, protein_g: 32.0, carbs_g: 76.0, fat_g: 55.0 },
          hydration_ml: null,
          coach_notes: "隐性油脂偏高，建议补充绿叶蔬菜。",
        },
      ],
      phase_review: null,
    }),
  });
  assert.equal(geminiSnakeRes.status, 200);
  const geminiSnakeData = geminiSnakeRes.data as { imported: { meals: number } };
  assert.equal(geminiSnakeData.imported.meals, 1);

  const afterSnakeDay = await req(`m/${member.accessToken}/day?date=2026-11-26`, {
    headers: { "x-member-pin-token": pinToken },
  });
  assert.equal(afterSnakeDay.status, 200);
  const afterSnakeMeals = (afterSnakeDay.data as { meals: Array<{ totalKcal: number; coachFeedback: string; items: Array<{ name: string; portion?: string }> }> }).meals;
  const importedLunch = afterSnakeMeals.find((m) => m.totalKcal === 940);
  assert.ok(importedLunch);
  assert.equal(importedLunch.items[0].name, "土豆炖鸡块");
  assert.equal(importedLunch.items[0].portion, "400g");
  assert.match(importedLunch.coachFeedback, /隐性油脂偏高/);
});
