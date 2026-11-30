import type {
  DeliveryPreferenceEnum,
  ThankYouLetterStatusEnum,
  TreasuryClearanceStatusEnum,
} from "@/types";
import type { OfficerContact } from "@/types/proposal";
import type { BuilderTransaction, OpenLetter, SendableLetter } from "@/types/thank-you";

// The transaction and donor columns a thank-you letter needs, plus the transaction's
// certificate of donation (COD), if one exists. The caller filters to Dispatch Preparation
// with a real OR no. (see the Receipts page).
export const TRANSACTION_SELECT = `id, donor_id, campaign_name, amount_collected,
  deposit_clearance_date, official_receipt_no,
  donor_profiles ( donor_name, primary_contact_person, title_designation, email_address,
    delivery_address, assigned_officer ),
  certificate_of_donation ( certificate_no, issuance_date, delivery_preference )`;

// The columns of a saved letter the builder needs to reopen it.
export const OPEN_LETTER_SELECT = `id, transaction_id, letter_text, letter_date, signatory_name,
  delivery_preference`;

type DonorRow = {
  donor_name: string;
  primary_contact_person: string;
  title_designation: string | null;
  email_address: string | null;
  delivery_address: string | null;
  assigned_officer: string | null;
};

type CertificateRow = {
  certificate_no: string;
  issuance_date: string | null;
  delivery_preference: DeliveryPreferenceEnum | null;
};

type TransactionRow = {
  id: number;
  campaign_name: string;
  amount_collected: number | string;
  deposit_clearance_date: string | null;
  official_receipt_no: string;
  donor_profiles: DonorRow | DonorRow[] | null;
  certificate_of_donation: CertificateRow | CertificateRow[] | null;
};

// A joined table can come back as one object, an array of rows, or null, depending on how the
// tables are linked. This always gives the first row, or null.
function firstOf<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

// Turns one row from TRANSACTION_SELECT into the builder's transaction. The amount is a
// number even if the database sent it as text ("450000.00"). The officer is the one whose
// full_name equals the donor's assigned_officer (first match, as toBuilderDonor does).
export function toBuilderTransaction(raw: unknown, officers: OfficerContact[]): BuilderTransaction {
  const row = raw as TransactionRow;
  const donor = firstOf(row.donor_profiles);
  const certificate = firstOf(row.certificate_of_donation);
  return {
    id: row.id,
    donor_name: donor?.donor_name ?? "",
    primary_contact_person: donor?.primary_contact_person ?? "",
    title_designation: donor?.title_designation ?? null,
    delivery_address: donor?.delivery_address ?? null,
    email_address: donor?.email_address ?? null,
    campaign_name: row.campaign_name,
    amount_collected: Number(row.amount_collected),
    deposit_clearance_date: row.deposit_clearance_date,
    official_receipt_no: row.official_receipt_no,
    cod: certificate
      ? {
          certificate_no: certificate.certificate_no,
          issuance_date: certificate.issuance_date,
          delivery_preference: certificate.delivery_preference ?? "Email PDF (Softcopy)",
        }
      : null,
    officer: officers.find((o) => o.full_name === donor?.assigned_officer) ?? null,
  };
}

// Turns one row from OPEN_LETTER_SELECT into an OpenLetter (only the fields the builder uses).
export function toOpenLetter(raw: unknown): OpenLetter {
  const row = raw as OpenLetter;
  return {
    id: row.id,
    transaction_id: row.transaction_id,
    letter_text: row.letter_text,
    letter_date: row.letter_date,
    signatory_name: row.signatory_name,
    delivery_preference: row.delivery_preference,
  };
}

// The picker's search box: matches the donor name, OR no. or campaign, ignoring case and
// surrounding spaces. An empty search matches everything.
export function matchesTransactionQuery(tx: BuilderTransaction, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [tx.donor_name, tx.official_receipt_no, tx.campaign_name].some((field) =>
    field.toLowerCase().includes(q),
  );
}

// The columns the Send Receipt screen and its server action need: the letter, its transaction,
// the donor and the certificate number.
export const SENDABLE_LETTER_SELECT = `id, status, letter_text, letter_date, delivery_preference,
  dispatched_at, email_subject, email_body, cleared_amount,
  transactions ( id, official_receipt_no, campaign_name, treasury_clearance_status, fulfillment_date,
    donor_profiles ( donor_name, primary_contact_person, email_address, delivery_address ),
    certificate_of_donation ( certificate_no ) )`;

type SendableTransactionRow = {
  id: number;
  official_receipt_no: string;
  campaign_name: string;
  treasury_clearance_status: TreasuryClearanceStatusEnum;
  fulfillment_date: string | null;
  donor_profiles: SendableLetter["donor"] | SendableLetter["donor"][] | null;
  certificate_of_donation: { certificate_no: string } | { certificate_no: string }[] | null;
};

type SendableLetterRow = {
  id: number;
  status: ThankYouLetterStatusEnum;
  letter_text: string;
  letter_date: string;
  delivery_preference: DeliveryPreferenceEnum;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  cleared_amount: number | string | null;
  transactions: SendableTransactionRow | SendableTransactionRow[] | null;
};

// Turns one row from SENDABLE_LETTER_SELECT into a SendableLetter. The amount is a number even if
// the database sent it as text. Returns null when the letter has no transaction or no donor, so
// the caller shows "not found" instead of crashing.
export function toSendableLetter(raw: unknown): SendableLetter | null {
  const row = raw as SendableLetterRow;
  const transaction = firstOf(row.transactions);
  const donor = firstOf(transaction?.donor_profiles);
  if (!transaction || !donor) return null;
  return {
    id: row.id,
    status: row.status,
    letter_text: row.letter_text,
    letter_date: row.letter_date,
    delivery_preference: row.delivery_preference,
    dispatched_at: row.dispatched_at,
    email_subject: row.email_subject,
    email_body: row.email_body,
    cleared_amount: row.cleared_amount === null ? null : Number(row.cleared_amount),
    transaction: {
      id: transaction.id,
      official_receipt_no: transaction.official_receipt_no,
      campaign_name: transaction.campaign_name,
      treasury_clearance_status: transaction.treasury_clearance_status,
      fulfillment_date: transaction.fulfillment_date,
    },
    donor,
    certificate_no: firstOf(transaction.certificate_of_donation)?.certificate_no ?? null,
  };
}
