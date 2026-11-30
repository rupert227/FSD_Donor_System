import { test, expect } from "@playwright/test";
import {
  DEFAULT_SIGNATORY,
  buildThankYouText,
  thankYouFileName,
  thankYouTemplates,
} from "../src/lib/thank-you-letter";
import type { DeliveryPreferenceEnum } from "../src/types";
import type { BuilderTransaction } from "../src/types/thank-you";

// Pure-function tests: no browser, no database.

const template = thankYouTemplates[0];
const DATE = "November 30, 2026";

const tx: BuilderTransaction = {
  id: 101,
  donor_name: "PHINMA Foundation",
  primary_contact_person: "Elena Jimenez",
  title_designation: "President",
  delivery_address: "1 Ayala Ave, Makati",
  email_address: "elena@phinma.test",
  campaign_name: "Institute for Stewardship",
  amount_collected: 450000,
  deposit_clearance_date: "2026-11-12",
  official_receipt_no: "OR-2026-0412",
  cod: {
    certificate_no: "COD-2026-017",
    issuance_date: "2026-11-20",
    delivery_preference: "Email PDF (Softcopy)",
  },
  officer: {
    id: 7,
    full_name: "Rye Zotomayor",
    job_title: "Donor Care Specialist",
    phone_number: "0917",
    email_address: "rye.zotomayor@caritas.mnl",
    user_role: "Donor Care Officer",
  },
};

const build = (t: BuilderTransaction, delivery: DeliveryPreferenceEnum = "Email PDF (Softcopy)") =>
  buildThankYouText(t, template, DEFAULT_SIGNATORY, DATE, delivery);

test("the template id is standard-thank-you", () => {
  expect(template.id).toBe("standard-thank-you");
});

test("with a certificate and email delivery", () => {
  const text = build(tx);
  expect(text).toContain("Dear Elena Jimenez,");
  expect(text).toContain("**₱450,000.00**");
  expect(text).toContain("received and cleared on November 12, 2026");
  expect(text).toContain("This letter acknowledges our Official Receipt (OR) No. **OR-2026-0412** for your donation.");
  expect(text).toContain(
    "Your Certificate of Donation No. **COD-2026-017**, issued on November 20, 2026, is on file with us for BIR tax-deduction purposes. We will gladly send a copy on request.",
  );
  // Only the letter is attached to the email, so the text must not say the receipt or certificate is.
  expect(text).not.toMatch(/attach/i);
  expect(text.endsWith("**Fr. Anton C.T. Pascual**\nExecutive Director")).toBe(true);
});

test("postal mail and hand delivery say Enclosed", () => {
  for (const delivery of ["Postal Mail", "Hand Delivered"] as const) {
    const text = build(tx, delivery);
    expect(text).toContain("Enclosed is our Official Receipt");
    expect(text).toContain("We also enclose Certificate of Donation");
    expect(text).not.toContain("Attached");
  }
});

test("no certificate leaves the COD sentence out", () => {
  const text = build({ ...tx, cod: null });
  expect(text).not.toContain("Certificate of Donation");
  expect(text).not.toMatch(/ {2}/);
  expect(text).not.toContain("{");
  expect(text).not.toContain("[");
});

test("a certificate without an issuance date leaves out the issued-on phrase", () => {
  const text = build({ ...tx, cod: { ...tx.cod!, issuance_date: null } });
  expect(text).toContain("Your Certificate of Donation No. **COD-2026-017** is on file with us");
  expect(text).not.toContain("issued on");
});

test("no clearance date leaves the clause out", () => {
  const text = build({ ...tx, deposit_clearance_date: null });
  expect(text).not.toContain("cleared on");
  expect(text).toContain("gift of **₱450,000.00** to **Institute for Stewardship**. Because of partners");
});

test("missing specialist details become prompts", () => {
  const text = build({ ...tx, officer: null });
  expect(text).toContain("[specialist name]");
  expect(text).toContain("[specialist title]");
  expect(text).toContain("[specialist email]");
});

test("the specialist title falls back to the role title", () => {
  const text = build({ ...tx, officer: { ...tx.officer!, job_title: null } });
  expect(text).toContain("**Donor Care Officer**");
  expect(text).not.toContain("[specialist title]");
});

test("the recipient block skips empty lines", () => {
  const text = build({ ...tx, title_designation: null, delivery_address: null });
  const recipient = text.split("\n\n")[1];
  expect(recipient).toBe("**Elena Jimenez**\nPHINMA Foundation");
});

test("the collected amount is used, not a pledge", () => {
  expect(build({ ...tx, amount_collected: 380000 })).toContain("**₱380,000.00**");
});

test("no text is wrapped in four asterisks (bold applied twice)", () => {
  expect(build(tx)).not.toContain("****");
  expect(build({ ...tx, cod: null, officer: null })).not.toContain("****");
});

test("thankYouFileName makes a safe Receipt_<Donor>_<year>.pdf", () => {
  expect(thankYouFileName("PHINMA Foundation", "2026-11-30")).toBe(
    "Receipt_PHINMA_Foundation_2026.pdf",
  );
  expect(thankYouFileName("Peña & Sons", "2026-11-30")).toBe("Receipt_Pena_Sons_2026.pdf");
});
