import { test, expect } from "@playwright/test";
import { toBuilderDonor, toOfficerContact } from "../src/lib/renewals-data";
import { proposalFileName, letterFileName } from "../src/lib/letter";
import {
  buildRenewalText,
  parseAmount,
  renewalFileName,
  renewalTemplates,
} from "../src/lib/renewal-letter";
import type { BuilderDonor } from "../src/types/renewal";

// Pure-function tests: no browser, no database.

const officerRow = {
  id: 7,
  full_name: "Clarisse Cariaga",
  job_title: "Senior Officer for Donor Retention",
  phone_number: "0917",
  user_accounts: { email_address: "clarisse.cariaga@caritas.mnl", user_role: "Retention Officer" },
};

const donorRow = {
  id: 1,
  donor_name: "Phinma Foundation",
  primary_contact_person: "Mr. Jose Perfecto",
  title_designation: "President",
  email_address: "jose@phinma.test",
  delivery_address: "1 Ayala Ave, Makati",
  target_campaign: "Institute for Stewardship",
  engagement_status: "Uncontacted",
  assigned_officer: "Clarisse Cariaga",
  transactions: [{ amount_pledge: "50000.00", transaction_date: "2026-05-01", id: 9 }],
};

test("toOfficerContact keeps the email and role from the linked account", () => {
  const o = toOfficerContact(officerRow);
  expect(o.full_name).toBe("Clarisse Cariaga");
  expect(o.email_address).toBe("clarisse.cariaga@caritas.mnl");
  expect(o.user_role).toBe("Retention Officer");
});

test("toOfficerContact copes with an officer who has no account", () => {
  const o = toOfficerContact({ ...officerRow, user_accounts: null });
  expect(o.email_address).toBeNull();
  expect(o.user_role).toBeNull();
});

test("toBuilderDonor takes the latest pledge as a number and removes transactions", () => {
  const d = toBuilderDonor(donorRow, [toOfficerContact(officerRow)]);
  expect(d.latest_pledge).toBe(50000);
  expect("transactions" in d).toBe(false);
  expect(d.donor_name).toBe("Phinma Foundation");
});

test("toBuilderDonor matches the officer by name", () => {
  const d = toBuilderDonor(donorRow, [toOfficerContact(officerRow)]);
  expect(d.officer?.id).toBe(7);
});

test("toBuilderDonor gives null for no pledge and no matching officer", () => {
  const d = toBuilderDonor({ ...donorRow, transactions: [], assigned_officer: "Nobody" }, [
    toOfficerContact(officerRow),
  ]);
  expect(d.latest_pledge).toBeNull();
  expect(d.officer).toBeNull();
});

// ---- Task 3: the letter engine ----

const signatory = { id: "a", name: "Fr. Anton C.T. Pascual", title: "Executive Director" };
const officer = toOfficerContact(officerRow);
const donor: BuilderDonor = { ...toBuilderDonor(donorRow, [officer]) };

test("proposal file names are unchanged by the refactor", () => {
  expect(proposalFileName("Ayala Foundation", "2026-11-10")).toBe("Proposal_Ayala_Foundation_2026.pdf");
  expect(proposalFileName("", "2026-11-10")).toBe("Proposal_2026.pdf");
});

test("renewal file name uses the Renewal prefix", () => {
  expect(renewalFileName("Phinma Foundation", "2026-11-25")).toBe("Renewal_Phinma_Foundation_2026.pdf");
  expect(letterFileName("Renewal", "Café del Mar", "2026-01-02")).toBe("Renewal_Cafe_del_Mar_2026.pdf");
});

test("parseAmount accepts pesos, commas and rejects junk", () => {
  expect(parseAmount("₱50,000.50")).toBe(50000.5);
  expect(parseAmount(" 1200 ")).toBe(1200);
  expect(parseAmount("")).toBeNull();
  expect(parseAmount("abc")).toBeNull();
  expect(parseAmount("0")).toBeNull();
  expect(parseAmount("-5")).toBeNull();
});

test("the renewal letter fills in the donor's record", () => {
  const text = buildRenewalText(donor, renewalTemplates[0], signatory, "November 25, 2026", 50000);
  expect(text.startsWith("November 25, 2026")).toBe(true);
  expect(text).toContain("**Mr. Jose Perfecto**\nPresident\nPhinma Foundation\n1 Ayala Ave, Makati");
  expect(text).toContain("Dear Mr. Perfecto,");
  expect(text).toContain("**₱50,000.00**");
  expect(text).toContain("Institute for Stewardship");
  expect(text).toContain("Clarisse Cariaga");
  expect(text).toContain("**Senior Officer for Donor Retention**");
  expect(text).toContain("clarisse.cariaga@caritas.mnl");
  expect(text.endsWith("**Fr. Anton C.T. Pascual**\nExecutive Director")).toBe(true);
  expect(text).not.toMatch(/\{\w+\}/); // no unfilled placeholder
  expect(text).not.toMatch(/\[[^\]]+\]/); // no prompt left
});

test("a missing amount, officer title and email become prompts", () => {
  const bare: BuilderDonor = { ...donor, officer: null, latest_pledge: null };
  const text = buildRenewalText(bare, renewalTemplates[0], signatory, "[date]", null);
  expect(text).toContain("[renewal amount]");
  expect(text).toContain("[officer title]");
  expect(text).toContain("[officer email]");
  expect(text).toContain("Clarisse Cariaga"); // falls back to assigned_officer text
});

test("the officer title falls back to the role title", () => {
  const noTitle: BuilderDonor = { ...donor, officer: { ...officer, job_title: null } };
  const text = buildRenewalText(noTitle, renewalTemplates[0], signatory, "x", 1000);
  expect(text).toContain("**Donor Retention Officer**");
});

test("a contact with no honorific gets the full name", () => {
  const plain: BuilderDonor = { ...donor, primary_contact_person: "Maria Santos" };
  const text = buildRenewalText(plain, renewalTemplates[0], signatory, "x", 1000);
  expect(text).toContain("Dear Maria Santos,");
});
