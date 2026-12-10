"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Fields compared side by side on the Duplicates page.
export type DuplicateField =
  | "org"
  | "contact"
  | "email"
  | "mobile"
  | "address"
  | "tin"
  | "transactions"
  | "updated";

export interface DuplicateProfile {
  id: number;
  org: string;
  contact: string;
  email: string;
  mobile: string;
  address: string;
  tin: string;
  txCount: number;
  txTotal: number;
  updated: string; // YYYY-MM-DD
}

export interface DuplicatePair {
  id: string; // "aId-bId"
  score: number;
  reasons: string[];
  differs: DuplicateField[];
  a: DuplicateProfile; // more transactions: suggested to keep
  b: DuplicateProfile;
}

export interface ArchivedDonorSnapshot {
  id: number;
  donor_name: string;
  donor_type: string;
  primary_contact_person: string;
  title_designation: string | null;
  email_address: string;
  mobile_number: string;
  tax_id: string | null;
  delivery_address: string;
  target_campaign: string;
  engagement_status: string;
  donor_tenure: string;
  assigned_officer: string;
  converted_from_lead_id: number | null;
  cod_requested: boolean;
  last_contact_date: string | null;
  target_followup_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface MergeRecord {
  id: number;
  mergedAt: string;
  keepId: number;
  keepName: string;
  originalDonorId: number;
  originalName: string;
  notes: string;
  author: string;
  recoverable: boolean;
  restoredAt: string | null;
}

export interface DuplicatesData {
  pairs: DuplicatePair[];
  totalDonors: number;
  mergedThisYear: number;
  history: MergeRecord[];
  historyError: string | null;
  scannedAt: string;
}

type Result<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

interface PairRow {
  a_id: number;
  b_id: number;
  score: number;
  reasons: string[];
  differs: DuplicateField[];
}

interface DonorArchiveRow {
  id: number;
  original_donor_id: number;
  donor_name: string;
  merged_into_id: number;
  archived_at: string;
  archived_by: number | null;
  snapshot: Record<string, unknown>;
  can_restore: boolean;
  restored_at: string | null;
}

/** Runs the scan and loads everything the Duplicates page shows. */
export async function getDuplicates(): Promise<Result<DuplicatesData>> {
  const supabase = await createClient();

  const [scan, countRes, historyRes] = await Promise.all([
    supabase.rpc("find_duplicate_donors"),
    supabase.from("donor_profiles").select("id", { count: "exact", head: true }),
    supabase
      .from("donor_profiles_archive")
      .select("id, original_donor_id, donor_name, merged_into_id, archived_at, archived_by, snapshot, can_restore, restored_at")
      .order("archived_at", { ascending: false }),
  ]);
  if (scan.error) return { ok: false, error: scan.error.message };
  if (countRes.error) return { ok: false, error: countRes.error.message };

  const historyRows = (historyRes.data ?? []) as DonorArchiveRow[];
  const keepNames = new Map<number, string>();
  const keepIds = [...new Set(historyRows.map((row) => row.merged_into_id))];
  if (keepIds.length) {
    const keepNamesRes = await supabase.from("donor_profiles").select("id, donor_name").in("id", keepIds);
    for (const donor of keepNamesRes.data ?? []) keepNames.set(donor.id, donor.donor_name);
  }

  const rows = (scan.data ?? []) as PairRow[];
  const ids = [...new Set(rows.flatMap((r) => [r.a_id, r.b_id]))];

  const profiles = new Map<number, DuplicateProfile>();
  if (ids.length > 0) {
    const [donorsRes, txRes] = await Promise.all([
      supabase
        .from("donor_profiles")
        .select(
          "id, donor_name, primary_contact_person, email_address, mobile_number, delivery_address, tax_id, updated_at",
        )
        .in("id", ids),
      supabase.from("transactions").select("donor_id, amount_collected").in("donor_id", ids),
    ]);
    if (donorsRes.error) return { ok: false, error: donorsRes.error.message };
    if (txRes.error) return { ok: false, error: txRes.error.message };

    const tx = new Map<number, { count: number; total: number }>();
    for (const t of txRes.data ?? []) {
      const cur = tx.get(t.donor_id) ?? { count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(t.amount_collected ?? 0);
      tx.set(t.donor_id, cur);
    }

    for (const d of donorsRes.data ?? []) {
      const t = tx.get(d.id) ?? { count: 0, total: 0 };
      profiles.set(d.id, {
        id: d.id,
        org: d.donor_name,
        contact: d.primary_contact_person,
        email: d.email_address,
        mobile: d.mobile_number,
        address: d.delivery_address,
        tin: d.tax_id ?? "",
        txCount: t.count,
        txTotal: t.total,
        updated: String(d.updated_at).slice(0, 10),
      });
    }
  }

  const pairs: DuplicatePair[] = [];
  for (const r of rows) {
    const a = profiles.get(r.a_id);
    const b = profiles.get(r.b_id);
    if (!a || !b) continue;
    pairs.push({
      id: `${r.a_id}-${r.b_id}`,
      score: r.score,
      reasons: r.reasons ?? [],
      differs: r.differs ?? [],
      a,
      b,
    });
  }

  const history: MergeRecord[] = historyRows.map((row) => {
    const snapshot = row.snapshot;
    const transactionIds = Array.isArray(snapshot.transaction_ids) ? snapshot.transaction_ids : null;
    return {
      id: row.id,
      mergedAt: row.archived_at,
      keepId: row.merged_into_id,
      keepName: keepNames.get(row.merged_into_id) ?? `Donor #${row.merged_into_id}`,
      originalDonorId: row.original_donor_id,
      originalName: row.donor_name,
      notes: transactionIds
        ? `Moved ${transactionIds.length} transaction(s).`
        : "Profile snapshot saved; linked record IDs were not captured for this older merge.",
      author: row.archived_by ? `Account #${row.archived_by}` : "",
      recoverable: row.can_restore,
      restoredAt: row.restored_at,
    };
  });
  const year = new Date().getFullYear();
  const mergedThisYear = history.filter((h) => new Date(h.mergedAt).getFullYear() === year).length;

  return {
    ok: true,
    data: {
      pairs,
      totalDonors: countRes.count ?? 0,
      mergedThisYear,
      history,
      historyError: historyRes.error?.message ?? null,
      scannedAt: new Date().toISOString(),
    },
  };
}

/** Loads one donor snapshot only when its archive entry is opened. */
export async function getArchivedDonorSnapshot(
  archiveId: number,
): Promise<Result<ArchivedDonorSnapshot>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("donor_profiles_archive")
    .select("snapshot")
    .eq("id", archiveId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!data?.snapshot) {
    return { ok: false, error: "This profile snapshot was not found in the archive." };
  }
  const donor = (data.snapshot.donor as Record<string, unknown> | undefined) ?? data.snapshot;
  return {
    ok: true,
    data: donor as unknown as ArchivedDonorSnapshot,
  };
}

/** "Keep separate": the pair is not flagged again. */
export async function dismissDuplicatePair(aId: number, bId: number): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("dismiss_duplicate_pair", { p_a: aId, p_b: bId });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/donor-care/duplicates");
  return { ok: true, data: undefined };
}

/** The database merge function archives the profile and moves related records atomically. */
export async function mergeDonors(keepId: number, discardId: number): Promise<Result<number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("merge_donors", {
    p_keep: keepId,
    p_discard: discardId,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/donor-care/duplicates");
  revalidatePath("/donor-retn/donors");
  return { ok: true, data: Number(data ?? 0) };
}

/** Calls the database restore function so profile and linked records return atomically. */
export async function restoreMergedDonor(archiveId: number): Promise<Result<number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("restore_merged_donor", { p_archive_id: archiveId });
  if (error) return { ok: false, error: error.message };
  const donorId = Number(data);
  if (!Number.isSafeInteger(donorId) || donorId <= 0) {
    return { ok: false, error: "The restore did not return a valid donor profile ID." };
  }
  revalidatePath("/donor-care/duplicates");
  revalidatePath("/donor-retn/donors");
  return { ok: true, data: donorId };
}
