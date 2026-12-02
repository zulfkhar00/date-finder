import "server-only";
import { describeFiltered, REPORT_WINDOWS, summariseFiltered } from "@/lib/bot-quality";
import { stepFunnel, stepFunnelWindow, type StepFunnel } from "@/lib/step-funnel";
import { buildTrafficModel, periodStats } from "@/lib/traffic-report";
import { AdminDataError } from "../_lib/data";
import { loadTrafficRows } from "../_lib/traffic-data";

export type FunnelPageData = { funnels: StepFunnel[]; nowMs: number; filteredNote: string | null; qualityColumn: boolean };

/** The onboarding funnel for the last 7 and 14 UTC days, bots excluded (suspect sessions are excluded too). Counts only. */
export async function getFunnelPage(nowMs = Date.now()): Promise<FunnelPageData> {
  const widest = Math.max(...REPORT_WINDOWS);
  let rows;
  try {
    rows = await loadTrafficRows(stepFunnelWindow(widest, nowMs).from);
  } catch {
    throw new AdminDataError("funnel", undefined);
  }
  const model = buildTrafficModel(rows.events, rows.reservations, rows.firstTouchByStripe, { includeSuspect: false, nowMs, internalUserIds: rows.internalUserIds });
  const funnels = REPORT_WINDOWS.map((days) => {
    const w = stepFunnelWindow(days, nowMs);
    return stepFunnel(periodStats(model, w.from, w.to), days);
  });
  const w14 = stepFunnelWindow(widest, nowMs);
  const filtered = summariseFiltered(model.qualities, { includeSuspect: false }, (at) => at >= w14.from && at < w14.to);
  return { funnels, nowMs, filteredNote: describeFiltered(filtered), qualityColumn: rows.qualityColumn };
}
