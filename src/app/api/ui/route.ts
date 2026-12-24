import { accountFromRequest } from "@/lib/funnel-account-request";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createUiPost } from "@/lib/ui-route";

export const runtime = "nodejs";

/** Anonymous click counts from public pages. The checks and their order are in lib/ui-route.ts. */
export const POST = createUiPost({
  internalAccount: async (request) => (await accountFromRequest(request))?.internal === true,
  admin: getSupabaseAdmin
});
