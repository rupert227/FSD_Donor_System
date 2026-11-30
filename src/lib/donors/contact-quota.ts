"use server";

import { createClient } from "@/lib/supabase/server";

// The retention team's daily outreach quota (Clarisse Cariaga, 07-08 interview:
// "a strict quota of 126 contacts daily"). The week target counts Mon-Fri.
const DAILY_QUOTA = 126;
const WORKING_DAYS = 5;

export interface ContactQuota {
  today: number;
  week: number;
  dailyTarget: number;
  weeklyTarget: number;
}

// Midnight in Manila (UTC+8, no daylight saving) for a YYYY-MM-DD date, as an ISO instant
function manilaMidnight(ymd: string): string {
  return new Date(`${ymd}T00:00:00+08:00`).toISOString();
}

function manilaDates() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  const monday = new Date(Date.UTC(y, m - 1, d - ((dow + 6) % 7)));
  return { today, monday: monday.toISOString().slice(0, 10) };
}

/**
 * Outreach logged by the retention team today and this week (Monday onward).
 * Every entry in a donor's outreach history counts, whether or not the donor replied;
 * merge notes written by the Duplicates page do not.
 */
export async function getContactQuota(): Promise<ContactQuota | null> {
  const supabase = await createClient();
  const { today, monday } = manilaDates();
  const now = new Date().toISOString();

  const count = (from: string) =>
    supabase
      .from("donor_outreach_activities")
      .select("id", { count: "exact", head: true })
      .gte("created_at", manilaMidnight(from))
      .lte("created_at", now)
      .not("notes", "like", "Merged duplicate profile %");

  const [day, week] = await Promise.all([count(today), count(monday)]);
  if (day.error || week.error) return null;

  return {
    today: day.count ?? 0,
    week: week.count ?? 0,
    dailyTarget: DAILY_QUOTA,
    weeklyTarget: DAILY_QUOTA * WORKING_DAYS,
  };
}
