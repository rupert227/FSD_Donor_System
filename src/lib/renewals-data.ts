import type { UserAccount } from "@/types";
import type { OfficerContact } from "@/types/proposal";
import type { BuilderDonor, Donor } from "@/types/renewal";

// The donor columns a letter needs, plus that donor's transactions. The caller
// must order the embedded transactions newest first and limit them to 1:
//   .order("transaction_date", { referencedTable: "transactions", ascending: false })
//   .order("id", { referencedTable: "transactions", ascending: false })
//   .limit(1, { referencedTable: "transactions" })
export const DONOR_SELECT = `id, donor_name, primary_contact_person, title_designation,
  email_address, delivery_address, target_campaign, engagement_status, assigned_officer,
  transactions ( id, amount_pledge, transaction_date )`;

// Officers with the email and role of their linked account. donor_profiles has only the
// officer's NAME (free text), so the builder matches it to full_name.
export const OFFICER_SELECT = `id, full_name, job_title, phone_number,
  user_accounts ( email_address, user_role )`;

type OfficerRow = {
  id: number;
  full_name: string;
  job_title: string | null;
  phone_number: string | null;
  user_accounts: { email_address: string; user_role: string } | null;
};

export function toOfficerContact(raw: unknown): OfficerContact {
  const o = raw as OfficerRow;
  return {
    id: o.id,
    full_name: o.full_name,
    job_title: o.job_title,
    phone_number: o.phone_number,
    email_address: o.user_accounts?.email_address ?? null,
    user_role: (o.user_accounts?.user_role as UserAccount["user_role"]) ?? null,
  };
}

// Turns one row from DONOR_SELECT into the builder's donor. If two officers share
// a name the first one is used.
export function toBuilderDonor(raw: unknown, officers: OfficerContact[]): BuilderDonor {
  const { transactions, ...row } = raw as Record<string, unknown> & {
    transactions: { amount_pledge: number | string }[] | null;
  };
  const donor = row as unknown as Donor;
  const pledge = transactions?.[0]?.amount_pledge;
  return {
    ...donor,
    latest_pledge: pledge === undefined || pledge === null ? null : Number(pledge),
    officer: officers.find((o) => o.full_name === donor.assigned_officer) ?? null,
  };
}
