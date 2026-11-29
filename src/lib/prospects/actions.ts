"use server";

import { revalidatePath } from "next/cache";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import type { LeadDetail } from "@supabase/seeds/prospects-seed";
import type { PipelineStatusEnum } from "@/types";

/**
 * The signed-in user's Supabase client. There is no admin fallback: without a
 * session the database's access rules (RLS) apply and nothing is read or written.
 */
async function getSupabase() {
  return createServerSupabase();
}

const DONOR_TYPES = ["corporate", "individual", "community", "international"];
const LEAD_SOURCES = ["Research", "Booths", "Direct Call", "Referral", "Walk-in"];
const CAMPAIGNS = [
  "Health and Disaster Relief",
  "Youth Servant Leadership",
  "In-Kind Social Enterprise",
  "At-Risk Restorative Justice",
  "Institute for Stewardship",
];

/**
 * A secured prospect already has a donor account in Donor Retention, so its
 * stage can't be moved back.
 */
function securedLockError(
  current: string | null | undefined,
  next: string,
): string | null {
  return current === "Secured Donor" && next !== "Secured Donor"
    ? "This prospect is already a secured donor, so its stage can't be changed."
    : null;
}

/** The same checks for Add and Edit, so a blank dropdown never reaches the database. */
function validateProspect(input: {
  prospectName: string;
  donorType: string;
  leadSource: string;
  contactPerson: string;
  phone: string;
  targetCampaign: string;
  targetAmount: string | number;
  assignedOfficer?: string;
}): string | null {
  const missing =
    !input.prospectName?.trim() ||
    !DONOR_TYPES.includes((input.donorType || "").toLowerCase()) ||
    !LEAD_SOURCES.includes(input.leadSource) ||
    !input.contactPerson?.trim() ||
    !input.phone?.trim() ||
    !CAMPAIGNS.includes(input.targetCampaign) ||
    String(input.targetAmount ?? "").trim() === "" ||
    !input.assignedOfficer?.trim();
  if (missing) return "Fill in all fields marked with *.";
  if (!(Number(input.targetAmount) > 0)) return "Target amount must be more than 0.";
  return null;
}

function mapDbToLeadDetail(row: Record<string, any>): LeadDetail {
  return {
    id: Number(row.id),
    month: row.month ?? null,
    status: row.status ?? "Active",
    prospect_name: row.prospect_name,
    donor_type: (row.donor_type || "corporate").toLowerCase() as any,
    lead_source: row.lead_source_origin || row.lead_source || "Research",
    lead_source_origin: row.lead_source_origin || row.lead_source || "Research",
    primary_contact_person: row.primary_contact_person || "",
    title_designation: row.title_designation || "",
    email_address: row.email_address ?? null,
    phone_number: row.phone_number || "",
    street_address: row.street_address || "",
    city_province: row.city_province || "",
    target_campaign: row.target_campaign,
    target_amount: Number(row.target_amount) || 0,
    pipeline_status: row.pipeline_status,
    probability: String(row.probability_score ?? 20) as any,
    probability_score: Number(row.probability_score ?? 20),
    assigned_officer: row.assigned_officer || "",
    action_plan: row.next_step_action_plan || "",
    next_step_action_plan: row.next_step_action_plan || "",
    target_followup_date: row.target_followup_date ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Fetch all prospects from Supabase `lead_prospects`.
 * Returns an empty array if no records exist or query fails.
 */
export async function getProspects(): Promise<LeadDetail[]> {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("lead_prospects")
      .select("*")
      .order("id", { ascending: true });

    if (error || !data) {
      console.warn("Failed to fetch lead_prospects from Supabase:", error?.message);
      return [];
    }

    return data.map(mapDbToLeadDetail);
  } catch (err) {
    console.error("Error fetching prospects:", err);
    return [];
  }
}

/**
 * Fetch a single prospect by ID from Supabase `lead_prospects`.
 * Returns null if not found or query fails.
 */
export async function getProspectById(id: number | string): Promise<LeadDetail | null> {
  const numericId = Number(id);
  if (isNaN(numericId)) return null;
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("lead_prospects")
      .select("*")
      .eq("id", numericId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return mapDbToLeadDetail(data);
  } catch (err) {
    console.error("Error fetching prospect by ID:", err);
    return null;
  }
}

export interface CreateProspectInput {
  prospectName: string;
  donorType: string;
  leadSource: string;
  contactPerson: string;
  designation?: string;
  email?: string;
  phone: string;
  streetAddress?: string;
  cityProvince?: string;
  targetCampaign: string;
  targetAmount: string | number;
  pipelineStatus?: PipelineStatusEnum;
  probability?: string | number;
  assignedOfficer?: string;
  followupDate?: string;
  actionPlan?: string;
}

/**
 * Create a new prospect in `lead_prospects` (the database notifies the assigned officer).
 */
export async function createProspect(input: CreateProspectInput): Promise<{
  success: boolean;
  data?: LeadDetail;
  error?: string;
}> {
  const invalid = validateProspect(input);
  if (invalid) return { success: false, error: invalid };
  try {
    const supabase = await getSupabase();

    // The officer link (used by the proposal letter), kept in step with the name.
    const { data: officerProfile } = await supabase
      .from("officer_profiles")
      .select("id")
      .eq("full_name", input.assignedOfficer)
      .maybeSingle();

    const rawDonorType = input.donorType.toLowerCase();
    const titleDonorType = rawDonorType.charAt(0).toUpperCase() + rawDonorType.slice(1);

    const payload = {
      prospect_name: input.prospectName.trim(),
      donor_type: titleDonorType,
      lead_source_origin: input.leadSource,
      primary_contact_person: input.contactPerson.trim(),
      title_designation: input.designation?.trim() || null,
      email_address: input.email?.trim() || null,
      phone_number: input.phone.trim(),
      street_address: input.streetAddress?.trim() || null,
      city_province: input.cityProvince?.trim() || null,
      target_campaign: input.targetCampaign,
      target_amount: Number(input.targetAmount) || 0,
      pipeline_status: input.pipelineStatus || "New Lead",
      probability_score: Number(input.probability) || 20,
      assigned_officer: input.assignedOfficer,
      assigned_officer_id: officerProfile?.id ?? null,
      target_followup_date: input.followupDate || null,
      next_step_action_plan: input.actionPlan?.trim() || null,
    };

    let { data, error } = await supabase
      .from("lead_prospects")
      .insert(payload)
      .select()
      .single();

    if (error && error.message.includes("donor_type_enum")) {
      payload.donor_type = rawDonorType;
      const retry = await supabase
        .from("lead_prospects")
        .insert(payload)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      console.error("Error inserting prospect:", error);
      return { success: false, error: error?.message || "Failed to insert" };
    }

    // The first History entry: the stage the prospect starts at
    const { error: historyError } = await supabase.from("lead_outreach_activities").insert({
      prospect_id: data.id,
      status: payload.pipeline_status,
      followup_date: payload.target_followup_date,
      notes: payload.next_step_action_plan ?? "",
    });
    if (historyError) {
      console.error("Error recording the first history entry:", historyError);
    }

    revalidatePath("/donor-conv/prospects");
    revalidatePath("/donor-conv/prospects/pipeline-board");

    return { success: true, data: mapDbToLeadDetail(data) };
  } catch (err: any) {
    console.error("Error creating prospect:", err);
    return { success: false, error: err.message || "Failed to create prospect" };
  }
}

export interface UpdateProspectInput {
  prospectName: string;
  donorType: string;
  leadSource: string;
  contactPerson: string;
  designation?: string;
  email?: string;
  phone: string;
  streetAddress?: string;
  cityProvince?: string;
  targetCampaign: string;
  targetAmount: string | number;
  pipelineStatus: PipelineStatusEnum;
  probability: string | number;
  assignedOfficer: string;
  followupDate?: string;
  actionPlan?: string;
}

/**
 * Update an existing prospect profile in `lead_prospects`.
 */
export async function updateProspect(
  id: number | string,
  input: UpdateProspectInput
): Promise<{ success: boolean; error?: string }> {
  const numericId = Number(id);
  const invalid = validateProspect(input);
  if (invalid) return { success: false, error: invalid };
  try {
    const supabase = await getSupabase();

    // Keep the officer link (used by the proposal letter) in step with the name.
    const { data: officerProfile } = await supabase
      .from("officer_profiles")
      .select("id")
      .eq("full_name", input.assignedOfficer)
      .maybeSingle();

    const rawDonorType = input.donorType.toLowerCase();
    const titleDonorType = rawDonorType.charAt(0).toUpperCase() + rawDonorType.slice(1);

    const payload = {
      prospect_name: input.prospectName.trim(),
      donor_type: titleDonorType,
      lead_source_origin: input.leadSource,
      primary_contact_person: input.contactPerson.trim(),
      title_designation: input.designation?.trim() || null,
      email_address: input.email?.trim() || null,
      phone_number: input.phone.trim(),
      street_address: input.streetAddress?.trim() || null,
      city_province: input.cityProvince?.trim() || null,
      target_campaign: input.targetCampaign,
      target_amount: Number(input.targetAmount) || 0,
      pipeline_status: input.pipelineStatus,
      probability_score: Number(input.probability) || 20,
      assigned_officer: input.assignedOfficer,
      assigned_officer_id: officerProfile?.id ?? null,
      target_followup_date: input.followupDate || null,
      next_step_action_plan: input.actionPlan?.trim() || null,
    };

    // Fetch current state to check if stage or action plan changed
    const { data: existingLead } = await supabase
      .from("lead_prospects")
      .select("pipeline_status, next_step_action_plan, target_followup_date")
      .eq("id", numericId)
      .maybeSingle();

    const locked = securedLockError(existingLead?.pipeline_status, input.pipelineStatus);
    if (locked) return { success: false, error: locked };

    let { error } = await supabase
      .from("lead_prospects")
      .update(payload)
      .eq("id", numericId);

    if (error && error.message.includes("donor_type_enum")) {
      payload.donor_type = rawDonorType;
      const retry = await supabase
        .from("lead_prospects")
        .update(payload)
        .eq("id", numericId);
      error = retry.error;
    }

    if (error) {
      console.error("Error updating prospect:", error);
      return { success: false, error: error.message };
    }

    // Auto-record in lead_outreach_activities when status changes or new action plan is set
    if (existingLead && existingLead.pipeline_status !== input.pipelineStatus) {
      const { error: historyError } = await supabase.from("lead_outreach_activities").insert({
        prospect_id: numericId,
        status: input.pipelineStatus,
        followup_date: input.followupDate || null,
        notes: input.actionPlan?.trim() || "",
      });
      if (historyError) {
        console.error("Error recording stage change:", historyError);
        return {
          success: false,
          error: `The profile was saved, but the History entry wasn't: ${historyError.message}`,
        };
      }
    }

    revalidatePath("/donor-conv/prospects");
    revalidatePath("/donor-conv/prospects/pipeline-board");
    revalidatePath(`/donor-conv/prospects/edit-prospect`);

    return { success: true };
  } catch (err: any) {
    console.error("Error updating prospect:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Update only the pipeline status of a prospect (e.g. from Pipeline Board drag-and-drop).
 */
export async function updateProspectStage(
  id: number | string,
  targetStage: PipelineStatusEnum
): Promise<{ success: boolean; error?: string }> {
  const numericId = Number(id);
  try {
    const supabase = await getSupabase();
    const { data: current } = await supabase
      .from("lead_prospects")
      .select("pipeline_status")
      .eq("id", numericId)
      .maybeSingle();
    const locked = securedLockError(current?.pipeline_status, targetStage);
    if (locked) return { success: false, error: locked };

    const { error } = await supabase
      .from("lead_prospects")
      .update({ pipeline_status: targetStage })
      .eq("id", numericId);

    if (error) {
      console.error("Error updating prospect stage:", error);
      return { success: false, error: error.message };
    }

    // Auto-log stage transition in lead_outreach_activities
    const { error: historyError } = await supabase.from("lead_outreach_activities").insert({
      prospect_id: numericId,
      status: targetStage,
      notes: "",
    });
    if (historyError) {
      console.error("Error recording stage change:", historyError);
      return {
        success: false,
        error: `The stage was saved, but the History entry wasn't: ${historyError.message}`,
      };
    }

    revalidatePath("/donor-conv/prospects");
    revalidatePath("/donor-conv/prospects/pipeline-board");

    return { success: true };
  } catch (err: any) {
    console.error("Error updating prospect stage:", err);
    return { success: false, error: err.message };
  }
}

export interface OutreachActivityItem {
  id: string | number;
  dateTime: string;
  status: PipelineStatusEnum;
  followupDate?: string;
  notes: string;
}

/**
 * Record a new touchpoint in `lead_outreach_activities` and update the prospect's status and next step.
 */
export async function recordOutreachActivity(
  prospectId: number | string,
  activity: {
    status: PipelineStatusEnum;
    followupDate?: string;
    notes: string;
    probabilityTier?: number | string;
  }
): Promise<{ success: boolean; error?: string }> {
  const numericId = Number(prospectId);
  if (!activity.notes.trim()) {
    return { success: false, error: "Enter the outreach notes." };
  }
  try {
    const supabase = await getSupabase();

    const { data: current } = await supabase
      .from("lead_prospects")
      .select("pipeline_status")
      .eq("id", numericId)
      .maybeSingle();
    if (!current) return { success: false, error: "That prospect was not found." };
    const locked = securedLockError(current.pipeline_status, activity.status);
    if (locked) return { success: false, error: locked };

    // 1. Insert into lead_outreach_activities
    const { error: actError } = await supabase
      .from("lead_outreach_activities")
      .insert({
        prospect_id: numericId,
        status: activity.status,
        followup_date: activity.followupDate || null,
        notes: activity.notes.trim(),
      });

    if (actError) {
      console.error("Error inserting outreach activity:", actError);
      return { success: false, error: actError.message };
    }

    // 2. Update prospect's latest touchpoint snapshot
    const prospectUpdates: Record<string, any> = {
      pipeline_status: activity.status,
      target_followup_date: activity.followupDate || null,
      next_step_action_plan: activity.notes.trim(),
    };

    if (activity.probabilityTier) {
      prospectUpdates.probability_score = Number(activity.probabilityTier);
    }

    const { error: updateError } = await supabase
      .from("lead_prospects")
      .update(prospectUpdates)
      .eq("id", numericId);

    if (updateError) {
      console.error("Error updating prospect after outreach:", updateError);
      return {
        success: false,
        error: `The outreach was logged, but the prospect wasn't updated: ${updateError.message}`,
      };
    }

    revalidatePath("/donor-conv/prospects");
    revalidatePath("/donor-conv/prospects/pipeline-board");
    revalidatePath(`/donor-conv/prospects/edit-prospect`);

    return { success: true };
  } catch (err: any) {
    console.error("Error recording outreach activity:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Fetch outreach activities history for a prospect.
 */
export async function getOutreachActivities(
  prospectId: number | string
): Promise<OutreachActivityItem[]> {
  const numericId = Number(prospectId);
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("lead_outreach_activities")
      .select("*")
      .eq("prospect_id", numericId)
      .order("created_at", { ascending: false });

    if (error || !data) {
      return [];
    }

    return data.map((item) => {
      const dt = new Date(item.created_at);
      const formattedDateTime = dt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }) + ", " + dt.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });

      return {
        id: item.id,
        dateTime: formattedDateTime,
        status: item.status,
        followupDate: item.followup_date || undefined,
        notes: item.notes,
      };
    });
  } catch (err) {
    console.error("Error fetching outreach activities:", err);
    return [];
  }
}

export interface ProposalRecord {
  id: number;
  prospect_id: number;
  template_id: string;
  letter_date: string;
  signatory_name: string;
  signatory_title: string | null;
  letter_text: string;
  status: "Generated" | "Sent";
  delivery_preference: string | null;
  dispatched_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Fetch prospect IDs that have an existing proposal in `proposals`.
 */
export async function getBuiltProposalProspectIds(): Promise<number[]> {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("proposals")
      .select("prospect_id");

    if (error || !data) {
      return [];
    }

    return Array.from(new Set(data.map((r) => Number(r.prospect_id)).filter(Boolean)));
  } catch (err) {
    console.error("Error fetching proposals:", err);
    return [];
  }
}

/**
 * Fetch the latest proposal record for a prospect.
 */
export async function getProposalForProspect(
  prospectId: number | string
): Promise<ProposalRecord | null> {
  const numericId = Number(prospectId);
  if (isNaN(numericId)) return null;
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("proposals")
      .select("*")
      .eq("prospect_id", numericId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) return null;
    return data as ProposalRecord;
  } catch (err) {
    console.error("Error fetching proposal for prospect:", err);
    return null;
  }
}

/**
 * Save or update a proposal in `proposals` with status 'Generated'.
 */
export async function saveGeneratedProposal(input: {
  prospectId: number | string;
  templateId: string;
  letterDate: string;
  signatoryName: string;
  signatoryTitle?: string | null;
  letterText: string;
}): Promise<{ success: boolean; data?: ProposalRecord; error?: string }> {
  const numericId = Number(input.prospectId);
  try {
    const supabase = await getSupabase();
    const payload = {
      prospect_id: numericId,
      template_id: input.templateId,
      letter_date: input.letterDate,
      signatory_name: input.signatoryName,
      signatory_title: input.signatoryTitle || null,
      letter_text: input.letterText,
      status: "Generated" as const,
      updated_at: new Date().toISOString(),
    };

    const { data: existing } = await supabase
      .from("proposals")
      .select("id")
      .eq("prospect_id", numericId)
      .maybeSingle();

    let result;
    if (existing?.id) {
      result = await supabase
        .from("proposals")
        .update(payload)
        .eq("id", existing.id)
        .select()
        .single();
    } else {
      result = await supabase
        .from("proposals")
        .insert(payload)
        .select()
        .single();
    }

    if (result.error) {
      console.error("Error saving proposal:", result.error);
      return { success: false, error: result.error.message };
    }

    revalidatePath("/donor-conv/proposals");
    revalidatePath("/donor-conv/prospects");
    revalidatePath("/donor-conv/prospects/pipeline-board");
    revalidatePath("/donor-conv/prospects/edit-prospect");

    return { success: true, data: result.data as ProposalRecord };
  } catch (err: any) {
    console.error("Error saving generated proposal:", err);
    return { success: false, error: err.message };
  }
}
