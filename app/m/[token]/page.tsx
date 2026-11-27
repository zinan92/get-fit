import type { Metadata } from "next";
import { MemberProfileClient } from "./member-profile-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "轻练 · 会员专属训练与饮食档案",
  description: "每日训练计划打卡、饮食热量追踪与教练复盘",
};

export default async function MemberProfilePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <MemberProfileClient token={token} />;
}
