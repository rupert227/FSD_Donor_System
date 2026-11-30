import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { buildProposalPdf } from "../src/lib/proposal-pdf";

// Needs no browser or database. Run from the project root: the PDF code reads the fonts
// and the logo from there.

test("a proposal PDF keeps the title Proposal by default", async () => {
  const doc = await PDFDocument.load(await buildProposalPdf("Dear Mr. Perfecto,\n\nHello."));
  expect(doc.getTitle()).toBe("Proposal");
});

test("a renewal PDF carries the title Renewal", async () => {
  const doc = await PDFDocument.load(
    await buildProposalPdf("Dear Mr. Perfecto,\n\nHello.", "Renewal"),
  );
  expect(doc.getTitle()).toBe("Renewal");
});
