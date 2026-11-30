import type { DeliveryPreferenceEnum, DonorProfile, RenewalStatusEnum } from "@/types";
import type { OfficerContact } from "@/types/proposal";

// The donor fields a renewal letter needs, taken from the database type so
// this can never drift from the schema.
export type Donor = Pick<
  DonorProfile,
  | "id"
  | "donor_name"
  | "primary_contact_person"
  | "title_designation"
  | "email_address"
  | "delivery_address"
  | "target_campaign"
  | "engagement_status"
  | "assigned_officer"
>;

// A donor plus the amount of their latest pledge and the officer whose
// full_name equals donor_profiles.assigned_officer (null when none matches).
export type BuilderDonor = Donor & {
  latest_pledge: number | null;
  officer: OfficerContact | null;
};

// A saved renewal plus the donor fields the Send Renewal screen shows.
export type SendableRenewal = {
  id: number;
  status: RenewalStatusEnum;
  letter_text: string;
  letter_date: string;
  renewal_amount: number | null;
  delivery_preference: DeliveryPreferenceEnum | null;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  donor: Pick<
    DonorProfile,
    | "donor_name"
    | "primary_contact_person"
    | "email_address"
    | "delivery_address"
    | "target_campaign"
    | "assigned_officer"
  >;
};
