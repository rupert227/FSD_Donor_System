import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SendRenewalForm } from "@/components/renewals/SendRenewalForm";
import { getNavbarPreset, moduleName } from "@/app/donor-retn/struct";
import { getMailMode } from "@/lib/mail";
import { buildEmailBody, buildEmailSubject } from "@/lib/renewal-email";
import { createClient } from "@/lib/supabase/server";
import type { DeliveryPreferenceEnum, RenewalStatusEnum } from "@/types";
import type { SendableRenewal } from "@/types/renewal";
import RenewalsSkeleton from "../skeleton";

// Same tab title the other Donor Retention pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Send Renewal` };

type SearchParams = Promise<{ renewalId?: string }>;

const RENEWAL_SELECT = `id, status, letter_text, letter_date, renewal_amount, delivery_preference,
  dispatched_at, email_subject, email_body,
  donor_profiles ( donor_name, primary_contact_person, email_address, delivery_address, target_campaign, assigned_officer )`;

type RenewalRow = {
  id: number;
  status: RenewalStatusEnum;
  letter_text: string;
  letter_date: string;
  renewal_amount: number | string | null;
  delivery_preference: DeliveryPreferenceEnum | null;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  donor_profiles: SendableRenewal["donor"];
};

function RenewalNotFound({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-5 space-y-3 text-sm">
      <p>{message}</p>
      <Link
        href="/donor-retn/renewals"
        className="text-brand-primary cursor-pointer underline"
      >
        Back to the renewal builder
      </Link>
    </div>
  );
}

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function SendRenewalLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { renewalId } = await searchParams;
  const missing =
    "That renewal was not found. Generate one from the renewal builder first.";
  if (!renewalId || !/^\d+$/.test(renewalId)) {
    return <RenewalNotFound message={missing} />;
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const [renewalResult, accountResult] = await Promise.all([
    supabase
      .from("renewals")
      .select(RENEWAL_SELECT)
      .eq("id", renewalId)
      .maybeSingle(),
    supabase
      .from("user_accounts")
      .select("officer_profiles ( full_name, job_title )")
      .eq("auth_user_id", auth.user?.id ?? "")
      .maybeSingle(),
  ]);

  if (renewalResult.error) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load the renewal: {renewalResult.error.message}
      </p>
    );
  }
  if (!renewalResult.data) return <RenewalNotFound message={missing} />;

  const { donor_profiles, renewal_amount, ...rest } =
    renewalResult.data as unknown as RenewalRow;
  const renewal: SendableRenewal = {
    ...rest,
    renewal_amount: renewal_amount === null ? null : Number(renewal_amount),
    donor: donor_profiles,
  };

  // The officer who is signed in ends the email.
  const profile = (
    accountResult.data as {
      officer_profiles: { full_name: string; job_title: string | null } | null;
    } | null
  )?.officer_profiles;
  const template = {
    subject: buildEmailSubject(renewal.donor.donor_name),
    body: buildEmailBody({
      contact: renewal.donor.primary_contact_person,
      donorName: renewal.donor.donor_name,
      campaign: renewal.donor.target_campaign,
      senderName: profile?.full_name ?? "[your name]",
      senderTitle: profile?.job_title ?? null,
    }),
  };

  return (
    <SendRenewalForm
      renewal={renewal}
      template={template}
      mailMode={getMailMode()}
    />
  );
}

export default function SendRenewalPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    // Highlights the "Renewals" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">Send renewal</h1>
        </div>

        <Suspense fallback={<RenewalsSkeleton />}>
          <SendRenewalLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
