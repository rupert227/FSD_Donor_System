"use client";

import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Download,
  FileText,
  Minus,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { cn } from "cn";
import { findLeftoverPrompts, formatLetterDate, todayIso } from "@/lib/letter";
import {
  buildRenewalText,
  parseAmount,
  renewalFileName,
  renewalTemplates,
} from "@/lib/renewal-letter";
import { isValidEmail } from "@/lib/proposals-data";
import type { Signatory } from "@/types/proposal";
import type { BuilderDonor } from "@/types/renewal";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { DonorSearchBar, StatusBadge } from "./DonorSearchBar";
import { ProspectDatePicker, ProspectSelectMenu } from "@/app/donor-conv/prospects/_components";

// Nothing to subscribe to: today's date only needs reading once in the browser.
const subscribeToNothing = () => () => {};

type ChecklistStatus = "ok" | "warn" | "unknown";

// One row of the "Before you generate" checklist: a status icon, a label, the value on
// the right, and optional extra content (like the prompts) below.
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

type RenewalBuilderProps = {
  donors: BuilderDonor[];
  // Profiles marked is_signatory.
  signatories: Signatory[];
  // Donor to select first (from ?donorId=), if any.
  initialDonorId?: number;
};

const DEFAULT_SIGNATORY: Signatory = {
  id: "anton-pascual",
  name: "Fr. Anton C.T. Pascual",
  title: "Executive Director",
};

// Without donors there is nothing to build a letter from, so say that instead of an empty form.
export function RenewalBuilder(props: RenewalBuilderProps) {
  if (props.donors.length === 0) {
    return (
      <p className="border-border-soft bg-surface-white mt-5 rounded-lg border px-5 py-4 text-sm">
        There are no donors yet. Add a donor first, then come back to write a renewal letter.
      </p>
    );
  }
  return <RenewalBuilderForm {...props} />;
}

function RenewalBuilderForm({ donors, signatories, initialDonorId }: RenewalBuilderProps) {
  const [donorId, setDonorId] = useState<number | null>(
    initialDonorId && donors.some((d) => d.id === initialDonorId) ? initialDonorId : null,
  );
  const [templateId, setTemplateId] = useState(renewalTemplates[0].id);
  // The date the officer picked. null means "use today's date".
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  // The renewal amount the officer committed. null means "use the donor's latest pledge".
  const [amountText, setAmountText] = useState<string | null>(null);
  // What is being typed in the amount box; committed on blur / Enter. null = not typing.
  const [amountDraft, setAmountDraft] = useState<string | null>(null);

  // Today's date on the user's clock. The server cannot know it, so the server render uses
  // "" and the browser fills it in right after loading.
  const today = useSyncExternalStore(subscribeToNothing, todayIso, () => "");
  const date = pickedDate ?? today;

  // "preview" shows the letter; "edit" shows a text box to change its wording.
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  // What the officer typed. null means "no edits, use the generated text".
  const [editedText, setEditedText] = useState<string | null>(null);
  // Reported by LetterPreview; only known while the preview is on screen.
  const [runsPastOnePage, setRunsPastOnePage] = useState(false);
  // An in-page question shown instead of the browser's confirm dialog.
  const [confirmAsk, setConfirmAsk] = useState<{ apply: () => void } | null>(null);
  const [showAllRecord, setShowAllRecord] = useState(false);
  // A prompt the officer clicked in the checklist; the text box selects it.
  const [promptToSelect, setPromptToSelect] = useState<string | null>(null);

  const donor = donorId ? donors.find((d) => d.id === donorId) : undefined;
  const template = renewalTemplates.find((t) => t.id === templateId) ?? renewalTemplates[0];
  const signatory =
    signatories.find(
      (s) => s.name.toLowerCase().includes("anton") || s.name.toLowerCase().includes("pascual"),
    ) ??
    signatories[0] ??
    DEFAULT_SIGNATORY;

  // The amount in the letter: what the officer committed, else the latest pledge.
  const amount = donor
    ? amountText !== null
      ? parseAmount(amountText)
      : donor.latest_pledge
    : null;
  // What the letter currently uses, as text: the committed amount, else the latest pledge.
  const committedAmount =
    amountText ?? (donor?.latest_pledge != null ? String(donor.latest_pledge) : "");
  // What the box shows: whatever is being typed right now, else the committed amount.
  const amountShown = amountDraft ?? committedAmount;

  // Derived on every render (not stored in state).
  const generatedText = donor
    ? buildRenewalText(
        donor,
        template,
        signatory,
        (date && formatLetterDate(date)) || "[date]",
        amount,
      )
    : "";
  const fileName = donor ? renewalFileName(donor.donor_name, date) : "Renewal.pdf";

  // The browser suggests the page title as the name when saving a PDF, so use the file
  // name while printing (also for Ctrl+P), then put the original title back.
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

  // The officer's edits win; otherwise show the generated text.
  const letterText = editedText ?? generatedText;
  const hasEdits = editedText !== null && editedText !== generatedText;

  const leftoverPrompts = findLeftoverPrompts(letterText);
  const tooLong = mode === "preview" && runsPastOnePage;

  const lengthStatus: ChecklistStatus = mode === "edit" ? "unknown" : tooLong ? "warn" : "ok";
  const lengthValue = mode === "edit" ? "Checked in Preview" : tooLong ? "Over 1 page" : "1 page";
  const promptStatus: ChecklistStatus = leftoverPrompts.length === 0 ? "ok" : "warn";
  const promptValue =
    leftoverPrompts.length === 0 ? "None left" : `${leftoverPrompts.length} left to fill`;

  // A donor without a usable email cannot receive the PDF by email (used by Send Renewal).
  const hasEmail = donor ? isValidEmail(donor.email_address) : false;

  // Applies a change that rebuilds the letter, and drops the officer's edits with it.
  function applyChoice(apply: () => void) {
    apply();
    setEditedText(null);
    setConfirmAsk(null);
  }
  // If the officer edited the letter, ask before replacing the edits; otherwise just apply.
  function changeChoice(apply: () => void) {
    if (hasEdits) {
      setConfirmAsk({ apply });
      return;
    }
    applyChoice(apply);
  }

  // Commits the typed amount (on blur or Enter).
  function commitAmount() {
    if (amountDraft === null) return;
    const typed = amountDraft;
    setAmountDraft(null);
    if (typed !== committedAmount) changeChoice(() => setAmountText(typed));
  }

  return (
    <div className="focus-scope ui-motion mt-5 space-y-4 print:mt-0 print:block">
      <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)] print:mt-0 print:block">
        {/* Left card: inputs (not printed) */}
        <div className="no-print border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
          <div className="space-y-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="donor" className="text-[13px] font-medium text-[#1c1a1a]">
                Donor{" "}
                <span aria-hidden="true" className="text-brand-danger">
                  *
                </span>
              </label>
              <DonorSearchBar
                donors={donors}
                selectedDonorId={donorId}
                onSelect={(id) =>
                  changeChoice(() => {
                    setDonorId(id);
                    setAmountText(null);
                  })
                }
                onClear={() =>
                  changeChoice(() => {
                    setDonorId(null);
                    setAmountText(null);
                  })
                }
                inputClassName="h-9"
              />
              <p className="text-text-secondary text-xs">
                Select any donor to build their renewal letter.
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
                  onChange={(val) => changeChoice(() => setTemplateId(val))}
                  options={renewalTemplates.map((t) => ({ label: t.name, value: t.id }))}
                  direction="down"
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="renewal-date" className="text-[13px] font-medium">
                  Letter date
                </label>
                <ProspectDatePicker
                  value={date}
                  onChange={(val) => changeChoice(() => setPickedDate(val || null))}
                  placeholder="Select date"
                  direction="down"
                  align="right"
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
            </div>

            {/* The amount starts as the donor's latest pledge and can be changed. */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="renewal-amount" className="text-[13px] font-medium">
                Renewal amount (PHP)
              </label>
              <input
                id="renewal-amount"
                type="text"
                inputMode="decimal"
                disabled={!donor}
                value={amountShown}
                onChange={(e) => setAmountDraft(e.target.value)}
                onBlur={commitAmount}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                placeholder={donor ? "No pledge on file" : "—"}
                className="border-border-strong h-9 w-full rounded-[6px] border bg-white px-3 text-[13px] focus:border-[#6b0f0f] focus:ring-1 focus:ring-[#6b0f0f]/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-50"
              />
              <p className="text-text-secondary text-xs">
                {donor?.latest_pledge != null
                  ? "Starts as this donor's latest pledge."
                  : donor
                    ? "This donor has no pledge on file. Type an amount, or fill the prompt in the letter."
                    : "Choose a donor first."}
              </p>
            </div>

            <div className="flex flex-col gap-3.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">From the donor record</h2>
                {donor && <StatusBadge status={donor.engagement_status} />}
                {donor && (
                  <Link
                    href={`/donor-retn/donors/edit-donor?id=${donor.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-primary -my-1.5 ml-auto inline-flex h-8 items-center text-sm font-medium hover:underline"
                  >
                    Edit on record
                  </Link>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
                <ReadOnlyField label="Recipient" value={donor?.primary_contact_person || "—"} />
                <ReadOnlyField label="Organization" value={donor?.donor_name || "—"} />
                <ReadOnlyField label="Campaign" value={donor?.target_campaign || "—"} />
                <ReadOnlyField
                  label="Prepared by"
                  value={donor?.officer?.full_name || donor?.assigned_officer || "—"}
                />
              </dl>
              {/* Slides open: a grid row animating from 0fr to 1fr animates to "auto" height. */}
              <div
                inert={!showAllRecord}
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
                  showAllRecord ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                )}
              >
                <dl className="grid min-h-0 grid-cols-2 gap-x-5 gap-y-4 overflow-hidden">
                  <ReadOnlyField label="Title" value={donor?.title_designation || "—"} />
                  <ReadOnlyField label="Address" value={donor?.delivery_address || "—"} />
                </dl>
              </div>
              <button
                type="button"
                aria-expanded={showAllRecord}
                onClick={() => setShowAllRecord((open) => !open)}
                className="text-brand-primary -my-1.5 inline-flex h-8 cursor-pointer items-center gap-1 self-start text-sm font-medium hover:underline"
              >
                {showAllRecord ? "Show less" : "Show all"}
                <ChevronDown
                  className={cn(
                    "size-4 transition-transform duration-200",
                    showAllRecord && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* Readiness: what the letter looks like right now. */}
            <div className="border-border-soft rounded-[6px] border bg-white px-3 py-2.5">
              <h2 className="text-text-secondary mb-0.5 text-xs font-semibold">
                Before you generate
              </h2>
              <ul className="divide-border-soft divide-y">
                <ChecklistRow status={lengthStatus} label="Length" value={lengthValue} />
                <ChecklistRow
                  status={donor ? (hasEmail ? "ok" : "warn") : "unknown"}
                  label="Email"
                  value={donor ? (hasEmail ? donor.email_address : "None on file") : "—"}
                >
                  {donor && !hasEmail && (
                    <p className="mt-1 text-xs leading-relaxed">
                      The PDF cannot be emailed to this donor.{" "}
                      <Link
                        href={`/donor-retn/donors/edit-donor?id=${donor.id}`}
                        className="cursor-pointer underline"
                      >
                        Add an email on the record
                      </Link>{" "}
                      or send it by post or by hand.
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
          </div>

          {/* Card footer */}
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            <div className="flex justify-end gap-2">
              <Link
                href="/donor-retn/donors"
                className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
              >
                Cancel
              </Link>
            </div>
          </div>
        </div>

        {/* Right card: preview or edit */}
        <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border print:overflow-visible print:rounded-none print:border-0 print:bg-transparent">
          <div
            role="tablist"
            aria-label="Letter view"
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              const next = mode === "preview" ? "edit" : "preview";
              setMode(next);
              document.getElementById(`letter-tab-${next}`)?.focus();
            }}
            className="no-print border-border-soft flex gap-1 border-b px-4"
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
                <>
                  {mode === "preview" && (
                    // The browser's print dialog has a "Save as PDF" destination.
                    <button
                      type="button"
                      onClick={() => window.print()}
                      disabled={!donor}
                      className={cn(
                        toggleClass,
                        "shrink-0 gap-2 bg-white disabled:cursor-not-allowed disabled:opacity-50",
                      )}
                    >
                      <Download className="size-4" aria-hidden="true" />
                      Download PDF
                    </button>
                  )}
                  {mode === "edit" && (
                    <button
                      type="button"
                      onClick={() => setEditedText(null)}
                      disabled={!hasEdits}
                      className={cn(
                        toggleClass,
                        "shrink-0 gap-2 bg-white whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white",
                      )}
                    >
                      <RotateCcw className="size-4" aria-hidden="true" />
                      Reset to template
                    </button>
                  )}
                </>
              }
              text={letterText}
              emptyMessage="Select a donor on the left to preview their renewal letter."
              selectText={promptToSelect}
              onTextSelected={() => setPromptToSelect(null)}
              onOverflowChange={setRunsPastOnePage}
              onTextChange={mode === "edit" ? (text) => setEditedText(text) : undefined}
            />
          </div>
          {mode === "edit" && (
            <p className="no-print text-text-secondary border-border-soft border-t px-4 py-2 text-xs">
              A blank line starts a new paragraph. Text between ** ** prints bold.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
