"use server";

import { createClient } from "@/lib/supabase/server";
import { canWrite, isUserRole } from "@/lib/access";
import { isValidEmail } from "@/lib/proposals-data";
import { sendMail, type MailMode } from "@/lib/mail";
import { buildProposalPdf } from "@/lib/proposal-pdf";
import { SENDABLE_LETTER_SELECT, toSendableLetter } from "@/lib/thank-you-data";
import { thankYouFileName } from "@/lib/thank-you-letter";
import type { DeliveryPreferenceEnum } from "@/types";

export type SendThankYouInput = {
  letterId: number;
  // Only used when the letter's delivery is Email PDF (Softcopy).
  subject: string;
  body: string;
};

export type SendThankYouResult =
  | {
      ok: true;
      // The delivery saved on the letter (the screen does not choose it).
      delivery: DeliveryPreferenceEnum;
      // For email: how it was handled (see MAIL_MODE in src/lib/mail.ts) and where it went.
      mailMode: MailMode | null;
      deliveredTo: string | null;
    }
  | {
      ok: false;
      error: string;
      // Set only when the email went out but the letter could not be marked Sent,
      // so the screen can stop the officer from sending it a second time.
      emailAlreadySent?: true;
    };

// Dispatches a saved thank-you letter. For email it attaches the PDF and sends the message, and
// only when that works does it mark the letter Sent, finalize the transaction and add the history
// line through the send_thank_you_letter function. The role is checked here before any mail work
// (reading a letter is open to Division Head, so the database alone would only stop the final update).
export async function sendThankYouLetter(
  input: SendThankYouInput,
): Promise<SendThankYouResult> {
  if (
    !Number.isInteger(input.letterId) ||
    typeof input.subject !== "string" ||
    typeof input.body !== "string"
  ) {
    return { ok: false, error: "That request was not valid." };
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user)
    return { ok: false, error: "You are signed out. Sign in again." };

  // Only roles that may write in Donor Care can send. A missing role or account row is refused
  // here, because canWrite(null) would otherwise say yes.
  const { data: me } = await supabase
    .from("user_accounts")
    .select("user_role, email_address")
    .eq("auth_user_id", auth.user.id)
    .maybeSingle();
  const role = me?.user_role;
  if (!isUserRole(role) || !canWrite(role, "donor-care")) {
    return { ok: false, error: "Your role cannot send thank-you letters." };
  }

  const { data } = await supabase
    .from("thank_you_letters")
    .select(SENDABLE_LETTER_SELECT)
    .eq("id", input.letterId)
    .maybeSingle();
  const letter = data ? toSendableLetter(data) : null;
  if (!letter) return { ok: false, error: "That letter was not found." };
  if (letter.status !== "Generated") {
    return { ok: false, error: "That letter has already been sent." };
  }

  // The delivery is the one saved on the letter, because the letter text depends on it.
  const delivery = letter.delivery_preference;
  const isEmail = delivery === "Email PDF (Softcopy)";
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

  let mailMode: MailMode | null = null;
  let deliveredTo: string | null = null;

  if (isEmail) {
    const recipient = letter.donor.email_address?.trim() ?? "";
    if (!isValidEmail(recipient)) {
      return {
        ok: false,
        error:
          "This donor has no valid email address. Add one on the donor record, or go back and regenerate the letter with Postal Mail or Hand Delivered.",
      };
    }

    try {
      const pdf = await buildProposalPdf(letter.letter_text, "Receipt");
      const result = await sendMail({
        to: recipient,
        subject,
        text: body,
        // Replies go to the officer who sends, not to the shared sending account.
        replyTo: me?.email_address ?? undefined,
        attachments: [
          {
            filename: thankYouFileName(letter.donor.donor_name, letter.letter_date),
            content: pdf,
            contentType: "application/pdf",
          },
        ],
      });
      mailMode = result.mode;
      deliveredTo = result.deliveredTo;
    } catch (error) {
      console.error("Sending the thank-you email failed:", error);
      return {
        ok: false,
        error:
          "The email could not be sent, so the letter was not marked as sent. Try again.",
      };
    }
  }

  const { error } = await supabase.rpc("send_thank_you_letter", {
    p_letter_id: input.letterId,
    p_email_subject: isEmail ? subject : null,
    p_email_body: isEmail ? body : null,
  });
  if (error) {
    console.error("send_thank_you_letter failed:", error);
    if (isEmail) {
      return {
        ok: false,
        error:
          "The email was sent, but the letter could not be marked as sent. Tell the team before trying again.",
        emailAlreadySent: true,
      };
    }
    return { ok: false, error: "The letter could not be marked as sent." };
  }

  return { ok: true, delivery, mailMode, deliveredTo };
}
