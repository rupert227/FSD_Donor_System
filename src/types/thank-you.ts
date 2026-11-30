import type {
  DeliveryPreferenceEnum,
  ThankYouLetterStatusEnum,
  TreasuryClearanceStatusEnum,
} from "@/types";
import type { OfficerContact } from "@/types/proposal";

// One transaction that is ready for its thank-you letter (Dispatch Preparation), with the
// donor, the optional certificate (COD) and the officer the letter needs. Built from the
// database rows by toBuilderTransaction in src/lib/thank-you-data.ts.
export type BuilderTransaction = {
  id: number;
  donor_name: string;
  primary_contact_person: string;
  title_designation: string | null;
  delivery_address: string | null;
  email_address: string | null;
  campaign_name: string;
  // What was actually collected (transactions.amount_collected), not the pledge.
  amount_collected: number;
  // ISO date (2026-11-12), or null when the deposit has no clearance date.
  deposit_clearance_date: string | null;
  official_receipt_no: string;
  // The certificate of donation, or null when none was requested.
  cod: {
    certificate_no: string;
    issuance_date: string | null;
    delivery_preference: DeliveryPreferenceEnum;
  } | null;
  // The officer whose full_name equals the donor's assigned_officer (null when none matches).
  officer: OfficerContact | null;
};

// A saved letter that has not been sent yet (status Generated). Reopened by the builder
// instead of creating a second one.
export type OpenLetter = {
  id: number;
  transaction_id: number;
  letter_text: string;
  letter_date: string;
  signatory_name: string;
  delivery_preference: DeliveryPreferenceEnum;
};

// A saved letter plus the transaction, donor and certificate fields the Send Receipt screen shows.
// Built from the database row by toSendableLetter in src/lib/thank-you-data.ts.
export type SendableLetter = {
  id: number;
  status: ThankYouLetterStatusEnum;
  letter_text: string;
  letter_date: string;
  delivery_preference: DeliveryPreferenceEnum;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  // What the letter thanks the donor for (copied from the transaction when the letter was saved).
  cleared_amount: number | null;
  transaction: {
    id: number;
    official_receipt_no: string;
    campaign_name: string;
    treasury_clearance_status: TreasuryClearanceStatusEnum;
    fulfillment_date: string | null;
  };
  donor: {
    donor_name: string;
    primary_contact_person: string;
    email_address: string | null;
    delivery_address: string | null;
  };
  // The certificate of donation, or null when none was requested.
  certificate_no: string | null;
};
