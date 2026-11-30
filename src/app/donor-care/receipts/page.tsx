import { Suspense } from "react";
import { connection } from "next/server";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ThankYouBuilder } from "@/components/receipts/ThankYouBuilder";
import { getNavbarPreset, moduleName } from "@/app/donor-care/struct";
import { createClient } from "@/lib/supabase/server";
import { OFFICER_SELECT, toOfficerContact } from "@/lib/renewals-data";
import {
  OPEN_LETTER_SELECT,
  TRANSACTION_SELECT,
  toBuilderTransaction,
  toOpenLetter,
} from "@/lib/thank-you-data";
import type { Signatory } from "@/types/proposal";
import ReceiptsSkeleton from "./skeleton";

// Same tab title the other Donor Care pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Receipts` };

type SearchParams = Promise<{ transactionId?: string | string[] }>;

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function ThankYouBuilderLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { transactionId } = await searchParams;
  const supabase = await createClient();

  const [transactionsResult, officersResult, signatoriesResult, lettersResult] = await Promise.all(
    [
      // Only transactions waiting for their letter: Dispatch Preparation with a real OR no.
      supabase
        .from("transactions")
        .select(TRANSACTION_SELECT)
        .eq("treasury_clearance_status", "Dispatch Preparation")
        .not("official_receipt_no", "like", "PENDING-%")
        .order("deposit_clearance_date", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false }),
      supabase.from("officer_profiles").select(OFFICER_SELECT),
      supabase
        .from("officer_profiles")
        .select("id, full_name, job_title")
        .eq("is_signatory", true)
        .order("full_name"),
      // Saved letters that were not sent yet (at most one per transaction).
      supabase.from("thank_you_letters").select(OPEN_LETTER_SELECT).eq("status", "Generated"),
    ],
  );

  const loadError =
    transactionsResult.error ??
    officersResult.error ??
    signatoriesResult.error ??
    lettersResult.error;
  if (loadError) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load transactions or officers: {loadError.message}
      </p>
    );
  }

  const officers = (officersResult.data ?? []).map(toOfficerContact);
  const transactions = (transactionsResult.data ?? []).map((row) =>
    toBuilderTransaction(row, officers),
  );
  const openLetters = (lettersResult.data ?? []).map(toOpenLetter);
  const signatories: Signatory[] = (signatoriesResult.data ?? []).map((s) => ({
    id: String(s.id),
    name: s.full_name,
    title: s.job_title ?? "",
  }));

  // Pre-select from ?transactionId=. Anything that is not a whole number in the list
  // (letters, a Finalized transaction, a missing id) is "not ready", never an error.
  const raw = typeof transactionId === "string" ? transactionId.trim() : "";
  const requestedId = Number(raw);
  const initialTransactionId =
    raw !== "" && Number.isInteger(requestedId) && transactions.some((t) => t.id === requestedId)
      ? requestedId
      : undefined;
  const notReady = raw !== "" && initialTransactionId === undefined;

  return (
    <ThankYouBuilder
      transactions={transactions}
      signatories={signatories}
      openLetters={openLetters}
      initialTransactionId={initialTransactionId}
      notReady={notReady}
    />
  );
}

export default function ReceiptsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    // Highlights the "Receipts" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">New thank-you letter</h1>
        </div>

        <Suspense fallback={<ReceiptsSkeleton />}>
          <ThankYouBuilderLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
