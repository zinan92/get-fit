/**
 * Reproducible README screenshot capture script for 轻练.
 * Uses Chrome headless + CDP over Node 22's native WebSocket (zero extra deps).
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:5188 node scripts/capture-readme-screenshots.mjs
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:5188").replace(/\/$/, "");
const OUT_DIR = join(process.cwd(), "docs/screenshots");
const CDP_PORT = 9231;

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function api(path, method = "GET", body, token = "dev-agent") {
  const res = await fetch(`${BASE_URL}/api/v2/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return res.json();
}

async function ensureDemoData() {
  const existing = await api("agent/members");
  const members = existing.members || [];
  let primary = members.find((m) => m.displayName === "小满");
  if (!primary) {
    const seeded = await api("agent/seed-demo", "POST");
    primary = seeded.member;
  }
  let second = members.find((m) => m.displayName === "林夕");
  if (!second) {
    const created = await api("agent/members", "POST", {
      displayName: "林夕",
      goal: "产后体态恢复 · 核心稳定",
      heightCm: 163,
      weightKg: 54.5,
      targetKcal: 1550,
      targetProteinG: 100,
      targetCarbsG: 150,
      targetFatG: 48,
      sessionsPerWeek: 3,
      injuryNotes: "腹直肌分离恢复期，避免传统卷腹",
      coachNotes: "上午 10:00 训练状态最好，饮食偏好清淡蒸煮。",
    });
    second = created.member;
    const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await api(`agent/members/${second.id}/plan-days`, "PUT", {
      sourceRef: "产后核心恢复-W1.pptx",
      days: [
        {
          localDate: today,
          title: "核心呼吸与臀部激活",
          dayType: "training",
          coachTip: "全程保持肋骨微收，呼气发力不憋气。",
          exercises: [
            { name: "死虫式核心", sets: 3, reps: 10, restSeconds: 45 },
            { name: "臀桥", sets: 4, reps: 15, restSeconds: 60 },
            { name: "快走", sets: 1, reps: "25 分钟" },
          ],
        },
      ],
    });
    await api(`agent/members/${second.id}/meals`, "POST", {
      localDate: today,
      mealType: "lunch",
      items: [
        { name: "清蒸鲈鱼", portion: "160g", kcal: 170, proteinG: 31, carbsG: 0, fatG: 5 },
        { name: "杂粮饭", portion: "120g", kcal: 145, proteinG: 3.5, carbsG: 31, fatG: 1 },
        { name: "蒜蓉菠菜", portion: "150g", kcal: 65, proteinG: 4, carbsG: 6, fatG: 3 },
      ],
      coachFeedback: "优质蛋白和绿叶菜搭配非常清爽。",
    });
  }
  const sessionRes = await fetch(`${BASE_URL}/api/v2/coach/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: "dev-coach" }),
  });
  const { sessionToken } = await sessionRes.json();
  return { primary, second, sessionToken };
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.seq = 1;
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function connectCdp() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://localhost:${CDP_PORT}/json/list`);
      const pages = await res.json();
      const target = pages.find((p) => p.type === "page" && p.webSocketDebuggerUrl);
      if (target) {
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener("open", resolve, { once: true });
          ws.addEventListener("error", reject, { once: true });
        });
        return new CdpClient(ws);
      }
    } catch {
      // retry until Chrome DevTools endpoint is ready
    }
    await sleep(250);
  }
  throw new Error("Could not connect to Chrome DevTools Protocol");
}

async function capture(cdp, filename, { width, height, mobile = false, scale = 1.5, fullPage = false } = {}) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: scale,
    mobile,
  });
  await sleep(450);
  const res = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: fullPage,
  });
  const buf = Buffer.from(res.data, "base64");
  const outPath = join(OUT_DIR, filename);
  await writeFile(outPath, buf);
  console.log(`Saved ${filename} (${Math.round(buf.length / 1024)} KB)`);
}

async function goto(cdp, url, waitMs = 1500) {
  await cdp.send("Page.navigate", { url });
  await sleep(waitMs);
}

async function evalJs(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return res?.result?.value;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const { primary, sessionToken } = await ensureDemoData();

  const profileDir = mkdtempSync(join(tmpdir(), "ql-shot-chrome-"));
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--hide-scrollbars",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  chrome.stderr.on("data", (chunk) => {
    const s = String(chunk);
    if (s.includes("ERROR") || s.includes("DevTools")) process.stderr.write(s);
  });

  try {
    const cdp = await connectCdp();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    // Seed coach session in localStorage
    await goto(cdp, `${BASE_URL}/coach`, 1200);
    await evalJs(cdp, `localStorage.setItem("ql_v2_coach_session", ${JSON.stringify(sessionToken)});`);

    // 1. Hero: Desktop Panoramic Coach Dashboard (1280x860)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1.5, mobile: false });
    await goto(cdp, `${BASE_URL}/coach`, 1800);
    // Select 小满 cleanly
    await evalJs(cdp, `
      const btns = [...document.querySelectorAll(".cw-member-item")];
      const target = btns.find((b) => b.textContent.includes("小满"));
      if (target) target.click();
    `);
    await sleep(900);
    await capture(cdp, "hero-coach-desktop.png", { width: 1280, height: 860, scale: 1.5 });

    // 2. Desktop Coach Diet Tab + MCP Modal ("in" contract visual)
    await evalJs(cdp, `
      const tabs = [...document.querySelectorAll(".cw-tab")];
      const dietTab = tabs.find((t) => t.textContent.includes("饮食"));
      if (dietTab) dietTab.click();
    `);
    await sleep(600);
    await capture(cdp, "01-coach-diet-desktop.png", { width: 1280, height: 860, scale: 1.5 });

    // Open MCP connect modal
    await evalJs(cdp, `
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "MCP 接入");
      if (btn) btn.click();
    `);
    await sleep(500);
    await capture(cdp, "02-mcp-connect-modal.png", { width: 1280, height: 860, scale: 1.5 });

    // 3. One-Page Weekly PDF Report ("out" contract visual)
    await goto(cdp, `${BASE_URL}/coach/report/${primary.id}`, 1800);
    await capture(cdp, "03-weekly-report-pdf.png", { width: 1020, height: 1120, scale: 1.5 });

    // 4. Mobile Coach Root View (390x844)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await goto(cdp, `${BASE_URL}/coach`, 1800);
    await capture(cdp, "04-coach-mobile-list.png", { width: 390, height: 844, mobile: true, scale: 2 });

    // 5. Mobile Coach Member Detail View (390x844)
    await evalJs(cdp, `
      const btns = [...document.querySelectorAll(".cw-member-item")];
      const target = btns.find((b) => b.textContent.includes("小满"));
      if (target) target.click();
    `);
    await sleep(900);
    await capture(cdp, "05-coach-mobile-detail.png", { width: 390, height: 844, mobile: true, scale: 2 });

    // 6. Member H5 Independent Profile (390x844)
    await goto(cdp, `${BASE_URL}${primary.profilePath}`, 1800);
    await capture(cdp, "06-member-h5-today.png", { width: 390, height: 844, mobile: true, scale: 2 });

    // 7. Error / Invalid Token State ("fail" contract visual)
    await goto(cdp, `${BASE_URL}/m/invalid-token-demo`, 1400);
    await capture(cdp, "07-error-invalid-token.png", { width: 390, height: 640, mobile: true, scale: 2 });

    cdp.close();
  } finally {
    chrome.kill("SIGKILL");
    await sleep(200);
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore temp cleanup */ }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
