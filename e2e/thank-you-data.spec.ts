import { test, expect } from "@playwright/test";
import { toOfficerContact } from "../src/lib/renewals-data";
import {
  matchesTransactionQuery,
  toBuilderTransaction,
  toOpenLetter,
} from "../src/lib/thank-you-data";
import type { BuilderTransaction } from "../src/types/thank-you";

// Pure-function tests: no browser, no database.

const officer = toOfficerContact({
  id: 7,
  full_name: "Rye Zotomayor",
  job_title: "Donor Care Specialist",
  phone_number: "0917",
  user_accounts: { email_address: "rye.zotomayor@caritas.mnl", user_role: "Donor Care Officer" },
});

const certificate = {
  certificate_no: "COD-2026-017",
  issuance_date: "2026-11-20",
  delivery_preference: "Postal Mail",
};

const row = {
  id: 101,
  donor_id: 5,
  campaign_name: "Institute for Stewardship",
  amount_collected: "450000.00",
  deposit_clearance_date: "2026-11-12",
  official_receipt_no: "OR-2026-0412",
  donor_profiles: {
    donor_name: "PHINMA Foundation",
    primary_contact_person: "Elena Jimenez",
    title_designation: "President",
    email_address: "elena@phinma.test",
    delivery_address: "1 Ayala Ave, Makati",
    assigned_officer: "Rye Zotomayor",
  },
  certificate_of_donation: [certificate],
};

test("maps a joined row", () => {
  const tx = toBuilderTransaction(row, [officer]);
  expect(tx.id).toBe(101);
  expect(tx.amount_collected).toBe(450000);
  expect(typeof tx.amount_collected).toBe("number");
  expect(tx.donor_name).toBe("PHINMA Foundation");
  expect(tx.primary_contact_person).toBe("Elena Jimenez");
  expect(tx.title_designation).toBe("President");
  expect(tx.delivery_address).toBe("1 Ayala Ave, Makati");
  expect(tx.campaign_name).toBe("Institute for Stewardship");
  expect(tx.official_receipt_no).toBe("OR-2026-0412");
  expect(tx.deposit_clearance_date).toBe("2026-11-12");
  expect(tx.cod).toEqual({
    certificate_no: "COD-2026-017",
    issuance_date: "2026-11-20",
    delivery_preference: "Postal Mail",
  });
  expect(tx.officer?.id).toBe(7);
  // The joined tables are flattened away.
  expect("donor_profiles" in tx).toBe(false);
  expect("certificate_of_donation" in tx).toBe(false);
});

test("the certificate can be an object, an empty array or null", () => {
  const asObject = toBuilderTransaction({ ...row, certificate_of_donation: certificate }, []);
  const asEmptyArray = toBuilderTransaction({ ...row, certificate_of_donation: [] }, []);
  const asNull = toBuilderTransaction({ ...row, certificate_of_donation: null }, []);
  expect(asObject.cod?.certificate_no).toBe("COD-2026-017");
  expect(asEmptyArray.cod).toBeNull();
  expect(asNull.cod).toBeNull();
});

test("a certificate without a delivery preference falls back to Email PDF", () => {
  const tx = toBuilderTransaction(
    { ...row, certificate_of_donation: [{ ...certificate, delivery_preference: null }] },
    [],
  );
  expect(tx.cod?.delivery_preference).toBe("Email PDF (Softcopy)");
});

test("an unmatched specialist gives officer null", () => {
  const tx = toBuilderTransaction(
    { ...row, donor_profiles: { ...row.donor_profiles, assigned_officer: "Someone Else" } },
    [officer],
  );
  expect(tx.officer).toBeNull();
});

test("the donor can come back as a one-element array", () => {
  const tx = toBuilderTransaction({ ...row, donor_profiles: [row.donor_profiles] }, [officer]);
  expect(tx.donor_name).toBe("PHINMA Foundation");
});

test("toOpenLetter keeps the saved fields", () => {
  const letter = toOpenLetter({
    id: 3,
    transaction_id: 101,
    letter_text: "Dear Elena Jimenez,",
    letter_date: "2026-11-30",
    signatory_name: "Fr. Anton C.T. Pascual",
    delivery_preference: "Hand Delivered",
    created_by: 9,
  });
  expect(letter).toEqual({
    id: 3,
    transaction_id: 101,
    letter_text: "Dear Elena Jimenez,",
    letter_date: "2026-11-30",
    signatory_name: "Fr. Anton C.T. Pascual",
    delivery_preference: "Hand Delivered",
  });
});

test("matchesTransactionQuery matches donor, OR no. and campaign, ignoring case", () => {
  const tx: BuilderTransaction = toBuilderTransaction(row, [officer]);
  expect(matchesTransactionQuery(tx, "phinma")).toBe(true);
  expect(matchesTransactionQuery(tx, "or-2026-0412")).toBe(true);
  expect(matchesTransactionQuery(tx, "STEWARDSHIP")).toBe(true);
  expect(matchesTransactionQuery(tx, "  phinma  ")).toBe(true);
  expect(matchesTransactionQuery(tx, "")).toBe(true);
  expect(matchesTransactionQuery(tx, "   ")).toBe(true);
  expect(matchesTransactionQuery(tx, "ayala corp")).toBe(false);
});
