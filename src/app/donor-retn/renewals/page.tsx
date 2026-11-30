import { Suspense } from "react";
import { connection } from "next/server";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RenewalBuilder } from "@/components/renewals/RenewalBuilder";
import { getNavbarPreset, moduleName } from "@/app/donor-retn/struct";
import { createClient } from "@/lib/supabase/server";
import {
  DONOR_SELECT,
  OFFICER_SELECT,
  toBuilderDonor,
  toOfficerContact,
} from "@/lib/renewals-data";
import type { Signatory } from "@/types/proposal";
import RenewalsSkeleton from "./skeleton";

// Same tab title the other Donor Retention pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Renewals` };

type SearchParams = Promise<{ donorId?: string; id?: string }>;

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function RenewalBuilderLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { donorId, id } = await searchParams;
  const targetId = donorId ?? id;
  const supabase = await createClient();

  const [donorsResult, officersResult, signatoriesResult] = await Promise.all([
    supabase
      .from("donor_profiles")
      .select(DONOR_SELECT)
      .order("donor_name")
      .order("transaction_date", { referencedTable: "transactions", ascending: false })
      .order("id", { referencedTable: "transactions", ascending: false })
      .limit(1, { referencedTable: "transactions" }),
    supabase.from("officer_profiles").select(OFFICER_SELECT),
    supabase
      .from("officer_profiles")
      .select("id, full_name, job_title")
      .eq("is_signatory", true)
      .order("full_name"),
  ]);

  const loadError = donorsResult.error ?? officersResult.error ?? signatoriesResult.error;
  if (loadError) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load donors or officers: {loadError.message}
      </p>
    );
  }

  const officers = (officersResult.data ?? []).map(toOfficerContact);
  const donors = (donorsResult.data ?? []).map((row) => toBuilderDonor(row, officers));
  const signatories: Signatory[] = (signatoriesResult.data ?? []).map((s) => ({
    id: String(s.id),
    name: s.full_name,
    title: s.job_title ?? "",
  }));

  // Pre-select from ?donorId= or ?id=.
  const initialDonorId = donors.find((d) => String(d.id) === targetId)?.id;

  return (
    <RenewalBuilder donors={donors} signatories={signatories} initialDonorId={initialDonorId} />
  );
}

export default function RenewalsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    // Highlights the "Renewals" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="no-print flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">New renewal letter</h1>
        </div>

        <Suspense fallback={<RenewalsSkeleton />}>
          <RenewalBuilderLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
