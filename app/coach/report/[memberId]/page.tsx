import type { Metadata } from "next";
import { WeeklyReportClient } from "./report-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "轻练 · 每周一页纸私教报告",
  description: "面向会员的一页纸周度训练与饮食总结 PDF",
};

export default async function CoachWeeklyReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ memberId: string }>;
  searchParams: Promise<{ end?: string }>;
}) {
  const { memberId } = await params;
  const { end } = await searchParams;
  return <WeeklyReportClient memberId={memberId} initialEnd={end} />;
}
