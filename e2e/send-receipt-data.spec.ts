import { test, expect } from "@playwright/test";
import { toSendableLetter } from "../src/lib/thank-you-data";

// Pure-function tests: no browser, no database.

const txRow = {
  id: 521,
  official_receipt_no: "OR-2026-8841",
  campaign_name: "Health and Disaster Relief",
  treasury_clearance_status: "Dispatch Preparation",
  fulfillment_date: null,
  donor_profiles: {
    donor_name: "Phinma Foundation",
    primary_contact_person: "Mr. Jose Perfecto",
    email_address: "p.perfecto@phinma.com.ph",
    delivery_address: "Makati City",
  },
  certificate_of_donation: [{ certificate_no: "COD-2026-0419" }],
};

const letterRow = {
  id: 7,
  status: "Generated",
  letter_text: "Dear Mr. Perfecto,",
  letter_date: "2026-11-30",
  delivery_preference: "Email PDF (Softcopy)",
  dispatched_at: null,
  email_subject: null,
  email_body: null,
  cleared_amount: "450000.00",
  transactions: txRow,
};

test("builds the sendable letter, with the amount as a number and the certificate number", () => {
  const letter = toSendableLetter(letterRow)!;
  expect(letter.id).toBe(7);
  expect(letter.cleared_amount).toBe(450000);
  expect(letter.transaction.official_receipt_no).toBe("OR-2026-8841");
  expect(letter.donor.donor_name).toBe("Phinma Foundation");
  expect(letter.certificate_no).toBe("COD-2026-0419");
});

test("accepts a transaction or a donor that comes back as a one-item list", () => {
  const letter = toSendableLetter({
    ...letterRow,
    transactions: [{ ...txRow, donor_profiles: [txRow.donor_profiles] }],
  })!;
  expect(letter.donor.primary_contact_person).toBe("Mr. Jose Perfecto");
});

test("has no certificate number when there is no certificate", () => {
  const letter = toSendableLetter({
    ...letterRow,
    transactions: { ...txRow, certificate_of_donation: [] },
  })!;
  expect(letter.certificate_no).toBeNull();
});

test("returns null when the letter has no transaction or no donor", () => {
  expect(toSendableLetter({ ...letterRow, transactions: null })).toBeNull();
  expect(
    toSendableLetter({ ...letterRow, transactions: { ...txRow, donor_profiles: null } }),
  ).toBeNull();
});
