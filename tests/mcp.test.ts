import assert from "node:assert/strict";
import test from "node:test";
import { handleMcpAndOAuth } from "../server/workbench/mcp";
import type { WorkbenchEnv } from "../server/workbench/types";

const env: WorkbenchEnv = {
  AGENT_API_KEY: "mcp-secret-agent-key",
  COACH_TOKEN: "mcp-secret-coach-token",
  DATA_ENCRYPTION_KEY: "mcp-test-signing-key",
  DEV_MODE: "false",
};

async function callMcp(method: string, params: Record<string, unknown> = {}, token?: string) {
  const res = await handleMcpAndOAuth(
    new Request("https://fit.park-ai-intel.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    env,
  );
  assert.ok(res);
  return { status: res.status, headers: res.headers, body: await res.json() as Record<string, unknown> };
}

test("Remote MCP server Streamable HTTP + OAuth 2.0 PKCE + all coaching tools", async () => {
  // 1. Discovery metadata endpoints
  const prm = await handleMcpAndOAuth(new Request("https://fit.park-ai-intel.com/.well-known/oauth-protected-resource"), env);
  assert.equal(prm?.status, 200);
  const asm = await handleMcpAndOAuth(new Request("https://fit.park-ai-intel.com/.well-known/oauth-authorization-server"), env);
  assert.equal(asm?.status, 200);

  // 2. Unauthorized MCP call returns 401 with WWW-Authenticate resource_metadata
  const unauth = await callMcp("tools/list");
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get("www-authenticate") ?? "", /oauth-protected-resource/);

  // 3. Full OAuth 2.0 Dynamic Client Registration + PKCE Authorize + Token exchange
  const reg = await handleMcpAndOAuth(
    new Request("https://fit.park-ai-intel.com/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "Test MCP Client", redirect_uris: ["https://client.example/cb"] }),
    }),
    env,
  );
  assert.equal(reg?.status, 201);
  const regData = (await reg!.json()) as { client_id: string };

  const verifier = "test-pkce-verifier-string-1234567890";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

  const form = new FormData();
  form.set("client_id", regData.client_id);
  form.set("redirect_uri", "https://client.example/cb");
  form.set("state", "xyz");
  form.set("code_challenge", challenge);
  form.set("coach_token", "mcp-secret-coach-token");
  const authRes = await handleMcpAndOAuth(
    new Request("https://fit.park-ai-intel.com/oauth/authorize", { method: "POST", body: form }),
    env,
  );
  assert.equal(authRes?.status, 302);
  const loc = new URL(authRes!.headers.get("location")!);
  const code = loc.searchParams.get("code")!;
  assert.ok(code);

  const tokenForm = new FormData();
  tokenForm.set("code", code);
  tokenForm.set("code_verifier", verifier);
  tokenForm.set("redirect_uri", "https://client.example/cb");
  const tokenRes = await handleMcpAndOAuth(
    new Request("https://fit.park-ai-intel.com/oauth/token", { method: "POST", body: tokenForm }),
    env,
  );
  assert.equal(tokenRes?.status, 200);
  const oauthToken = ((await tokenRes!.json()) as { access_token: string }).access_token;
  assert.ok(oauthToken);

  // 4. Initialize & list tools using OAuth token
  const init = await callMcp("initialize", {}, oauthToken);
  assert.equal(init.status, 200);
  const list = await callMcp("tools/list", {}, oauthToken);
  assert.equal(list.status, 200);
  const tools = ((list.body.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
  assert.ok(tools.includes("upsert_member"));
  assert.ok(tools.includes("log_meal"));
  assert.ok(tools.includes("upsert_training_plan"));
  assert.ok(tools.includes("write_weekly_review"));
  assert.ok(tools.includes("get_weekly_report_url"));

  // 5. Create member, log meal by memberName, upsert plan, write weekly review, get report URL, delete member
  const createRes = await callMcp("tools/call", {
    name: "upsert_member",
    arguments: { displayName: "林夕", goal: "减脂塑形", weightKg: 58, targetKcal: 1600, targetProteinG: 110 },
  }, oauthToken);
  assert.equal(createRes.status, 200);

  const mealRes = await callMcp("tools/call", {
    name: "log_meal",
    arguments: {
      memberName: "林夕",
      localDate: "2026-11-26",
      mealType: "lunch",
      items: [{ name: "土豆炖鸡块", portion: "400g", kcal: 700, proteinG: 26, carbsG: 46, fatG: 44 }],
      coachFeedback: "油脂略高，晚餐补绿叶蔬菜",
    },
  }, oauthToken);
  const mealText = ((mealRes.body.result as { content: Array<{ text: string }> }).content[0]).text;
  assert.match(mealText, /700/);

  const planRes = await callMcp("tools/call", {
    name: "upsert_training_plan",
    arguments: {
      memberName: "林夕",
      sourceRef: "林夕-W1.pptx",
      days: [{ localDate: "2026-11-26", title: "下肢力量", exercises: [{ name: "高脚杯深蹲", sets: 4, reps: 12 }] }],
    },
  }, oauthToken);
  assert.equal((planRes.body.result as { isError: boolean }).isError, false);

  const revRes = await callMcp("tools/call", {
    name: "write_weekly_review",
    arguments: {
      memberName: "林夕",
      title: "林夕第1周复盘",
      summary: "执行稳定，蛋白质达标。",
      highlights: ["完成下肢力量训练"],
      nextAdjustments: "下周减少重油外卖。",
    },
  }, oauthToken);
  const revText = ((revRes.body.result as { content: Array<{ text: string }> }).content[0]).text;
  assert.match(revText, /\/coach\/report\//);

  const delRes = await callMcp("tools/call", { name: "delete_member", arguments: { memberName: "林夕" } }, oauthToken);
  assert.equal((delRes.body.result as { isError: boolean }).isError, false);
});
