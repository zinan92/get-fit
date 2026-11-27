# 轻练 H5 · Human + Agent 共管工作台使用与部署指南

本文档既给教练（你）查阅，也供你的 Agent 直接读取并调用轻练工作台 API / CLI。

## 1. 环境变量

本地 `npm run dev` 默认支持 `dev-agent`（Agent Key）和 `dev-coach`（教练口令）；上线 Cloudflare Workers 时请在环境变量 / Secret 中配置强口令：

| 变量名 | 用途 | 本地默认值 |
|---|---|---|
| `AGENT_API_KEY` | Agent 调用 `/api/v2/agent/*` 的 Bearer Key | `dev-agent`（仅 localhost） |
| `COACH_TOKEN` | 教练登录 `/coach` 的口令 | `dev-coach`（仅 localhost） |
| `DATA_ENCRYPTION_KEY` | 用于签名教练 Session 与会员 PIN Cookie | 本地自动回退，生产必须配置 |
| `DB`（D1 绑定） | 关系型数据表（`wb_*` 自动建表，亦提供 `drizzle/` SQL 迁移） | Miniflare 本地 D1 |
| `MEDIA`（R2 绑定） | 会员餐食照片与 Agent 上传图片存储 | Miniflare 本地 R2 |

CLI 端环境变量：
```bash
export QINGLIAN_API_URL="https://你的域名"   # 本地调试默认为 http://localhost:3000
export QINGLIAN_AGENT_KEY="你的AGENT_API_KEY" # 本地调试默认为 dev-agent
```

---

## 2. 四大常见人机协同工作流

### 工作流 A：对话建会员 Profile 并拿到专属 H5 链接
```bash
npm run qinglian -- member create \
  --name "小满" \
  --goal "30天温和减脂" \
  --height 168 --weight 62.5 \
  --kcal 1650 --protein 115 --carbs 160 --fat 50 \
  --injury "左膝偶发酸胀"
```
返回结果中的 `member.profilePath`（例如 `/m/a8f2...`）拼接域名即可直接发给会员，无需注册登录。

### 工作流 B：把教练的训练计划 PPT 喂给 Agent → 同步到工作台
Agent 读取 PPT 文本/页面内容后，整理成如下 JSON（支持任意自定义动作、重量、RPE、备注；若动作名命中内置 49 动作库会自动展示动画角色）：

```json
{
  "sourceRef": "春季减脂私教计划-W2.pptx",
  "days": [
    {
      "localDate": "2026-11-26",
      "title": "全身力量激活日",
      "dayType": "training",
      "dailyKcalTarget": 1650,
      "coachTip": "深蹲注意膝盖与脚尖同向",
      "exercises": [
        { "name": "高脚杯深蹲", "sets": 4, "reps": 12, "weight": "10kg", "rpe": "RPE 7.5", "restSeconds": 75 },
        { "name": "绳索面拉", "section": "肩袖稳定", "sets": 3, "reps": 15, "weight": "轻重量", "notes": "顶峰停顿1秒" }
      ]
    }
  ]
}
```
写入工作台：
```bash
npm run qinglian -- plan upsert <memberId> --file ./plan.json
```

### 工作流 C：双路径饮食拍照与热量计算
- **路径 1（微信发图给教练 → Agent 算热量并上传原图与明细）**：
  ```bash
  npm run qinglian -- meal log <memberId> \
    --date 2026-11-26 --type lunch \
    --photo ./lunch.jpg \
    --items '[{"name":"香煎鸡胸肉","portion":"150g","kcal":248,"proteinG":46,"carbsG":0,"fatG":5},{"name":"糙米饭","portion":"120g","kcal":139,"proteinG":3,"carbsG":29,"fatG":1}]' \
    --feedback "蛋白质很棒，下午训练前可加一根香蕉"
  ```
- **路径 2（会员自己在 H5 点「拍一餐」上传 → Agent 拉取并回填热量）**：
  ```bash
  # 1. 拉取所有待算照片（返回每条记录的 id 与 photoUrl）
  npm run qinglian -- meal pending
  # 2. Agent 查看图片并估算后回填
  npm run qinglian -- meal calc <mealId> \
    --items '[{"name":"番茄炒蛋盖饭","portion":"1份","kcal":620,"proteinG":22,"carbsG":78,"fatG":24}]' \
    --feedback "油脂略高，晚餐建议选清蒸鱼或鸡胸配绿叶菜"
  ```

### 工作流 D：拉取近 7 天数据 → Agent 自动写复盘
```bash
# 1. 拉取会员完整上下文（档案 + 计划 + 打卡 + 实际每日热量 + 疼痛反馈）
npm run qinglian -- context <memberId> --days 7

# 2. 写入复盘报告（会员 H5 与教练后台即时可见）
npm run qinglian -- review create <memberId> \
  --title "第 2 周训练与饮食复盘" \
  --summary "本周完成 3/4 次训练，日均摄入 1610 kcal，蛋白质达标率 85%。" \
  --highlights '["早餐蛋白连续达标","深蹲负荷稳步提升"]' \
  --next "下周增加 1 组核心稳定，训练日晚餐加 20g 优质碳水。"
```

---

## 3. 教练与 Agent 并行操作说明

- **教练后台**：访问 `/coach`，使用 `COACH_TOKEN`（本地 `dev-coach`）登录。
- 左侧可随时看到「Human + Agent 协同动态」；单会员页面中可直接修改任意一天的训练计划、补算会员上传的待算照片、调整营养预算或开关 4 位 PIN 访问口令。
- 所有写操作均落入 Cloudflare D1 独立关系表，互不覆盖。
