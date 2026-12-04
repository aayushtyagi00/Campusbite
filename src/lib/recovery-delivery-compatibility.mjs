/** @param {import("@supabase/supabase-js").SupabaseClient} db */
export async function recoveryDeliveryCompatible(db) {
  // PostgREST runs GET RPCs in a read-only transaction. A nonexistent attempt must return false.
  const { data, error } = await db.rpc("student_finish_recovery_delivery", {
    attempt: "00000000-0000-0000-0000-000000000000", delivered: false,
  }, { get: true }).abortSignal(AbortSignal.timeout(5000));
  return !error && data === false;
}
