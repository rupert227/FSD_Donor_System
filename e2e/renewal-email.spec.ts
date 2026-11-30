import { test, expect } from "@playwright/test";
import { buildEmailBody, buildEmailSubject } from "../src/lib/renewal-email";

// Pure-function tests: no browser, no database.

test("the subject names the donor", () => {
  expect(buildEmailSubject("Phinma Foundation")).toBe(
    "Renewal of your support for Caritas Manila: Phinma Foundation",
  );
});

const details = {
  contact: "Mr. Jose Perfecto",
  donorName: "Phinma Foundation",
  campaign: "Institute for Stewardship",
  senderName: "Clarisse Cariaga",
  senderTitle: "Senior Officer for Donor Retention",
};

test("the body greets the contact, names the donor and campaign, and signs off with the sender", () => {
  const body = buildEmailBody(details);
  expect(body.startsWith("Dear Mr. Perfecto,")).toBe(true);
  expect(body).toContain("Greetings of Peace and Compassion from Caritas Manila!");
  expect(body).toContain("renewal letter for Phinma Foundation");
  expect(body).toContain("Institute for Stewardship");
  expect(
    body.endsWith(
      "In opus interesti,\nClarisse Cariaga\nSenior Officer for Donor Retention\nCaritas Manila",
    ),
  ).toBe(true);
});

test("the body leaves out the sender's title when there is none", () => {
  const body = buildEmailBody({ ...details, senderTitle: null });
  expect(body.endsWith("In opus interesti,\nClarisse Cariaga\nCaritas Manila")).toBe(true);
});
