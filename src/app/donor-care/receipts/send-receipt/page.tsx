import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SendThankYouForm } from "@/components/receipts/SendThankYouForm";
import { getNavbarPreset, moduleName } from "@/app/donor-care/struct";
import { getMailMode } from "@/lib/mail";
import { SENDABLE_LETTER_SELECT, toSendableLetter } from "@/lib/thank-you-data";
import { buildEmailBody, buildEmailSubject } from "@/lib/thank-you-email";
import { createClient } from "@/lib/supabase/server";
import ReceiptsSkeleton from "../skeleton";

// Same tab title the other Donor Care pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Send Receipt` };

type SearchParams = Promise<{ letterId?: string }>;

function LetterNotFound({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-5 space-y-3 text-sm">
      <p>{message}</p>
      <Link
        href="/donor-care/receipts"
        className="text-brand-primary cursor-pointer underline"
      >
        Back to the receipts builder
      </Link>
    </div>
  );
}

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function SendReceiptLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { letterId } = await searchParams;
  const missing =
    "That letter was not found. Generate one from the receipts builder first.";
  if (!letterId || !/^\d+$/.test(letterId)) {
    return <LetterNotFound message={missing} />;
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const [letterResult, accountResult] = await Promise.all([
    supabase
      .from("thank_you_letters")
      .select(SENDABLE_LETTER_SELECT)
      .eq("id", letterId)
      .maybeSingle(),
    supabase
      .from("user_accounts")
      .select("officer_profiles ( full_name, job_title )")
      .eq("auth_user_id", auth.user?.id ?? "")
      .maybeSingle(),
  ]);

  if (letterResult.error) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load the letter: {letterResult.error.message}
      </p>
    );
  }
  const letter = letterResult.data ? toSendableLetter(letterResult.data) : null;
  if (!letter) return <LetterNotFound message={missing} />;

  // The officer who is signed in ends the email.
  const profile = (
    accountResult.data as {
      officer_profiles: { full_name: string; job_title: string | null } | null;
    } | null
  )?.officer_profiles;
  const template = {
    subject: buildEmailSubject(letter.donor.donor_name),
    body: buildEmailBody({
      contact: letter.donor.primary_contact_person,
      donorName: letter.donor.donor_name,
      campaign: letter.transaction.campaign_name,
      amount: letter.cleared_amount ?? 0,
      orNo: letter.transaction.official_receipt_no,
      certificateNo: letter.certificate_no,
      senderName: profile?.full_name ?? "[your name]",
      senderTitle: profile?.job_title ?? null,
    }),
  };

  return (
    <SendThankYouForm letter={letter} template={template} mailMode={getMailMode()} />
  );
}

export default function SendReceiptPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    // Highlights the "Receipts" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="no-print flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">Send receipt</h1>
        </div>

        <Suspense fallback={<ReceiptsSkeleton />}>
          <SendReceiptLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
