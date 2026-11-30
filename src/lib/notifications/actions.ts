"use server";

import { createClient } from "@/lib/supabase/server";

export type NotificationModule = "Donor Conversion" | "Donor Retention" | "Donor Care";

export type NotificationType =
  | "assignment"
  | "care_notice"
  | "receipt"
  | "proposal"
  | "followup_due"
  | "overdue"
  | "lapsed"
  | "recommitted"
  | "treasury"
  | "prospect";

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  module: NotificationModule;
  type: NotificationType;
  isAlert: boolean;
  read: boolean;
  linkUrl: string | null;
  createdAt: string;
}

// How many recent notifications the pane shows.
const LIMIT = 60;

/**
 * The signed-in user's notifications, newest first. Uses only the user's own
 * session: the database (RLS) returns just the rows addressed to them.
 * Creates any reminders that have come due (follow-ups, proposals, stuck
 * transactions) before reading, so they appear without a scheduler.
 */
export async function getMyNotifications(): Promise<NotificationItem[]> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) return [];

  const { error: reminderError } = await supabase.rpc("generate_notification_reminders");
  if (reminderError) {
    console.error("Could not generate reminders:", reminderError.message);
  }

  const { data, error } = await supabase
    .from("notifications")
    .select("id, title, message, module, type, is_alert, is_read, link_url, created_at")
    .order("created_at", { ascending: false })
    .limit(LIMIT);

  if (error || !data) {
    console.error("Could not load notifications:", error?.message);
    return [];
  }

  return data.map((n) => ({
    id: String(n.id),
    title: n.title,
    message: n.message,
    module: n.module as NotificationModule,
    type: n.type as NotificationType,
    isAlert: Boolean(n.is_alert),
    read: Boolean(n.is_read),
    linkUrl: n.link_url ?? null,
    createdAt: n.created_at,
  }));
}

/** Marks one of the user's notifications read. */
export async function markNotificationRead(id: string): Promise<boolean> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", Number(id));
  return !error;
}

/** Marks all of the user's notifications read (RLS limits it to their own). */
export async function markAllNotificationsRead(): Promise<boolean> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("is_read", false);
  return !error;
}
