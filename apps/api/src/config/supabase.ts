import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cached: SupabaseClient | null = null;

/**
 * Build (and memoize) a Supabase admin client configured with the
 * project's service-role key. The service-role key bypasses Row Level
 * Security and is only ever used server-side; never expose it to the
 * browser. Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  if (cached) return cached;

  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      'Supabase admin client requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.',
    );
  }

  cached = createClient(url, serviceRoleKey, {
    auth: {
      // Server-side admin calls; no browser persistence needed.
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cached;
}

/** Test helper: reset the cached client between integration tests. */
export function __resetSupabaseAdminClientForTests(): void {
  cached = null;
}