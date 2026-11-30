# DTI0-30 Send Receipt: design

Jira: DTI0-30 "M3 · Care_Send Receipt · Dispatch receipt file" (Leon, Module 3 Donor Care).
Branch: `dti0-30-send-receipt`, cut from `origin/main` (`d70db51`) on 2026-11-30.
Pattern mirrored: DTI0-32 Send Renewal (on `main`), which mirrors DTI0-35 Send Proposal.
Builds on: DTI0-28 Generate Receipt (`thank_you_letters`, `generate_thank_you_letter()`).
Figma: Prototype V2, 16.1 Thank-you letter (review and send) and 16.2 Transactions (after sending).
Code wins over Figma where they differ (see "Differences from Figma").

## Goal

A Donor Care Officer opens a saved thank-you letter, reviews it as it will be sent, and dispatches it.
Dispatching marks the letter Sent, records the time, finalizes the transaction (sets `fulfillment_date`),
adds a line to the donor's history, and shows a success toast on the transactions list.
For Postal Mail and Hand Delivered nothing is emailed; the officer marks the letter as dispatched instead.

## Decisions (all approved by Leon)

| # | Decision | Choice |
|---|---|---|
| 1 | How "send" finalizes the transaction | Approach 1: one database function, `send_thank_you_letter()`, does it all in one database transaction (not two separate updates, not a trigger) |
| 2 | "Mark as finalized" button on Edit Transaction | Option A: keep it as is, as a manual fallback. `TransactionForm.tsx` is not edited |
| 3 | Email on the email path | Editable subject and message, pre-filled from a draft template (`thank-you-email.ts`); the sent text is saved on the letter. Wording still to be confirmed with Rupert |
| 4 | Delivery on the Send screen | Read-only text. The letter wording depends on delivery ("Attached" or "Enclosed", the COD sentence), so changing it here would leave the saved letter wrong. To change it, go back to the receipts builder and regenerate (which updates the open letter) |
| 5 | `fulfillment_date` | Today's date in Manila time (not UTC). If the transaction already has one, it is kept |
| 6 | Transaction already Finalized (manual button) | Sending still works: the letter becomes Sent and the existing `fulfillment_date` is kept |
| 7 | Who may send | Donor Care Officer and System Administrator. Division Head can view but not send |
| 8 | Sent letters | Locked in the database and the UI. Reopening or re-sending needs a higher role's approval and is a separate ticket |
| 9 | History line | One `donor_outreach_activities` row per send, as `send_renewal` does. Donor engagement status is not changed |
| 10 | Toast | Message only. The Figma "View letter" link is dropped (toast actions are functions and cannot survive the redirect; supporting it would mean editing the shared `toast.ts`) |
| 11 | Live database | Leon runs the SQL himself in the Supabase SQL editor |

## Database: `supabase/changes/2026-11-30-send-thank-you-letter.sql`

Mirrored in `supabase/schema.sql` and `docs/01-schema.md`. Run once, after `2026-11-30-thank-you-letters.sql`. Safe to run again.

**Lock trigger.** `block_sent_thank_you_letter_changes()`, `BEFORE UPDATE` on `thank_you_letters`: when `OLD.status = 'Sent'` and
any column other than `created_by` and `updated_at` changes, raise an error. `created_by` stays free because Postgres clears it
(`ON DELETE SET NULL`) when the officer's account is deleted. Same pattern as the renewals lock.

**Function.** `send_thank_you_letter(p_letter_id BIGINT, p_email_subject TEXT DEFAULT NULL, p_email_body TEXT DEFAULT NULL)
RETURNS thank_you_letters`, `LANGUAGE plpgsql`, `SET search_path = public`, runs as the caller so row-level security decides who may
use it. There is no delivery parameter: the letter already holds it. In order, in one database transaction:

1. Load and lock the letter (`FOR UPDATE`). Refuse if it is missing or already `Sent`.
2. Refuse unless the letter's transaction is in Dispatch Preparation or already Transaction Finalized (stops a send after the
   transaction was moved back to an earlier stage).
3. If the letter's delivery is `Email PDF (Softcopy)`, refuse unless the donor's `email_address` matches
   `^[^\s@]+@[^\s@]+\.[^\s@]+$` (same pattern as `isValidEmail`). Checked before any change.
4. Update the letter: `status = 'Sent'`, `dispatched_at = NOW()`, `email_subject` and `email_body` (null for Postal Mail and Hand Delivered).
5. Update the transaction: `treasury_clearance_status = 'Transaction Finalized'`,
   `fulfillment_date = COALESCE(fulfillment_date, (NOW() AT TIME ZONE 'Asia/Manila')::date)`.
6. Insert one `donor_outreach_activities` row: the donor's current engagement status, notes like
   "Thank-you letter (OR No. ...) sent by Email PDF (Softcopy)", author and `recorded_by` from the signed-in officer
   (same lookup as `send_renewal`).
7. Return the letter row. `REVOKE EXECUTE ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated`.

To check while writing: `transactions` has only the `updated_at` trigger (confirmed), and the status set here matches what
`stageOf()` in `TransactionForm.tsx` would work out for a transaction with a real OR no. and a fulfillment date.

## Code

- `src/lib/thank-you-email.ts`: `buildEmailSubject(donorName)` and `buildEmailBody({contact, donorName, campaign, amount, orNo,
  certificateNo, senderName, senderTitle})`. Draft subject: `Thank you for your gift to Caritas Manila: <Donor name>`. Body: salutation
  (`buildSalutation`), the Caritas greeting, a line that the attached letter (PDF) is the receipt for the gift of the amount to the
  campaign under OR No. N (and names the Certificate of Donation number when there is one), a thank-you, then the sender's name and
  title. The officer can edit all of it, reset it, or clear it.
- `src/app/donor-care/receipts/send-receipt/actions.ts` (server action `sendThankYouLetter`), modelled on `sendRenewal`:
  1. Validate input (integer letter id; for email, a subject and message, subject at most 200 characters).
  2. Check sign-in and that the role may write in Donor Care, before any mail work.
  3. Load the letter with its transaction and the donor's email. Stop if missing or already `Sent`.
  4. Email path: check the address, build the PDF with `buildProposalPdf(letter_text, "Receipt")`, name it with `thankYouFileName`
     (e.g. `Receipt_Phinma_Foundation_2026.pdf`), send with `sendMail` (reply-to is the sending officer).
  5. Only when that works, call `send_thank_you_letter`. Postal Mail and Hand Delivered skip the email and call it straight away.
  6. Messages: "The email could not be sent, so the letter was not marked as sent. Try again." And if the email went out but the
     database call failed: "The email was sent, but the letter could not be marked as sent. Tell the team before trying again.",
     with `emailAlreadySent: true` so the screen disables Send.
  7. Return the mail mode (`dry-run`, `redirect`, `send`) so the toast can say when no email reached the donor.
- `src/app/donor-care/receipts/send-receipt/page.tsx` (server): `connection()` and a loader inside `<Suspense>`, reusing
  `../skeleton.tsx`. Reads `letterId`, loads the letter, its transaction, the donor's email, the certificate number and the signed-in
  officer's name and title; builds the email template on the server; passes it with `getMailMode()` to the form.
- `src/components/receipts/SendThankYouForm.tsx` (client), next to `ThankYouBuilder.tsx`.
- Reused, not edited: `mail.ts`, `proposal-pdf.ts`, `proposals-data.ts` (`isValidEmail`), `thank-you-letter.ts`, `LetterPreview`.
  The receipts builder already links here with `?letterId=N`, so it does not change.

Known limit (same as DTI0-32): two officers clicking Send at the same moment could both pass the check in step 3 and send two emails,
because only the database call is guarded.

## Screen: `/donor-care/receipts/send-receipt?letterId=N`

- **Top bar:** "Back to transaction", the file name, a status chip, zoom (from `LetterPreview`), "Download PDF"
  (`window.print()` with the file name as the page title, as in the proposal builder) and the Send button.
- **Left:** the saved letter in `LetterPreview`, as generated.
- **Right, "Send details" card:** Delivery (read-only), To (donor email), Attachments (the letter PDF), Transaction (OR no. and
  cleared amount); for email, the editable subject and message with "Reset to template" and "Clear message"; the info note about
  finalizing.
- **Sending:** for email, the first click asks "Send this email with the PDF to <address>? This cannot be undone." and
  "Confirm and send" sends. For Postal Mail and Hand Delivered the button reads "Mark as dispatched" and the card says nothing is
  emailed. Success: `setPendingToast` with a message like "Thank-you letter sent to <donor>. Transaction finalized." (or "marked as
  dispatched", or "(test mode: no email reached the donor)" when `MAIL_MODE` is not `send`), then `router.push("/donor-care/transactions")`.
- **Already Sent:** read-only. The chip shows "Sent on <date and time> via <method>" in Asia/Manila time, the saved subject and message
  show as plain text, no Send button; Download PDF still works.
- **Role gate:** `useUserRole().canWriteModule("donor-care")`. Read-only roles (Division Head) see the panel and a note, not the Send controls.
- **Errors:** missing or non-numeric `letterId`, or no such letter: "That letter was not found" with a link back to the receipts builder.
  Email delivery with no valid donor address: amber warning, Send disabled, hint to add an address on the donor record or regenerate
  with another delivery.
- Every button and select has `cursor-pointer`; navigation uses `Link`.

## Differences from Figma 16.1 and 16.2

| Figma | Here | Why |
|---|---|---|
| No email subject or message | Editable subject and message | Matches DTI0-32 and DTI0-35; columns already exist |
| Attachments: letter and COD | Letter PDF only | No COD PDF exists; the certificate number and date are printed in the letter |
| "Mark as dispatched" as a note | The same button, labelled "Mark as dispatched" for Postal Mail and Hand Delivered | One flow for all three delivery options |
| Toast with "View letter" | Toast message only | Needs edits to the shared `toast.ts` |
| File name `ThankYou_...pdf` | `Receipt_<Donor>_<year>.pdf` | Existing `thankYouFileName`; the ticket only requires donor name and year |

## Testing

Tests stay untracked on the feature branch and move to `dti0-35-e2e-tests` at the end, through a temporary `git worktree`.

- Unit: `thank-you-email.ts`.
- Live e2e with `MAIL_MODE=dry-run` only (never `send`): Postal Mail send (letter Sent, `dispatched_at`, transaction Finalized with
  `fulfillment_date`, one history row); the email path in dry-run (subject and body saved); a second send is refused; a direct update of
  a Sent letter is refused by the lock; an already-Finalized transaction keeps its `fulfillment_date`; email delivery for a donor with
  no valid address is refused and nothing changes; Division Head can view but not send; an invalid `letterId` shows the not-found message.
- Leon runs the SQL and the tests himself (own environment variables, never pasted into chat). Results are checked with read-only
  queries, and Leon gets cleanup SQL afterwards.
- Before live testing: confirm the DTI0-28 leftover letters on transactions 469 and 484 are deleted. Letter 1 on transaction 521 is kept
  on purpose and must not be sent.

## Rollout

- Apply the new SQL live before the screen is used.
- For the 2026-12-01 demo: set the Gmail variables and recreate the app container without the e2e compose file
  (`docker compose up -d --force-recreate app`), so `MAIL_MODE` is not `dry-run`.
- Warn Rupert and Theodore only if the build ends up touching their files (none planned).

## Out of scope

- Reopening or re-sending a Sent letter (needs a higher role's approval; its own ticket).
- Editing `TransactionForm.tsx` (the "Mark as finalized" button stays).
- The toast "View letter" link and any change to `toast.ts`.
- A PDF of the Certificate of Donation as a second attachment.
- Changing the donor's engagement status on send.
- Changing the receipts builder.

## What changed while building

Written after the build and the live run (12 live tests and 9 pure tests passed).

- **Sent status is shown in two places, not one chip.** The top chip only says "Sent" (or "Dispatch prepared"). The "Sent on <date and
  time> via <method>" line, in Asia/Manila time, sits in the "Dispatch status" box of the Send details card, with the saved subject and
  message as plain text below it.
- **Chip colours.** "Dispatch prepared" uses the amber token. "Sent" uses the neutral grey token, because the project has no green
  success token.
- **Role gate wording.** A Division Head sees the whole screen and the note "You can review this letter, but your role cannot send it",
  with no Send button. The role is also checked in the server action before any email work, because reading a letter is open to
  Division Head and the database alone would only stop the final update.
- **A failure after the email.** If the email goes out but marking the letter Sent fails, the action returns `emailAlreadySent` and the
  screen disables Send, so the officer cannot email the donor twice. The error text tells them to tell the team before trying again.
- **Subject limit.** The subject is capped at 200 characters (input `maxLength` and a server check).
- **Live tests.** They run against the live project with the app in `MAIL_MODE=dry-run`. They use one transaction (469 by default,
  `E2E_TRANSACTION_ID`) and put it back to Dispatch Preparation before each test, because sending finalizes it. The password is read
  from the gitignored `.env.e2e`. The email screen test only clicks Send after it sees the "Test mode" note. Sent test letters cannot be
  deleted from the app, so they carry "E2E TEST" in their text and are removed with
  `delete from thank_you_letters where letter_text like '%E2E TEST%';`. An open test letter from an earlier run is reused, not an error.
- **Known limit (unchanged).** Two officers sending the same letter at the same moment could both email the donor, because the email is
  sent before the database step.
- **Wording to decide (DTI0-28's file).** For email delivery the saved letter text says "We also attach Certificate of Donation No. ...",
  but only the letter PDF is attached. Decide whether `src/lib/thank-you-letter.ts` should say "enclose" or name the certificate
  differently.
