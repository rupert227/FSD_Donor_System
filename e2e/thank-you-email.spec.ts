import { test, expect } from "@playwright/test";
import { buildEmailBody, buildEmailSubject } from "../src/lib/thank-you-email";

// Pure-function tests: no browser, no database.

test("the subject names the donor", () => {
  expect(buildEmailSubject("Phinma Foundation")).toBe(
    "Thank you for your gift to Caritas Manila: Phinma Foundation",
  );
});

const details = {
  contact: "Mr. Jose Perfecto",
  donorName: "Phinma Foundation",
  campaign: "Health and Disaster Relief",
  amount: 1200000,
  orNo: "OR-2026-8841",
  certificateNo: "COD-2026-0419",
  senderName: "Jane Reyes",
  senderTitle: "Donor Care Officer",
};

test("the body greets the contact and names the donor, amount, campaign and OR number", () => {
  const body = buildEmailBody(details);
  expect(body.startsWith("Dear Mr. Perfecto,")).toBe(true);
  expect(body).toContain("Greetings of Peace and Compassion from Caritas Manila!");
  expect(body).toContain("thank-you letter for Phinma Foundation");
  expect(body).toContain("1,200,000.00");
  expect(body).toContain("Health and Disaster Relief");
  expect(body).toContain("Official Receipt (OR) No. OR-2026-8841");
});

test("the body mentions the certificate when there is one, and leaves it out when there is none", () => {
  expect(buildEmailBody(details)).toContain("Certificate of Donation No. COD-2026-0419");
  expect(buildEmailBody({ ...details, certificateNo: null })).not.toContain("Certificate of Donation");
});

test("the body signs off with the sender", () => {
  expect(
    buildEmailBody(details).endsWith(
      "In opus interesti,\nJane Reyes\nDonor Care Officer\nCaritas Manila",
    ),
  ).toBe(true);
});

test("the body leaves out the sender's title when there is none", () => {
  const body = buildEmailBody({ ...details, senderTitle: null });
  expect(body.endsWith("In opus interesti,\nJane Reyes\nCaritas Manila")).toBe(true);
});
