import { readFile } from "node:fs/promises";
import { extname } from "node:path";

const API_BASE = (process.env.QINGLIAN_API_URL || "http://localhost:3000").replace(/\/$/, "");
const AGENT_KEY = process.env.QINGLIAN_AGENT_KEY || "dev-agent";

function parseFlags(argv: string[]): { positionals: string[]; flags: Record<string, string | boolean> } {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function guessMime(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

async function readPhotoDataUrl(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  const mime = guessMime(filePath);
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

async function callApi(path: string, method = "GET", body?: unknown): Promise<unknown> {
  const res = await fetch(`${API_BASE}/api/v2/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${AGENT_KEY}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    console.error(`HTTP ${res.status}:`, JSON.stringify(data, null, 2));
    process.exit(1);
  }
  return data;
}

function usage() {
  console.log(`轻练 Agent CLI (QINGLIAN_API_URL=${API_BASE})

用法:
  npm run qinglian -- health
  npm run qinglian -- seed-demo
  npm run qinglian -- member list
  npm run qinglian -- member create --name 小满 [--goal 减脂] [--kcal 1650] [--protein 110] [--carbs 160] [--fat 50] [--height 168] [--weight 62] [--injury ...] [--pin 1234]
  npm run qinglian -- member update <memberId> --json <fileOrJson>
  npm run qinglian -- plan upsert <memberId> --file <plan.json>
  npm run qinglian -- meal log <memberId> [--date YYYY-MM-DD] [--type breakfast|lunch|dinner|snack] [--photo ./meal.jpg] [--items '<json>'] [--kcal 520] [--protein 42] [--carbs 48] [--fat 14] [--note ...] [--feedback ...]
  npm run qinglian -- meal pending
  npm run qinglian -- meal calc <mealId> [--items '<json>'] [--kcal 520] [--protein 42] [--carbs 48] [--fat 14] [--feedback ...]
  npm run qinglian -- review create <memberId> --title <标题> --summary <复盘正文> [--next <下阶段建议>] [--highlights '["亮点1"]'] [--start YYYY-MM-DD] [--end YYYY-MM-DD]
  npm run qinglian -- context <memberId> [--days 7]
  npm run qinglian -- activity [--member <memberId>] [--limit 20]
`);
}

async function parseJsonFlag(value: string | boolean | undefined): Promise<unknown> {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const content = await readFile(trimmed, "utf8");
  return JSON.parse(content);
}

async function main() {
  const { positionals, flags } = parseFlags(process.argv.slice(2));
  const [group, action, target] = positionals;

  if (!group || group === "help" || flags.help) {
    usage();
    return;
  }

  if (group === "health") {
    console.log(JSON.stringify(await callApi("health"), null, 2));
    return;
  }

  if (group === "seed-demo") {
    console.log(JSON.stringify(await callApi("agent/seed-demo", "POST"), null, 2));
    return;
  }

  if (group === "member" && action === "list") {
    console.log(JSON.stringify(await callApi("agent/members"), null, 2));
    return;
  }

  if (group === "member" && action === "create") {
    const payload: Record<string, unknown> = {
      displayName: flags.name,
      goal: flags.goal,
      targetKcal: flags.kcal ? Number(flags.kcal) : undefined,
      targetProteinG: flags.protein ? Number(flags.protein) : undefined,
      targetCarbsG: flags.carbs ? Number(flags.carbs) : undefined,
      targetFatG: flags.fat ? Number(flags.fat) : undefined,
      heightCm: flags.height ? Number(flags.height) : undefined,
      weightKg: flags.weight ? Number(flags.weight) : undefined,
      sessionsPerWeek: flags.sessions ? Number(flags.sessions) : undefined,
      injuryNotes: flags.injury,
      allergyNotes: flags.allergy,
      coachNotes: flags.notes,
      pin: flags.pin,
    };
    const res = await callApi("agent/members", "POST", payload);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (group === "member" && action === "update" && target) {
    const payload = await parseJsonFlag(flags.json);
    if (!payload) {
      console.error("请提供 --json <fileOrJson>");
      process.exit(1);
    }
    console.log(JSON.stringify(await callApi(`agent/members/${encodeURIComponent(target)}`, "PATCH", payload), null, 2));
    return;
  }

  if (group === "member" && action === "delete" && target) {
    console.log(JSON.stringify(await callApi(`agent/members/${encodeURIComponent(target)}`, "DELETE"), null, 2));
    return;
  }

  if (group === "plan" && action === "upsert" && target) {
    const payload = await parseJsonFlag(flags.file ?? flags.json);
    if (!payload) {
      console.error("请提供 --file <plan.json> 或 --json '<json>'");
      process.exit(1);
    }
    console.log(JSON.stringify(await callApi(`agent/members/${encodeURIComponent(target)}/plan-days`, "PUT", payload), null, 2));
    return;
  }

  if (group === "meal" && action === "pending") {
    console.log(JSON.stringify(await callApi("agent/meals/pending"), null, 2));
    return;
  }

  if (group === "meal" && action === "log" && target) {
    const payload: Record<string, unknown> = {
      localDate: flags.date,
      mealType: flags.type || "lunch",
      mealTime: flags.time,
      items: flags.items ? await parseJsonFlag(flags.items) : [],
      totalKcal: flags.kcal !== undefined ? Number(flags.kcal) : undefined,
      proteinG: flags.protein !== undefined ? Number(flags.protein) : undefined,
      carbsG: flags.carbs !== undefined ? Number(flags.carbs) : undefined,
      fatG: flags.fat !== undefined ? Number(flags.fat) : undefined,
      note: flags.note,
      coachFeedback: flags.feedback,
    };
    if (typeof flags.photo === "string") {
      payload.photoDataUrl = await readPhotoDataUrl(flags.photo);
    }
    console.log(JSON.stringify(await callApi(`agent/members/${encodeURIComponent(target)}/meals`, "POST", payload), null, 2));
    return;
  }

  if (group === "meal" && action === "calc" && target) {
    const payload: Record<string, unknown> = {
      status: "calculated",
      items: flags.items ? await parseJsonFlag(flags.items) : undefined,
      totalKcal: flags.kcal !== undefined ? Number(flags.kcal) : undefined,
      proteinG: flags.protein !== undefined ? Number(flags.protein) : undefined,
      carbsG: flags.carbs !== undefined ? Number(flags.carbs) : undefined,
      fatG: flags.fat !== undefined ? Number(flags.fat) : undefined,
      coachFeedback: flags.feedback,
    };
    console.log(JSON.stringify(await callApi(`agent/meals/${encodeURIComponent(target)}`, "PATCH", payload), null, 2));
    return;
  }

  if (group === "review" && action === "create" && target) {
    const payload: Record<string, unknown> = {
      periodType: flags.period || "weekly",
      startDate: flags.start,
      endDate: flags.end,
      title: flags.title,
      summary: flags.summary,
      nextAdjustments: flags.next,
      highlights: flags.highlights ? await parseJsonFlag(flags.highlights) : [],
    };
    console.log(JSON.stringify(await callApi(`agent/members/${encodeURIComponent(target)}/reviews`, "POST", payload), null, 2));
    return;
  }

  if (group === "context" && action) {
    const days = flags.days ? Number(flags.days) : 7;
    console.log(JSON.stringify(await callApi(`agent/members/${encodeURIComponent(action)}/context?days=${days}`), null, 2));
    return;
  }

  if (group === "activity") {
    const qs = new URLSearchParams();
    if (typeof flags.member === "string") qs.set("memberId", flags.member);
    if (typeof flags.limit === "string") qs.set("limit", flags.limit);
    console.log(JSON.stringify(await callApi(`agent/activity?${qs.toString()}`), null, 2));
    return;
  }

  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
