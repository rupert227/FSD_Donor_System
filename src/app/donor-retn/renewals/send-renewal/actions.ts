"use server";

import { createClient } from "@/lib/supabase/server";
import { canWrite, isUserRole } from "@/lib/access";
import { isValidEmail } from "@/lib/proposals-data";
import { sendMail, type MailMode } from "@/lib/mail";
import { buildProposalPdf } from "@/lib/proposal-pdf";
import { renewalFileName } from "@/lib/renewal-letter";
import type { DeliveryPreferenceEnum } from "@/types";

const DELIVERY_OPTIONS: DeliveryPreferenceEnum[] = [
  "Email PDF (Softcopy)",
  "Postal Mail",
  "Hand Delivered",
];

export type SendRenewalInput = {
  renewalId: number;
  delivery: DeliveryPreferenceEnum;
  // Only used for Email PDF (Softcopy).
  subject: string;
  body: string;
};

export type SendRenewalResult =
  | {
      ok: true;
      delivery: DeliveryPreferenceEnum;
      // For email: how it was handled (see MAIL_MODE in src/lib/mail.ts) and where it went.
      mailMode: MailMode | null;
      deliveredTo: string | null;
    }
  | {
      ok: false;
      error: string;
      // Set only when the email went out but the renewal could not be marked Sent,
      // so the screen can stop the officer from sending it a second time.
      emailAlreadySent?: true;
    };

type RenewalRow = {
  id: number;
  status: "Generated" | "Sent";
  letter_text: string;
  letter_date: string;
  donor_profiles: { donor_name: string; email_address: string | null };
};

// Dispatches a saved renewal. For email it attaches the PDF and sends the message, and only
// when that works does it mark the renewal Sent (and add the history line) through the
// send_renewal function. The role is checked here before any mail work (reading a renewal is
// open to every signed-in role, so the database alone would only stop the final update).
export async function sendRenewal(
  input: SendRenewalInput,
): Promise<SendRenewalResult> {
  if (
    !Number.isInteger(input.renewalId) ||
    !DELIVERY_OPTIONS.includes(input.delivery) ||
    typeof input.subject !== "string" ||
    typeof input.body !== "string"
  ) {
    return { ok: false, error: "That request was not valid." };
  }
  const isEmail = input.delivery === "Email PDF (Softcopy)";
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (isEmail && (!subject || !body)) {
    return { ok: false, error: "Enter a subject and a message for the email." };
  }
  if (isEmail && subject.length > 200) {
    return {
      ok: false,
      error: "The subject is too long (200 characters at most).",
    };
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user)
    return { ok: false, error: "You are signed out. Sign in again." };

  // Only roles that may write in Donor Retention can send. A missing role or account row is
  // refused here, because canWrite(null) would otherwise say yes.
  const { data: me } = await supabase
    .from("user_accounts")
    .select("user_role")
    .eq("auth_user_id", auth.user.id)
    .maybeSingle();
  const role = me?.user_role;
  if (!isUserRole(role) || !canWrite(role, "donor-retn")) {
    return { ok: false, error: "Your role cannot send renewals." };
  }

  const { data } = await supabase
    .from("renewals")
    .select(
      "id, status, letter_text, letter_date, donor_profiles ( donor_name, email_address )",
    )
    .eq("id", input.renewalId)
    .maybeSingle();
  const renewal = data as unknown as RenewalRow | null;
  if (!renewal) return { ok: false, error: "That renewal was not found." };
  if (renewal.status !== "Generated") {
    return { ok: false, error: "That renewal has already been sent." };
  }

  let mailMode: MailMode | null = null;
  let deliveredTo: string | null = null;

  if (isEmail) {
    const recipient = renewal.donor_profiles.email_address?.trim() ?? "";
    if (!isValidEmail(recipient)) {
      return {
        ok: false,
        error:
          "This donor has no valid email address. Add one on the donor record, or choose another delivery option.",
      };
    }

    // Replies go to the officer who sends, not to the shared sending account.
    const { data: account } = await supabase
      .from("user_accounts")
      .select("email_address")
      .eq("auth_user_id", auth.user.id)
      .maybeSingle();

    try {
      const pdf = await buildProposalPdf(renewal.letter_text, "Renewal");
      const result = await sendMail({
        to: recipient,
        subject,
        text: body,
        replyTo: account?.email_address ?? undefined,
        attachments: [
          {
            filename: renewalFileName(
              renewal.donor_profiles.donor_name,
              renewal.letter_date,
            ),
            content: pdf,
            contentType: "application/pdf",
          },
        ],
      });
      mailMode = result.mode;
      deliveredTo = result.deliveredTo;
    } catch (error) {
      console.error("Sending the renewal email failed:", error);
      return {
        ok: false,
        error:
          "The email could not be sent, so the renewal was not marked as sent. Try again.",
      };
    }
  }

  const { error } = await supabase.rpc("send_renewal", {
    p_renewal_id: input.renewalId,
    p_delivery: input.delivery,
    p_email_subject: isEmail ? subject : null,
    p_email_body: isEmail ? body : null,
  });
  if (error) {
    console.error("send_renewal failed:", error);
    if (isEmail) {
      return {
        ok: false,
        error:
          "The email was sent, but the renewal could not be marked as sent. Tell the team before trying again.",
        emailAlreadySent: true,
      };
    }
    return { ok: false, error: "The renewal could not be marked as sent." };
  }

  return { ok: true, delivery: input.delivery, mailMode, deliveredTo };
}
