import { buildSalutation } from "./letter";

// The starting subject and message for the email that carries the renewal letter PDF.
// The officer can edit all of it or clear it and write their own. The wording is a draft
// that Leon and Rupert are still confirming.

export function buildEmailSubject(donorName: string): string {
  return `Renewal of your support for Caritas Manila: ${donorName}`;
}

export function buildEmailBody(details: {
  contact: string;
  donorName: string;
  campaign: string;
  // The person sending the email (their name and title end the message).
  senderName: string;
  senderTitle: string | null;
}): string {
  return [
    buildSalutation(details.contact),
    "Greetings of Peace and Compassion from Caritas Manila!",
    `Attached is our renewal letter for ${details.donorName}. The letter (PDF) invites you to continue your support for our ${details.campaign} campaign and shows how your gift helps the communities we serve.`,
    "Please let us know if you have any questions or would like to talk about it. We would be glad to arrange a meeting or a call.",
    "Thank you for your warm solidarity and dedication to transformative social stewardship.",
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
