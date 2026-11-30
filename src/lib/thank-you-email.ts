import { buildSalutation, formatPeso } from "./letter";

// The starting subject and message for the email that carries the thank-you letter PDF.
// The officer can edit all of it or clear it and write their own.

export function buildEmailSubject(donorName: string): string {
  return `Thank you for your gift to Caritas Manila: ${donorName}`;
}

export function buildEmailBody(details: {
  contact: string;
  donorName: string;
  campaign: string;
  // What was collected (the letter's cleared amount).
  amount: number;
  orNo: string;
  // The certificate of donation, or null when none was requested.
  certificateNo: string | null;
  // The person sending the email (their name and title end the message).
  senderName: string;
  senderTitle: string | null;
}): string {
  const certificate = details.certificateNo
    ? ` The letter also gives Certificate of Donation No. ${details.certificateNo}.`
    : "";
  return [
    buildSalutation(details.contact),
    "Greetings of Peace and Compassion from Caritas Manila!",
    `Attached is our thank-you letter for ${details.donorName}. It is the receipt for your gift of ${formatPeso(details.amount)} to our ${details.campaign} campaign, under Official Receipt (OR) No. ${details.orNo}.${certificate}`,
    "Please let us know if you have any questions about your gift.",
    "Thank you for walking with us in serving the least among us.",
    [
      "In opus interesti,",
      details.senderName,
      details.senderTitle,
      "Caritas Manila",
    ]
      .filter(Boolean)
      .join("\n"),
  ].join("\n\n");
}
