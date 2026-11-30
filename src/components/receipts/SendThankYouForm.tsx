"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, FileText, Paperclip, Send, TriangleAlert } from "lucide-react";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { formatPeso } from "@/lib/letter";
import type { MailMode } from "@/lib/mail";
import { isValidEmail } from "@/lib/proposals-data";
import { thankYouFileName } from "@/lib/thank-you-letter";
import { setPendingToast } from "@/lib/toast";
import { useUserRole } from "@/lib/use-user-role";
import type { SendableLetter } from "@/types/thank-you";
import { sendThankYouLetter } from "@/app/donor-care/receipts/send-receipt/actions";

const fieldClass =
  "border-dropdown-stroke rounded-dropdown bg-surface-white w-full border px-3 text-sm";
const secondaryButton =
  "border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] border bg-white px-3 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50";

// Always shown in Manila time, so the server render and the browser render print the same text.
function formatSentAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  });
}

type Props = {
  letter: SendableLetter;
  // The starting email, built on the server. The officer can change all of it.
  template: { subject: string; body: string };
  // Nothing is really delivered unless this is "send".
  mailMode: MailMode;
};

export function SendThankYouForm({ letter, template, mailMode }: Props) {
  const router = useRouter();
  const { canWriteModule, isLoading: roleLoading } = useUserRole();
  // Until the role has loaded we cannot tell, so nobody is offered the controls yet.
  const canSend = !roleLoading && canWriteModule("donor-care");

  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the email went out but the letter was not marked Sent: sending again would
  // email the donor twice, so the controls stay locked.
  const [emailSent, setEmailSent] = useState(false);

  const donor = letter.donor;
  const delivery = letter.delivery_preference;
  const alreadySent = letter.status === "Sent";
  const showControls = !alreadySent && canSend;
  const isEmail = delivery === "Email PDF (Softcopy)";
  // Same check the server runs before sending, so the screen never offers a send that will fail.
  const hasEmail = isValidEmail(donor.email_address);
  const fileName = thankYouFileName(donor.donor_name, letter.letter_date);
  const realDelivery = mailMode === "send";
  const sendLabel = isEmail ? "Send to donor" : "Mark as dispatched";

  // The browser suggests the page title as the name when saving a PDF, so use the file name
  // while printing (also for Ctrl+P), then put the original title back. Chrome adds ".pdf" itself.
  useEffect(() => {
    let originalTitle = document.title;
    const useFileName = () => {
      originalTitle = document.title;
      document.title = fileName.replace(/\.pdf$/, "");
    };
    const restoreTitle = () => {
      document.title = originalTitle;
    };
    window.addEventListener("beforeprint", useFileName);
    window.addEventListener("afterprint", restoreTitle);
    return () => {
      window.removeEventListener("beforeprint", useFileName);
      window.removeEventListener("afterprint", restoreTitle);
    };
  }, [fileName]);

  async function handleSend() {
    setSending(true);
    setError(null);
    let result: Awaited<ReturnType<typeof sendThankYouLetter>>;
    try {
      result = await sendThankYouLetter({ letterId: letter.id, subject, body });
    } catch {
      setSending(false);
      setConfirming(false);
      setError(
        "The letter could not be sent. Check your connection and try again.",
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
        ? `Thank-you letter for ${name} marked as sent (test mode: no email reached the donor). Transaction finalized.`
        : result.delivery === "Email PDF (Softcopy)"
          ? `Thank-you letter sent to ${name}. Transaction finalized.`
          : `Thank-you letter for ${name} recorded as sent by ${result.delivery.toLowerCase()}. Transaction finalized.`;
    setPendingToast({ title: "Receipt Sent", message, type: "success" });
    router.push("/donor-care/transactions");
  }

  const details: [string, string][] = [
    ["Delivery", delivery],
    [
      isEmail ? "To" : "Delivery address",
      isEmail
        ? donor.email_address || "No email on record"
        : donor.delivery_address || "No address on record",
    ],
    ["Attachments", `Thank-you letter (${fileName})`],
    [
      "Transaction",
      `${letter.transaction.official_receipt_no}${
        letter.cleared_amount === null ? "" : ` · ${formatPeso(letter.cleared_amount)}`
      }`,
    ],
  ];

  return (
    <div className="mt-5 space-y-4 print:mt-0">
      {/* Top row: back link and the send button (not printed) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/donor-care/transactions/edit-transaction?id=${letter.transaction.id}`}
          className="text-text-secondary hover:text-text-primary inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to transaction
        </Link>
        {showControls && (
          <button
            type="button"
            disabled={sending || emailSent || confirming || (isEmail && !hasEmail)}
            onClick={() => setConfirming(true)}
            className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Send className="size-4" aria-hidden="true" />
            {sendLabel}
          </button>
        )}
      </div>

      <div className="grid gap-5 print:block lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
        {/* Left: send details, status, email and confirmation (not printed), like the other builders */}
        <div className="no-print border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
          <div className="space-y-4 px-5 py-4">
            <h2 className="text-base font-semibold">Send details</h2>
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
                    {letter.dispatched_at
                      ? ` on ${formatSentAt(letter.dispatched_at)}`
                      : ""}{" "}
                    via {delivery}. Transaction finalized.
                  </p>
                  {letter.email_subject && (
                    <p className="mt-2 text-[13px]">
                      <span className="font-medium">Subject:</span>{" "}
                      {letter.email_subject}
                    </p>
                  )}
                  {letter.email_body && (
                    <p className="mt-1 text-[13px] whitespace-pre-line">
                      {letter.email_body}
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
                You can review this letter, but your role cannot send it.
              </p>
            )}

            {showControls && (
              <>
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
                        donor record, or go back to the receipts builder and
                        regenerate the letter with Postal Mail or Hand
                        Delivered.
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
                      <label htmlFor="subject" className="text-[13px] font-medium">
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
                      <label htmlFor="message" className="text-[13px] font-medium">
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
                    Nothing is emailed. This records the letter as sent by{" "}
                    {delivery.toLowerCase()}.
                  </p>
                )}
              </>
            )}

            <p
              role="note"
              className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
            >
              Sending sets the transaction to Transaction finalized and records
              the fulfillment date. For Postal Mail or Hand Delivered, mark it as
              dispatched instead.
            </p>
          </div>

          {showControls && (error || confirming) && (
            <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
              {error && (
                <p role="alert" className="text-brand-danger text-[13px]">
                  {error}
                </p>
              )}
              {confirming && (
                <>
                  <p role="alert" className="text-[13px]">
                    {isEmail
                      ? `Send this email with the PDF to ${donor.email_address}? This cannot be undone.`
                      : `Mark this letter as sent by ${delivery.toLowerCase()}? This cannot be undone.`}
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      disabled={sending}
                      className={secondaryButton}
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={sending || emailSent || (isEmail && !hasEmail)}
                      onClick={handleSend}
                      className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Send className="size-4" aria-hidden="true" />
                      {sending ? "Sending..." : "Confirm and send"}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Right: the saved letter, as it was generated */}
        <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border print:rounded-none print:border-0">
          <LetterPreview
            text={letter.letter_text}
            toolbarLeading={
              <>
                <FileText className="size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate text-[13px] font-medium">
                  {fileName}
                </span>
                <span
                  className={
                    alreadySent
                      ? "border-border-soft bg-surface-soft text-text-secondary hidden h-[22px] shrink-0 items-center rounded-[4px] border px-2 text-xs font-medium xl:inline-flex"
                      : "border-border-warning bg-surface-amber text-text-warning hidden h-[22px] shrink-0 items-center rounded-[4px] border px-2 text-xs font-medium xl:inline-flex"
                  }
                >
                  {alreadySent ? "Sent" : "Dispatch prepared"}
                </span>
              </>
            }
            toolbarTrailing={
              // The browser's print dialog has a "Save as PDF" destination.
              <button
                type="button"
                onClick={() => window.print()}
                className={`${secondaryButton} shrink-0`}
              >
                <Download className="size-4" aria-hidden="true" />
                Download PDF
              </button>
            }
          />
        </div>
      </div>
    </div>
  );
}
