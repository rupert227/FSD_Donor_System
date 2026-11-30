"use client";

import { type ReactNode, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, FileText, Minus, RotateCcw, Send, TriangleAlert } from "lucide-react";
import { cn } from "cn";
import { createClient } from "@/lib/supabase/client";
import { setPendingToast, showToast } from "@/lib/toast";
import { useUserRole } from "@/lib/use-user-role";
import { findLeftoverPrompts, formatLetterDate, formatPeso, todayIso } from "@/lib/letter";
import { isValidEmail } from "@/lib/proposals-data";
import {
  DEFAULT_SIGNATORY,
  buildThankYouText,
  thankYouFileName,
  thankYouTemplates,
} from "@/lib/thank-you-letter";
import type { DeliveryPreferenceEnum, ThankYouLetter } from "@/types";
import type { Signatory } from "@/types/proposal";
import type { BuilderTransaction, OpenLetter } from "@/types/thank-you";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { ProspectDatePicker, ProspectSelectMenu } from "@/app/donor-conv/prospects/_components";
import { TransactionPicker } from "./TransactionPicker";

// Nothing to subscribe to: today's date only needs reading once in the browser.
const subscribeToNothing = () => () => {};

const DELIVERY_OPTIONS: DeliveryPreferenceEnum[] = [
  "Email PDF (Softcopy)",
  "Postal Mail",
  "Hand Delivered",
];

type ChecklistStatus = "ok" | "warn" | "unknown";

// One row of the "Before you generate" checklist (same look as the renewal builder's).
function ChecklistRow({
  status,
  label,
  value,
  children,
}: {
  status: ChecklistStatus;
  label: string;
  value: string;
  children?: ReactNode;
}) {
  const Icon = status === "ok" ? Check : status === "warn" ? TriangleAlert : Minus;
  return (
    <li className="py-2">
      <div className="flex items-start gap-2 text-[13px]">
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-4 shrink-0",
            status === "warn" ? "text-icon-warning" : "text-text-secondary",
          )}
        />
        <span className="text-text-secondary w-20 shrink-0">{label}</span>
        <span className={cn("min-w-0 flex-1 break-words", status === "warn" && "font-medium")}>
          {value}
        </span>
      </div>
      {children && <div className="pl-6">{children}</div>}
    </li>
  );
}

// Saved data: a label above a value with no box, so it never looks editable.
function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-text-secondary text-[13px] font-medium">{label}</dt>
      <dd className="text-sm break-words">{value || "—"}</dd>
    </div>
  );
}

const toggleClass =
  "border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center rounded-[6px] border px-3 text-[13px] font-medium";

export type ThankYouBuilderProps = {
  // Transactions in Dispatch Preparation with a real OR no. (the page filters them).
  transactions: BuilderTransaction[];
  // Profiles marked is_signatory.
  signatories: Signatory[];
  // Saved letters that have not been sent yet (at most one per transaction).
  openLetters: OpenLetter[];
  // Transaction to select first (from ?transactionId=), if it can be selected.
  initialTransactionId?: number;
  // ?transactionId= was given but that transaction cannot get a letter.
  notReady?: boolean;
};

// Without transactions there is nothing to build a letter from, so say that instead of an
// empty form.
export function ThankYouBuilder(props: ThankYouBuilderProps) {
  if (props.transactions.length === 0) {
    return (
      <div className="mt-5 space-y-3">
        {props.notReady && <NotReadyNote />}
        <p className="border-border-soft bg-surface-white rounded-lg border px-5 py-4 text-sm">
          No transactions are waiting for a thank-you letter.
        </p>
      </div>
    );
  }
  return <ThankYouBuilderForm {...props} />;
}

function NotReadyNote() {
  return (
    <p
      role="alert"
      className="border-border-warning bg-surface-amber text-text-warning rounded-[6px] border px-4 py-3 text-sm"
    >
      That transaction is not ready for a thank-you letter. Pick one from the list below.
    </p>
  );
}

function ThankYouBuilderForm({
  transactions,
  signatories,
  openLetters,
  initialTransactionId,
  notReady,
}: ThankYouBuilderProps) {
  const router = useRouter();
  const { canWriteModule } = useUserRole();
  const canGenerate = canWriteModule("donor-care");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showWarning, setShowWarning] = useState(false);

  const [transactionId, setTransactionId] = useState<number | null>(
    initialTransactionId && transactions.some((t) => t.id === initialTransactionId)
      ? initialTransactionId
      : null,
  );
  const [templateId, setTemplateId] = useState(thankYouTemplates[0].id);
  // The choices the officer made. null means "use the default for this transaction".
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [pickedDelivery, setPickedDelivery] = useState<DeliveryPreferenceEnum | null>(null);
  const [pickedSignatoryId, setPickedSignatoryId] = useState<string | null>(null);
  // The transaction whose saved letter text was dropped (rebuilt from the transaction).
  const [rebuiltFor, setRebuiltFor] = useState<number | null>(null);

  // Today's date on the user's clock. The server cannot know it, so the server render uses
  // "" and the browser fills it in right after loading.
  const today = useSyncExternalStore(subscribeToNothing, todayIso, () => "");

  // "preview" shows the letter; "edit" shows a text box to change its wording.
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  // What the officer typed. null means "no edits".
  const [editedText, setEditedText] = useState<string | null>(null);
  // Reported by LetterPreview; only known while the preview is on screen.
  const [runsPastOnePage, setRunsPastOnePage] = useState(false);
  // An in-page question shown instead of the browser's confirm dialog.
  const [confirmAsk, setConfirmAsk] = useState<{ apply: () => void } | null>(null);
  // A prompt the officer clicked in the checklist; the text box selects it.
  const [promptToSelect, setPromptToSelect] = useState<string | null>(null);

  const tx = transactionId ? transactions.find((t) => t.id === transactionId) : undefined;
  // The saved, unsent letter for this transaction, if there is one.
  const openLetter = tx ? (openLetters.find((l) => l.transaction_id === tx.id) ?? null) : null;
  const template = thankYouTemplates.find((t) => t.id === templateId) ?? thankYouTemplates[0];

  const signatoryOptions = signatories.length > 0 ? signatories : [DEFAULT_SIGNATORY];
  const signatory =
    (pickedSignatoryId ? signatoryOptions.find((s) => s.id === pickedSignatoryId) : undefined) ??
    (openLetter ? signatoryOptions.find((s) => s.name === openLetter.signatory_name) : undefined) ??
    signatoryOptions.find(
      (s) => s.name.toLowerCase().includes("anton") || s.name.toLowerCase().includes("pascual"),
    ) ??
    signatoryOptions[0];

  // Delivery: the officer's pick, else the saved letter's, else the certificate's, else email.
  const delivery: DeliveryPreferenceEnum =
    pickedDelivery ??
    openLetter?.delivery_preference ??
    tx?.cod?.delivery_preference ??
    "Email PDF (Softcopy)";
  const date = pickedDate ?? openLetter?.letter_date ?? today;

  // Derived on every render (not stored in state).
  const generatedText = tx
    ? buildThankYouText(
        tx,
        template,
        signatory,
        (date && formatLetterDate(date)) || "[date]",
        delivery,
      )
    : "";
  const fileName = tx ? thankYouFileName(tx.donor_name, date) : "Receipt.pdf";

  // The text shown: the officer's edits, else the saved letter (until rebuilt), else the
  // generated text.
  const savedText = openLetter && rebuiltFor !== openLetter.transaction_id ? openLetter.letter_text : null;
  const baseText = editedText ?? savedText;
  const letterText = baseText ?? generatedText;
  const hasEdits = baseText !== null && baseText !== generatedText;

  const leftoverPrompts = findLeftoverPrompts(letterText);
  const tooLong = mode === "preview" && runsPastOnePage;
  const hasWarnings = leftoverPrompts.length > 0 || tooLong;

  const lengthStatus: ChecklistStatus = mode === "edit" ? "unknown" : tooLong ? "warn" : "ok";
  const lengthValue = mode === "edit" ? "Checked in Preview" : tooLong ? "Over 1 page" : "1 page";
  const promptStatus: ChecklistStatus = leftoverPrompts.length === 0 ? "ok" : "warn";
  const promptValue =
    leftoverPrompts.length === 0 ? "None left" : `${leftoverPrompts.length} left to fill`;

  // An emailed PDF needs a valid donor address (Send Receipt checks it again).
  const byEmail = delivery === "Email PDF (Softcopy)";
  const hasEmail = tx ? isValidEmail(tx.email_address) : false;

  // Applies a change that rebuilds the letter, and drops the officer's edits with it.
  function applyChoice(apply: () => void) {
    apply();
    setEditedText(null);
    setShowWarning(false);
    setConfirmAsk(null);
  }
  // If the letter has edits (or a saved text that differs), ask before replacing them.
  function changeChoice(apply: () => void) {
    if (hasEdits) {
      setConfirmAsk({ apply });
      return;
    }
    applyChoice(apply);
  }
  // Rebuilding on this transaction drops the saved letter's text too.
  function rebuildHere(apply: () => void) {
    return () => {
      apply();
      if (tx) setRebuiltFor(tx.id);
    };
  }

  // Saves the letter in one database call (generate_thank_you_letter). It checks the stage
  // again on the server, and updates the transaction's open letter instead of adding one.
  async function generate() {
    if (!tx || !canGenerate) return;
    setShowWarning(false);
    setSaveError(null);
    if (!date) {
      setSaveError("Pick a letter date before generating.");
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("generate_thank_you_letter", {
      p_transaction_id: tx.id,
      p_template_id: template.id,
      p_letter_date: date,
      p_signatory_name: signatory.name,
      p_signatory_title: signatory.title,
      p_letter_text: letterText,
      p_delivery: delivery,
    });
    if (error) {
      setSaving(false);
      setSaveError(`The letter was not saved: ${error.message}`);
      showToast({
        title: "Save Failed",
        message: error.message || "Could not save the thank-you letter.",
        type: "error",
      });
      return;
    }
    const letter = data as ThankYouLetter;
    // Stay in the "saving" state while the next page loads, so a second click does nothing.
    setPendingToast({
      title: "Letter Generated",
      message: `Thank-you letter saved for ${tx.donor_name}.`,
      type: "success",
    });
    router.push(`/donor-care/receipts/send-receipt?letterId=${letter.id}`);
  }

  // With warnings, show them first and let the officer decide.
  function handleGenerate() {
    if (hasWarnings) {
      setShowWarning(true);
      return;
    }
    generate();
  }

  return (
    <div className="focus-scope ui-motion mt-5 space-y-4">
      {notReady && !tx && <NotReadyNote />}

      {/* Banner when this transaction already has a saved, unsent letter */}
      {openLetter && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-[#e3dfdf] bg-white px-4 py-3 shadow-xs">
          <div>
            <h2 className="text-xs font-semibold text-[#1c1a1a]">Letter Saved</h2>
            <p className="mt-0.5 text-[11px] text-[#5c5757]">
              A thank-you letter (no. {openLetter.id}) is already saved for {tx?.donor_name}.
              Generating again updates it.
            </p>
          </div>
          <Link
            href={`/donor-care/receipts/send-receipt?letterId=${openLetter.id}`}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-[#6b0f0f] px-3.5 text-xs font-medium text-white shadow-xs transition hover:bg-[#520b0b]"
          >
            <Send className="size-3.5" aria-hidden="true" />
            <span>Send Receipt</span>
          </Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
        {/* Left card: inputs */}
        <div className="border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
          <div className="space-y-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="transaction" className="text-[13px] font-medium text-[#1c1a1a]">
                Transaction{" "}
                <span aria-hidden="true" className="text-brand-danger">
                  *
                </span>
              </label>
              <TransactionPicker
                transactions={transactions}
                selectedId={transactionId}
                onSelect={(id) =>
                  changeChoice(() => {
                    setTransactionId(id);
                    setPickedDate(null);
                    setPickedDelivery(null);
                    setPickedSignatoryId(null);
                    setRebuiltFor(null);
                  })
                }
                onClear={() =>
                  changeChoice(() => {
                    setTransactionId(null);
                    setPickedDate(null);
                    setPickedDelivery(null);
                    setPickedSignatoryId(null);
                    setRebuiltFor(null);
                  })
                }
                inputClassName="h-9"
              />
              <p className="text-text-secondary text-xs">
                Only transactions in Dispatch Preparation are listed.
              </p>
            </div>

            {/* Template and date share a row. The date starts as today. */}
            <div className="grid grid-cols-[minmax(0,1fr)_148px] gap-3">
              <div className="flex flex-col gap-2">
                <label htmlFor="template" className="text-[13px] font-medium">
                  Template{" "}
                  <span aria-hidden="true" className="text-brand-danger">
                    *
                  </span>
                </label>
                <ProspectSelectMenu
                  value={templateId}
                  onChange={(val) => changeChoice(rebuildHere(() => setTemplateId(val)))}
                  options={thankYouTemplates.map((t) => ({ label: t.name, value: t.id }))}
                  direction="down"
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="letter-date" className="text-[13px] font-medium">
                  Letter date
                </label>
                <ProspectDatePicker
                  value={date}
                  onChange={(val) => changeChoice(rebuildHere(() => setPickedDate(val || null)))}
                  placeholder="Select date"
                  direction="down"
                  align="right"
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
            </div>

            {/* Delivery and signatory share a row. */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-2">
                <label htmlFor="delivery" className="text-[13px] font-medium">
                  Delivery
                </label>
                <ProspectSelectMenu
                  value={delivery}
                  onChange={(val) =>
                    changeChoice(rebuildHere(() => setPickedDelivery(val as DeliveryPreferenceEnum)))
                  }
                  options={DELIVERY_OPTIONS.map((d) => ({ label: d, value: d }))}
                  direction="down"
                  disabled={!tx}
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="signatory" className="text-[13px] font-medium">
                  Signatory
                </label>
                <ProspectSelectMenu
                  value={signatory.id}
                  onChange={(val) => changeChoice(rebuildHere(() => setPickedSignatoryId(val)))}
                  options={signatoryOptions.map((s) => ({ label: s.name, value: s.id }))}
                  direction="down"
                  disabled={!tx}
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
            </div>

            <div className="flex flex-col gap-3.5">
              <h2 className="text-sm font-semibold">From the transaction</h2>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
                <ReadOnlyField label="Recipient" value={tx?.primary_contact_person || "—"} />
                <ReadOnlyField label="Organization" value={tx?.donor_name || "—"} />
                <ReadOnlyField label="Campaign" value={tx?.campaign_name || "—"} />
                <ReadOnlyField
                  label="Cleared amount"
                  value={tx ? formatPeso(tx.amount_collected) : "—"}
                />
                <ReadOnlyField label="Official Receipt (OR) No." value={tx?.official_receipt_no || "—"} />
                <ReadOnlyField
                  label="Cleared on"
                  value={tx?.deposit_clearance_date ? formatLetterDate(tx.deposit_clearance_date) : "—"}
                />
                <ReadOnlyField
                  label="COD no."
                  value={tx ? (tx.cod ? tx.cod.certificate_no : "None requested") : "—"}
                />
                <ReadOnlyField
                  label="COD issuance date"
                  value={
                    tx
                      ? tx.cod
                        ? tx.cod.issuance_date
                          ? formatLetterDate(tx.cod.issuance_date)
                          : "Not yet issued"
                        : "None requested"
                      : "—"
                  }
                />
                <ReadOnlyField label="Specialist" value={tx?.officer?.full_name || "—"} />
              </dl>
            </div>

            {/* Readiness: what the letter looks like right now. */}
            <div className="border-border-soft rounded-[6px] border bg-white px-3 py-2.5">
              <h2 className="text-text-secondary mb-0.5 text-xs font-semibold">
                Before you generate
              </h2>
              <ul className="divide-border-soft divide-y">
                <ChecklistRow status={lengthStatus} label="Length" value={lengthValue} />
                <ChecklistRow
                  status={tx && byEmail ? (hasEmail ? "ok" : "warn") : "unknown"}
                  label="Email"
                  value={
                    !tx
                      ? "—"
                      : !byEmail
                        ? "Not needed for post or hand delivery"
                        : hasEmail
                          ? (tx.email_address ?? "")
                          : "None on file"
                  }
                >
                  {tx && byEmail && !hasEmail && (
                    <p className="mt-1 text-xs leading-relaxed">
                      The PDF cannot be emailed to this donor. Add an email on the donor record, or
                      choose Postal Mail or Hand Delivered.
                    </p>
                  )}
                </ChecklistRow>
                <ChecklistRow status={promptStatus} label="Prompts" value={promptValue}>
                  {leftoverPrompts.length > 0 && (
                    <ul className="mt-2 space-y-2">
                      {leftoverPrompts.map((prompt) => (
                        <li key={prompt}>
                          <button
                            type="button"
                            title="Fill this in the letter"
                            onClick={() => {
                              setMode("edit");
                              setPromptToSelect(prompt);
                            }}
                            className="border-border-warning bg-surface-amber hover:bg-surface-warning-strong block w-full cursor-pointer rounded-[4px] border px-2.5 py-1.5 text-left text-xs leading-relaxed break-words"
                          >
                            {prompt}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </ChecklistRow>
              </ul>
            </div>

            {confirmAsk && (
              <div
                role="alertdialog"
                aria-label="Confirm"
                aria-describedby="confirm-message"
                onKeyDown={(e) => {
                  if (e.key === "Escape") setConfirmAsk(null);
                }}
                className="animate-in fade-in-0 slide-in-from-top-1 border-border-warning bg-surface-amber text-text-warning rounded-[6px] border p-3 text-sm break-words duration-200"
              >
                <p id="confirm-message" className="font-medium">
                  Changing this will replace your edits to the letter.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {/* The safe choice gets focus first, so Enter never discards work. */}
                  <button
                    type="button"
                    autoFocus
                    onClick={() => setConfirmAsk(null)}
                    className={toggleClass}
                  >
                    Keep my edits
                  </button>
                  <button
                    type="button"
                    onClick={() => applyChoice(confirmAsk.apply)}
                    className={toggleClass}
                  >
                    Replace my edits
                  </button>
                </div>
              </div>
            )}

            {showWarning && hasWarnings && (
              <div
                role="alert"
                className="animate-in fade-in-0 slide-in-from-top-1 border-border-warning bg-surface-amber text-text-warning rounded-[6px] border p-3 text-sm break-words duration-200"
              >
                {leftoverPrompts.length > 0 && (
                  <p className="font-medium">
                    {leftoverPrompts.length === 1
                      ? "1 prompt still needs to be filled in."
                      : `${leftoverPrompts.length} prompts still need to be filled in.`}
                  </p>
                )}
                {tooLong && (
                  <p className={leftoverPrompts.length > 0 ? "mt-2" : undefined}>
                    {leftoverPrompts.length > 0
                      ? "It also runs past one page."
                      : "This letter runs past one page."}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowWarning(false);
                      setMode("edit");
                      if (leftoverPrompts.length > 0) setPromptToSelect(leftoverPrompts[0]);
                    }}
                    className={toggleClass}
                  >
                    Go back and edit
                  </button>
                  <button type="button" onClick={generate} className={toggleClass}>
                    Continue anyway
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Card footer */}
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            {/* The rule sits above the buttons, so it is read before pressing Generate. */}
            <p className="text-text-secondary text-xs leading-relaxed">
              Generating saves the final letter. The transaction stays in Dispatch Preparation until
              the letter is sent.
            </p>
            {!canGenerate && (
              <p role="status" className="text-text-secondary text-xs">
                Your role can read thank-you letters but not generate them.
              </p>
            )}
            {saveError && (
              <p role="alert" className="text-brand-danger text-[13px]">
                {saveError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Link
                href="/donor-care/transactions"
                className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
              >
                Cancel
              </Link>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={saving || !tx || !canGenerate}
                title={
                  !canGenerate
                    ? "Your role cannot generate thank-you letters"
                    : !tx
                      ? "Select a transaction first to generate a letter"
                      : undefined
                }
                className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <FileText className="size-4" aria-hidden="true" />
                {saving ? "Saving..." : "Generate letter"}
              </button>
            </div>
          </div>
        </div>

        {/* Right card: preview or edit */}
        <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border">
          <div
            role="tablist"
            aria-label="Letter view"
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              const next = mode === "preview" ? "edit" : "preview";
              setMode(next);
              document.getElementById(`letter-tab-${next}`)?.focus();
            }}
            className="border-border-soft flex gap-1 border-b px-4"
          >
            {(
              [
                ["preview", "Preview"],
                ["edit", "Edit letter"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                id={`letter-tab-${value}`}
                type="button"
                role="tab"
                aria-selected={mode === value}
                aria-controls="letter-panel"
                tabIndex={mode === value ? 0 : -1}
                onClick={() => setMode(value)}
                className={cn(
                  "-mb-px h-10 cursor-pointer border-b-2 px-3 text-[13px] font-medium",
                  mode === value
                    ? "border-brand-primary text-brand-primary"
                    : "text-text-secondary hover:text-text-primary border-transparent",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div id="letter-panel" role="tabpanel" aria-labelledby={`letter-tab-${mode}`}>
            <LetterPreview
              toolbarLeading={
                <>
                  <FileText className="text-text-secondary size-4 shrink-0" aria-hidden="true" />
                  <span
                    className="max-w-[16rem] min-w-0 truncate text-[13px] font-medium"
                    title={fileName}
                  >
                    {fileName}
                  </span>
                  <span className="border-border-soft bg-surface-soft text-text-secondary hidden h-[22px] shrink-0 items-center gap-1.5 rounded-[4px] border px-2 text-xs font-medium xl:inline-flex">
                    <span aria-hidden="true" className="bg-text-secondary size-1.5 rounded-full" />
                    {mode === "edit" ? "Editing draft" : "Draft preview"}
                  </span>
                </>
              }
              toolbarTrailing={
                // Writes the letter again from the transaction's current data, dropping the
                // saved or hand-edited text.
                <button
                  type="button"
                  onClick={() => applyChoice(rebuildHere(() => {}))}
                  disabled={!hasEdits}
                  className={cn(
                    toggleClass,
                    "shrink-0 gap-2 bg-white whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white",
                  )}
                >
                  <RotateCcw className="size-4" aria-hidden="true" />
                  Rebuild from transaction
                </button>
              }
              text={letterText}
              emptyMessage="Select a transaction on the left to preview its thank-you letter."
              selectText={promptToSelect}
              onTextSelected={() => setPromptToSelect(null)}
              onOverflowChange={setRunsPastOnePage}
              onTextChange={
                mode === "edit"
                  ? (text) => {
                      setEditedText(text);
                      setShowWarning(false);
                    }
                  : undefined
              }
            />
          </div>
          {mode === "edit" && (
            <p className="text-text-secondary border-border-soft border-t px-4 py-2 text-xs">
              A blank line starts a new paragraph. Text between ** ** prints bold.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
