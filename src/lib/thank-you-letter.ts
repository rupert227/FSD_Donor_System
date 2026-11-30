import type { DeliveryPreferenceEnum } from "@/types";
import type { ProposalTemplate, Signatory } from "@/types/proposal";
import type { BuilderTransaction } from "@/types/thank-you";
import { buildSalutation, formatLetterDate, formatPeso, letterFileName, roleTitles } from "@/lib/letter";

// Same format as the renewal template: a list of paragraphs. {amount}, {campaign},
// {organization}, {or_no}, {specialist}, {specialist_title} and {specialist_email} are filled in
// from the transaction. {cleared_clause}, {receipt_line} and {cod_sentence} are whole phrases that
// can be empty or change with the delivery choice (see buildThankYouText). **text** is bold, and
// [text in brackets] is a prompt for the officer.
export const thankYouTemplates: ProposalTemplate[] = [
  {
    id: "standard-thank-you",
    name: "Standard thank-you letter",
    paragraphs: [
      "Greetings of Peace and Compassion from Caritas Manila!",
      "On behalf of the communities we serve, thank you for your generous gift of {amount} to **{campaign}**{cleared_clause}. Because of partners like **{organization}**, families in need continue to receive relief, care and hope.",
      "{receipt_line}{cod_sentence}",
      "For questions, please contact {specialist}, {specialist_title}, at (02) 8562-0020 or +63 917 800 2274, or via email at {specialist_email}.",
      "Thank you for walking with us in serving the least among us.",
      "“Whatever you did for one of the least of these brothers and sisters of mine, you did for me.” — Matthew 25:40",
      "In opus interesti,",
    ],
  },
];

// Used when no officer is marked as a signatory (same person the renewal builder falls back to).
export const DEFAULT_SIGNATORY: Signatory = {
  id: "default",
  name: "Fr. Anton C.T. Pascual",
  title: "Executive Director",
};

// "Receipt_Phinma_Foundation_2026.pdf"
export function thankYouFileName(donorName: string, isoDate: string): string {
  return letterFileName("Receipt", donorName, isoDate);
}

// Builds the whole letter as plain text. Paragraphs are separated by a blank line; lines
// inside one paragraph (like the address) by a single line break. `date` is the letter date,
// already formatted ("November 30, 2026").
export function buildThankYouText(
  tx: BuilderTransaction,
  template: ProposalTemplate,
  signatory: Signatory,
  date: string,
  delivery: DeliveryPreferenceEnum,
): string {
  // Skip empty lines (like a missing title) so no blank gaps appear.
  const recipientBlock = [
    `**${tx.primary_contact_person}**`,
    tx.title_designation,
    tx.donor_name,
    tx.delivery_address,
  ]
    .filter(Boolean)
    .join("\n");

  const officer = tx.officer;
  // Try each source for the officer's title and only fall back to a [prompt].
  const officerTitle =
    officer?.job_title || (officer?.user_role ? roleTitles[officer.user_role] : undefined);

  // Only this letter is attached to the email, so the email wording acknowledges the receipt and
  // certificate without claiming they are attached. Post and hand delivery enclose them.
  const byEmail = delivery === "Email PDF (Softcopy)";
  const clearedOn = tx.deposit_clearance_date ? formatLetterDate(tx.deposit_clearance_date) : "";
  const codIssued = tx.cod?.issuance_date ? formatLetterDate(tx.cod.issuance_date) : "";

  const values: Record<string, string> = {
    organization: tx.donor_name,
    campaign: tx.campaign_name,
    amount: `**${formatPeso(tx.amount_collected)}**`,
    cleared_clause: clearedOn ? `, received and cleared on ${clearedOn}` : "",
    or_no: tx.official_receipt_no,
    receipt_line: byEmail
      ? `This letter acknowledges our Official Receipt (OR) No. **${tx.official_receipt_no}** for your donation.`
      : `Enclosed is our Official Receipt (OR) No. **${tx.official_receipt_no}** acknowledging your donation.`,
    // No certificate: the sentence is left out completely, so there are no blank COD fields.
    cod_sentence: tx.cod
      ? byEmail
        ? ` Your Certificate of Donation No. **${tx.cod.certificate_no}**${codIssued ? `, issued on ${codIssued},` : ""} is on file with us for BIR tax-deduction purposes. We will gladly send a copy on request.`
        : ` We also enclose Certificate of Donation No. **${tx.cod.certificate_no}**${codIssued ? `, issued on ${codIssued}` : ""}.`
      : "",
    specialist: officer?.full_name || "[specialist name]",
    specialist_title: officerTitle ? `**${officerTitle}**` : "[specialist title]",
    specialist_email: officer?.email_address || "[specialist email]",
  };

  // Unknown placeholders are left as they are, so mistakes stay visible.
  const body = template.paragraphs.map((paragraph) =>
    paragraph.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match),
  );

  return [
    date,
    recipientBlock,
    buildSalutation(tx.primary_contact_person),
    ...body,
    `**${signatory.name}**\n${signatory.title}`,
  ].join("\n\n");
}
