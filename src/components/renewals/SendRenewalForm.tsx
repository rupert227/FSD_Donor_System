"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Paperclip, Send, TriangleAlert } from "lucide-react";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { formatPeso } from "@/lib/letter";
import type { MailMode } from "@/lib/mail";
import { isValidEmail } from "@/lib/proposals-data";
import { renewalFileName } from "@/lib/renewal-letter";
import { setPendingToast } from "@/lib/toast";
import { useUserRole } from "@/lib/use-user-role";
import type { DeliveryPreferenceEnum } from "@/types";
import type { SendableRenewal } from "@/types/renewal";
import { sendRenewal } from "@/app/donor-retn/renewals/send-renewal/actions";

const DELIVERY_OPTIONS: DeliveryPreferenceEnum[] = [
  "Email PDF (Softcopy)",
  "Postal Mail",
  "Hand Delivered",
];

const fieldClass =
  "border-dropdown-stroke rounded-dropdown bg-surface-white w-full border px-3 text-sm";
const secondaryButton =
  "border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50";

// Always shown in Manila time, so the server render and the browser render print the same text.
function formatSentAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  });
}

type Props = {
  renewal: SendableRenewal;
  // The starting email, built on the server. The officer can change all of it.
  template: { subject: string; body: string };
  // Nothing is really delivered unless this is "send".
  mailMode: MailMode;
};

export function SendRenewalForm({ renewal, template, mailMode }: Props) {
  const router = useRouter();
  const { canWriteModule, isLoading: roleLoading } = useUserRole();
  // Until the role has loaded we cannot tell, so nobody is offered the controls yet.
  const canSend = !roleLoading && canWriteModule("donor-retn");

  const [delivery, setDelivery] = useState<DeliveryPreferenceEnum>(
    "Email PDF (Softcopy)",
  );
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the email went out but the renewal was not marked Sent: sending again would
  // email the donor twice, so the controls stay locked.
  const [emailSent, setEmailSent] = useState(false);

  const donor = renewal.donor;
  const alreadySent = renewal.status === "Sent";
  const showControls = !alreadySent && canSend;
  const isEmail = delivery === "Email PDF (Softcopy)";
  // Same check the server runs before sending, so the screen never offers a send that will fail.
  const hasEmail = isValidEmail(donor.email_address);
  const fileName = renewalFileName(donor.donor_name, renewal.letter_date);
  const realDelivery = mailMode === "send";

  const details: [string, string][] = [
    ["Donor", donor.donor_name],
    ["Contact", donor.primary_contact_person],
    ["Email", donor.email_address || "No email on record"],
    ["Address", donor.delivery_address],
    ["Campaign", donor.target_campaign],
    ["Assigned officer", donor.assigned_officer],
    [
      "Renewal amount",
      renewal.renewal_amount === null
        ? "Not set"
        : formatPeso(renewal.renewal_amount),
    ],
  ];

  async function handleSend() {
    setSending(true);
    setError(null);
    let result: Awaited<ReturnType<typeof sendRenewal>>;
    try {
      result = await sendRenewal({
        renewalId: renewal.id,
        delivery,
        subject,
        body,
      });
    } catch {
      setSending(false);
      setConfirming(false);
      setError(
        "The renewal could not be sent. Check your connection and try again.",
      );
      return;
    }
    if (!result.ok) {
      setSending(false);
      setConfirming(false);
      setError(result.error);
      if (result.emailAlreadySent) setEmailSent(true);
      return;
    }
    // Stay in the "sending" state on success so the button cannot be pressed twice
    // while the page changes.
    const name = donor.donor_name;
    const message =
      result.mailMode && result.mailMode !== "send"
        ? `Renewal for ${name} marked as sent (test mode: no email reached the donor).`
        : result.delivery === "Email PDF (Softcopy)"
          ? `Renewal emailed to ${name}.`
          : `Renewal for ${name} recorded as sent by ${result.delivery.toLowerCase()}.`;
    setPendingToast({ title: "Renewal Sent", message, type: "success" });
    router.push("/donor-retn/renewals");
  }

  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
      {/* Left card: donor, dispatch status, delivery and email */}
      <div className="border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
        <div className="space-y-4 px-5 py-4">
          <dl className="grid grid-cols-1 gap-y-3">
            {details.map(([label, value]) => (
              <div key={label}>
                <dt className="text-text-secondary text-[13px] font-medium">
                  {label}
                </dt>
                <dd className="text-sm break-words">{value}</dd>
              </div>
            ))}
          </dl>

          <div
            role="status"
            className="border-border-soft rounded-[6px] border bg-white px-3 py-2.5 text-sm"
          >
            <p className="text-text-secondary text-[13px] font-medium">
              Dispatch status
            </p>
            {alreadySent ? (
              <>
                <p className="mt-1 font-medium">
                  Sent
                  {renewal.dispatched_at
                    ? ` on ${formatSentAt(renewal.dispatched_at)}`
                    : ""}
                  {renewal.delivery_preference
                    ? ` via ${renewal.delivery_preference}`
                    : ""}
                </p>
                {renewal.email_subject && (
                  <p className="mt-2 text-[13px]">
                    <span className="font-medium">Subject:</span>{" "}
                    {renewal.email_subject}
                  </p>
                )}
                {renewal.email_body && (
                  <p className="mt-1 text-[13px] whitespace-pre-line">
                    {renewal.email_body}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 font-medium">Not yet sent</p>
            )}
          </div>

          {!alreadySent && !roleLoading && !canSend && (
            <p
              role="note"
              className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
            >
              You can review this renewal, but your role cannot send it.
            </p>
          )}

          {showControls && (
            <>
              <div className="flex flex-col gap-2">
                <label htmlFor="delivery" className="text-[13px] font-medium">
                  Delivery
                </label>
                <select
                  id="delivery"
                  value={delivery}
                  onChange={(e) => {
                    setDelivery(e.target.value as DeliveryPreferenceEnum);
                    setConfirming(false);
                  }}
                  disabled={emailSent}
                  className={`${fieldClass} h-9 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  {DELIVERY_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              {isEmail ? (
                <>
                  {!hasEmail && (
                    <p
                      role="alert"
                      className="border-border-warning bg-surface-amber text-text-warning flex gap-2 rounded-[6px] border px-3 py-2 text-[13px]"
                    >
                      <TriangleAlert
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      This donor has no valid email address. Add one on the
                      donor record, or choose another delivery option.
                    </p>
                  )}
                  {!realDelivery && (
                    <p
                      role="note"
                      className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
                    >
                      Test mode: the email is built but not delivered to the
                      donor.
                    </p>
                  )}
                  <div className="flex flex-col gap-2">
                    <label
                      htmlFor="subject"
                      className="text-[13px] font-medium"
                    >
                      Subject
                    </label>
                    <input
                      id="subject"
                      type="text"
                      value={subject}
                      maxLength={200}
                      onChange={(e) => setSubject(e.target.value)}
                      className={`${fieldClass} h-9`}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <label
                      htmlFor="message"
                      className="text-[13px] font-medium"
                    >
                      Message
                    </label>
                    <textarea
                      id="message"
                      rows={12}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      className={`${fieldClass} resize-y py-2 leading-relaxed`}
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSubject(template.subject);
                          setBody(template.body);
                        }}
                        className={secondaryButton}
                      >
                        Reset to template
                      </button>
                      <button
                        type="button"
                        onClick={() => setBody("")}
                        className={secondaryButton}
                      >
                        Clear message
                      </button>
                    </div>
                  </div>
                  <p className="text-text-secondary flex items-center gap-2 text-[13px]">
                    <Paperclip className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      Attached: <span className="font-medium">{fileName}</span>
                    </span>
                  </p>
                </>
              ) : (
                <p className="text-text-secondary text-[13px]">
                  Nothing is emailed. This records the renewal as sent by{" "}
                  {delivery.toLowerCase()}.
                </p>
              )}
            </>
          )}
        </div>

        {showControls && (
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            {error && (
              <p role="alert" className="text-brand-danger text-[13px]">
                {error}
              </p>
            )}
            {confirming && (
              <p role="alert" className="text-[13px]">
                {isEmail
                  ? `Send this email with the PDF to ${donor.email_address}? This cannot be undone.`
                  : `Mark this renewal as sent by ${delivery.toLowerCase()}? This cannot be undone.`}
              </p>
            )}
            <div className="flex justify-end gap-2">
              {confirming ? (
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={sending}
                  className={secondaryButton}
                >
                  Back
                </button>
              ) : (
                <Link
                  href="/donor-retn/renewals"
                  className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
                >
                  Cancel
                </Link>
              )}
              <button
                type="button"
                disabled={sending || emailSent || (isEmail && !hasEmail)}
                onClick={() =>
                  confirming ? handleSend() : setConfirming(true)
                }
                className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send className="size-4" aria-hidden="true" />
                {sending
                  ? "Sending..."
                  : confirming
                    ? "Confirm and send"
                    : "Send renewal"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right card: the saved letter, as it was generated */}
      <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border">
        <LetterPreview text={renewal.letter_text} />
      </div>
    </div>
  );
}
