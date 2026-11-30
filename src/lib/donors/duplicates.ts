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

export interface MergeRecord {
  id: number;
  mergedAt: string;
  keepId: number;
  keepName: string;
  notes: string;
  author: string;
}

export interface DuplicatesData {
  pairs: DuplicatePair[];
  totalDonors: number;
  mergedThisYear: number;
  history: MergeRecord[];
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

interface HistoryRow {
  id: number;
  merged_at: string;
  keep_id: number;
  keep_name: string;
  notes: string;
  author: string | null;
}

/** Runs the scan and loads everything the Duplicates page shows. */
export async function getDuplicates(): Promise<Result<DuplicatesData>> {
  const supabase = await createClient();

  const [scan, countRes, historyRes] = await Promise.all([
    supabase.rpc("find_duplicate_donors"),
    supabase.from("donor_profiles").select("id", { count: "exact", head: true }),
    supabase.rpc("donor_merge_history"),
  ]);
  if (scan.error) return { ok: false, error: scan.error.message };
  if (countRes.error) return { ok: false, error: countRes.error.message };
  if (historyRes.error) return { ok: false, error: historyRes.error.message };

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

  const history: MergeRecord[] = ((historyRes.data ?? []) as HistoryRow[]).map((h) => ({
    id: h.id,
    mergedAt: h.merged_at,
    keepId: h.keep_id,
    keepName: h.keep_name,
    notes: h.notes,
    author: h.author ?? "",
  }));
  const year = new Date().getFullYear();
  const mergedThisYear = history.filter((h) => new Date(h.mergedAt).getFullYear() === year).length;

  return {
    ok: true,
    data: {
      pairs,
      totalDonors: countRes.count ?? 0,
      mergedThisYear,
      history,
      scannedAt: new Date().toISOString(),
    },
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

/** Moves the discarded profile's records to the kept one, then deletes it. */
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
