import type { ProposalTemplate, Signatory } from "@/types/proposal";
import type { BuilderDonor } from "@/types/renewal";
import { buildSalutation, formatPeso, letterFileName, roleTitles } from "@/lib/letter";

// Same format as the proposal templates: a list of paragraphs. {contact}, {organization},
// {campaign}, {amount}, {officer}, {officer_title} and {officer_email} are filled in from the
// donor record, **text** is bold, [text in brackets] is a prompt for the officer.
export const renewalTemplates: ProposalTemplate[] = [
  {
    id: "standard-renewal",
    name: "Standard renewal reminder",
    paragraphs: [
      "Greetings of Peace and Compassion from Caritas Manila!",
      "On behalf of the communities we serve, thank you for your generous support of **{campaign}**. Because of partners like **{organization}**, families in need continue to receive relief, care and hope.",
      "As we plan the year ahead, we warmly invite you to renew your support. A gift of {amount} would help us sustain **{campaign}** and reach even more families in need.",
      "For questions or to confirm your renewal, please contact {officer}, {officer_title}, at (02) 8562-0020 or +63 917 800 2274, or via email at {officer_email}.",
      "Thank you for walking with us in serving the least among us.",
      "“Whatever you did for one of the least of these brothers and sisters of mine, you did for me.” — Matthew 25:40",
      "In opus interesti,",
    ],
  },
];

// "₱50,000.50" or "50000.5" becomes 50000.5. Empty, zero, negative or non-numeric becomes null.
export function parseAmount(text: string): number | null {
  const n = Number(text.replace(/[₱,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// "Renewal_Phinma_Foundation_2026.pdf"
export function renewalFileName(donorName: string, isoDate: string): string {
  return letterFileName("Renewal", donorName, isoDate);
}

// Builds the whole letter as plain text. Paragraphs are separated by a blank line; lines
// inside one paragraph (like the address) by a single line break.
export function buildRenewalText(
  donor: BuilderDonor,
  template: ProposalTemplate,
  signatory: Signatory,
  date: string,
  amount: number | null,
): string {
  // Skip empty lines (like a missing title) so no blank gaps appear.
  const recipientBlock = [
    `**${donor.primary_contact_person}**`,
    donor.title_designation,
    donor.donor_name,
    donor.delivery_address,
  ]
    .filter(Boolean)
    .join("\n");

  const officer = donor.officer;
  // Try each source for the officer's title and only fall back to a [prompt].
  const officerTitle =
    officer?.job_title || (officer?.user_role ? roleTitles[officer.user_role] : undefined);

  // The amount is bold here (not in the template) so a missing amount stays a plain
  // [prompt] and keeps its amber highlight.
  const values: Record<string, string> = {
    contact: donor.primary_contact_person,
    organization: donor.donor_name,
    campaign: donor.target_campaign,
    amount: amount !== null ? `**${formatPeso(amount)}**` : "[renewal amount]",
    officer: officer?.full_name || donor.assigned_officer,
    officer_title: officerTitle ? `**${officerTitle}**` : "[officer title]",
    officer_email: officer?.email_address || "[officer email]",
  };

  // Unknown placeholders are left as they are, so mistakes stay visible.
  const body = template.paragraphs.map((paragraph) =>
    paragraph.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match),
  );

  return [
    date,
    recipientBlock,
    buildSalutation(donor.primary_contact_person),
    ...body,
    `**${signatory.name}**\n${signatory.title}`,
  ].join("\n\n");
}
