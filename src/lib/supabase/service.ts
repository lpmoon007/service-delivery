import { createClient as createSupabase } from "@supabase/supabase-js";

import type { Database } from "@/lib/db-types";
import { requireSecretKey, requireSupabaseConfig } from "@/lib/env";

/**
 * Server-only client that bypasses row-level security. Used by the scheduled
 * digest, which has no signed-in user. Never import this from a component or
 * a server action: those run as the user and must stay inside RLS.
 */
export function createServiceClient() {
  const { url } = requireSupabaseConfig();
  return createSupabase<Database>(url, requireSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
