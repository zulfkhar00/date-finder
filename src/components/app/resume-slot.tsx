import { ResumeCard } from "@/components/app/resume-card";
import { getActivation } from "@/lib/app/activation";
import { recentlyPaused } from "@/lib/checkout-paused-store";
import { paidAccessFor } from "@/lib/paid-access";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/** Top-of-page "finish setting up" card for signed-in, onboarded, unpaid users. Renders nothing for everyone else. */
export async function ResumeSlot() {
  const data = await getActivation();
  if (!data) return null;
  const [access, paused] = await Promise.all([paidAccessFor(), recentlyPaused(getSupabaseAdmin(), data.email)]);
  return <ResumeCard data={data} paidOffered={access.allowed} paymentsPaused={paused} />;
}
