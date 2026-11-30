# DTI0-28 Generate Receipt (thank-you letter builder): design

Jira: DTI0-28 "M3 · Care_Generate Receipt · Auto-fill receipt template" (Leon, Module 3, panel revision 6).
Branch: `dti0-28-generate-receipt`, cut from `main` at `ddec540` on 2026-11-30.
Pattern mirrored: DTI0-25 Generate Renewal (builder, `generate_renewal`, `renewals` table).
Next ticket, planned together on the data side: DTI0-30 "Care_Send Receipt" (send, finalize).

## Goal

A Donor Care Officer picks a transaction that is ready for its thank-you letter, sees the letter fill in from the
transaction with a live preview beside the fields, and clicks "Generate letter". The letter is saved and the officer
lands on the Send Receipt page (DTI0-30) to review and send it.

## Decisions (all approved by Leon, 2026-11-30)

| # | Decision | Choice |
|---|---|---|
| 1 | Save the generated letter? | Yes, in a new `thank_you_letters` table (mirrors `renewals`) so edits survive to DTI0-30 |
| 2 | Status change at generate (ticket criterion 5) | None. The ticket's "Dispatch Prepared" no longer exists (renamed "Dispatch Preparation") and the stage is derived from the fields, so a transaction with its OR no. (and COD, if requested) is already there. The letter has its own `Generated` / `Sent` status. DTI0-30 finalizes the transaction on send |
| 3 | Which transactions can be selected | Dispatch Preparation only (27 today). Finalized transactions are not offered. An unsent `Generated` letter is reopened, never duplicated |
| 4 | Delivery preference | Chosen in the builder: prefilled from `certificate_of_donation.delivery_preference` when a certificate exists, else `Email PDF (Softcopy)`. Saved on the letter row. DTI0-30 reads it and may change it at send |
| 5 | Receipt wording (ticket decision D-3) | "Official Receipt (OR) No." in the builder and the letter, matching `official_receipt_no` |
| 6 | Cleared amount | `transactions.amount_collected` (read by the database function, not trusted from the browser). Verified on the live data: 10 of the 27 are partly collected, and the 2 certificates equal the collected amount |
| 7 | Build approach | A: table plus `generate_thank_you_letter()` SQL function, called with `supabase.rpc`, like `generate_renewal` |
| 8 | Letter wording and signatory | A draft (below) for Leon and Rupert to confirm. Signatory dropdown reuses `officer_profiles.is_signatory` |
| 9 | Live database | Leon runs the SQL himself in the Supabase SQL editor |

## Database: `supabase/changes/2026-11-30-thank-you-letters.sql`

Safe to run again. Needs `jwt_user_role()` and `update_updated_at_column()` (from the proposals backend file).

**Table `thank_you_letters`** (one row per generated letter, a snapshot of the final text):
`id`, `transaction_id` (NOT NULL, FK `transactions(id)` ON DELETE RESTRICT), `template_id`, `letter_date`,
`signatory_name`, `signatory_title`, `letter_text`, `cleared_amount DECIMAL(14,2)`, `status`
(`thank_you_letter_status_enum`: `Generated`, `Sent`; default `Generated`),
`delivery_preference delivery_preference_enum NOT NULL DEFAULT 'Email PDF (Softcopy)'`, `dispatched_at`,
`email_subject`, `email_body`, `created_by` (FK `user_accounts(id)` ON DELETE SET NULL), `created_at`, `updated_at`.
The dispatch columns stay empty until DTI0-30, so that ticket needs no table change. `updated_at` and `created_by`
use the same triggers as `renewals` (`created_by` is set from `auth.uid()`, never from the browser).
Partial unique index `ON thank_you_letters (transaction_id) WHERE status = 'Generated'`: at most one unsent letter
per transaction, enforced by the database.

**Row-level security.**
- Read: Donor Care Officer, Division Head, System Administrator.
- Insert: Donor Care Officer, System Administrator, and only with `status = 'Generated'` and `dispatched_at IS NULL`.
- Update: Donor Care Officer, System Administrator (needed for reopening the unsent letter, and later for DTI0-30's send).
- No delete policy: letters are records.
This closes the hole in `transactions` and `certificate_of_donation`, which any signed-in user can write. A read-only
role cannot create a letter even by calling the function directly. (`canWrite(null)` is not used for this; the policy
reads the JWT role.)

**`generate_thank_you_letter(p_transaction_id BIGINT, p_template_id TEXT, p_letter_date DATE, p_signatory_name TEXT,
p_signatory_title TEXT, p_letter_text TEXT, p_delivery delivery_preference_enum) RETURNS thank_you_letters`**,
`LANGUAGE plpgsql`, `SET search_path = public`, runs as the caller. In order:
1. Load the transaction; raise "Transaction % was not found" if missing.
2. Raise "Only transactions in Dispatch Preparation can get a thank-you letter" unless
   `treasury_clearance_status = 'Dispatch Preparation'` and `official_receipt_no` does not start with `PENDING-`.
3. `INSERT ... ON CONFLICT (transaction_id) WHERE status = 'Generated' DO UPDATE` the letter fields, with
   `cleared_amount` taken from `transactions.amount_collected`. A second click, or two officers, update the one open
   letter instead of creating two.
4. Return the row. `REVOKE EXECUTE ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated`.
No history row and no change to the transaction (decision 2). DTI0-30 adds the lock trigger for `Sent` rows and the
send function (it must let `ON DELETE SET NULL` of `created_by` through, as the renewals lock does).

Also mirrored in `supabase/schema.sql`, `docs/01-schema.md` and `src/types/database.ts` (`ThankYouLetter`,
`ThankYouLetterStatusEnum`).

## Code

- `src/lib/thank-you-letter.ts`: the template (list of paragraphs, same markup as the renewal template),
  `buildThankYouText(tx, template, signatory, date)` and `thankYouFileName(donorName, isoDate)`, which calls
  `letterFileName("Receipt", ...)`. Reuses `buildSalutation`, `formatPeso`, `roleTitles` from `src/lib/letter.ts`.
  `LetterPreview.tsx` is reused unchanged.
- `src/lib/thank-you-data.ts` and `src/types/thank-you.ts`: the select for Dispatch Preparation transactions with their
  donor, optional certificate and assigned officer, plus a mapper to a `BuilderTransaction` (mirrors
  `renewals-data.ts` and `types/renewal.ts`).
- `src/app/donor-care/receipts/page.tsx` becomes a server page: `connection()`, reads `?transactionId=`, loads
  inside `<Suspense>`: Dispatch Preparation transactions, officers, signatories and the open `Generated` letters for
  those transactions. `src/app/donor-care/receipts/skeleton.tsx` is the loading layout. The page keeps the Receipts tab
  (`getNavbarPreset(1)`) and a `metadata` title of `Donor Care - Receipts`.
- `src/components/receipts/ThankYouBuilder.tsx` (client): transaction picker (search by donor name, OR no. or
  campaign), the auto-filled read-only fields, delivery select, signatory and date, the live preview, and
  "Generate letter". It calls `supabase.rpc("generate_thank_you_letter", ...)`, then sets a toast through
  `setPendingToast` and `router.push("/donor-care/receipts/send-receipt?letterId=<id>")`. Role gate:
  `useUserRole().canWriteModule("donor-care")`; read-only roles see the screen with Generate disabled and a note.
  No server action is needed because no mail is sent and the database enforces the role.
- **Edit Transaction page (teammate's file, one change, shown to Leon first):** the "Generate thank-you letter" link
  in `TransactionForm.tsx` points at `/donor-care/receipts?transactionId=<id>` instead of `send-receipt`, and is enabled
  only at Dispatch Preparation (`stage === "Dispatch Preparation"`, was `stageIndex >= 2`). The disabled tooltip says
  why. Rupert (DTI0-34, DTI0-37) and Theodore (DTI0-27) are told before this lands.

## Screen: Receipts tab (`/donor-care/receipts`)

Left: the form. Right: the letter in `LetterPreview` (zoom and edit mode as in the renewal builder). On narrow screens
the preview stacks under the form.

```
Transaction [pick: Dispatch Preparation only]
Recipient · Organization · Campaign · Cleared amount · Official Receipt (OR) No. · Cleared on
COD no. · COD issuance date (shown as "None requested" when there is no certificate)
Delivery [Email PDF (Softcopy) | Postal Mail | Hand Delivered]   Specialist (assigned officer)
Signatory [is_signatory officers]   Letter date [today]
[Generate letter]
```

- Auto-filled fields are read-only. The preview text is editable and the edited text is what gets saved.
- Opening a transaction that already has an unsent letter loads the saved text and delivery choice. A
  "Rebuild from transaction" button regenerates the text from current data (for when the OR no. or the certificate
  changed after the letter was saved).
- Opening `?transactionId=` for a transaction that is not in Dispatch Preparation, or not found: a message ("That
  transaction is not ready for a thank-you letter") and the picker, no crash.
- The picker is empty-state friendly: "No transactions are waiting for a thank-you letter."
- Every button and select has `cursor-pointer`; navigation uses `Link`.

## Letter draft (for Leon and Rupert to confirm)

Placeholders are filled from the transaction: `{contact}`, `{organization}`, `{campaign}`, `{amount}` (bold),
`{clearance_date}`, `{or_no}` (bold), `{cod_no}`, `{cod_date}`, `{specialist}`, `{specialist_title}`,
`{specialist_email}`, `{attach}`.

1. Date, recipient block (contact, title if any, organization, address), "Dear {contact},"
   (`buildSalutation`; the data has no honorifics, so this is the full name).
2. "Greetings of Peace and Compassion from Caritas Manila!"
3. "On behalf of the communities we serve, thank you for your generous gift of **{amount}** to **{campaign}**, received
   and cleared on {clearance_date}. Because of partners like **{organization}**, families in need continue to receive
   relief, care and hope."
4. "{attach} is our Official Receipt (OR) No. **{or_no}** acknowledging your donation." Only when a certificate exists:
   "We also {attach_lower} Certificate of Donation No. **{cod_no}**, issued on {cod_date}."
   `{attach}` is "Attached" for Email PDF and "Enclosed" for Postal Mail or Hand Delivered.
5. "For questions, please contact {specialist}, {specialist_title}, at (02) 8562-0020 or +63 917 800 2274, or via email
   at {specialist_email}."
6. "Thank you for walking with us in serving the least among us." The Matthew 25:40 verse, "In opus interesti,",
   then the signatory's name and title.

If there is no certificate, the COD sentence is left out completely (no blank COD fields). If a transaction has no
`deposit_clearance_date`, " and cleared on {clearance_date}" is left out too. Missing specialist title or email
become amber `[prompts]` for the officer, as in the renewal letter. Changing the delivery select rebuilds
"Attached/Enclosed" in the preview unless the officer has hand-edited the text (same rule the renewal builder uses for
its fields; the "Rebuild from transaction" button resets it).

## Goals, non-goals, anti-goals

- Goals: the five acceptance criteria as adjusted above; same look, structure and review path as the renewal builder
  so Rupert can review it quickly; the table already holds what DTI0-30 needs.
- Non-goals: sending, PDF download, finalizing the transaction (DTI0-30); an approval flow for editing a sent letter;
  generating letters for Finalized transactions; changing the Transaction form's stage logic.
- Anti-goals: a letter that quotes a `PENDING-` OR number; two open letters for one transaction; blank COD fields in
  the common no-COD letter; any change to `treasury_clearance_status` at generate.

## Approaches considered

- **A. Table plus `generate_thank_you_letter()` function (chosen).** The stage rule, the one-open-letter rule and the
  amount come from the database; same pattern as `generate_renewal`; DTI0-30 later adds a send function beside it.
  Costs one SQL file that Leon runs.
- **B. Table only, app inserts the row.** Less SQL, but the reopen logic and checks live in TypeScript, it breaks the
  renewal pattern, and DTI0-30 would likely need a function anyway.
- Not built: no-save (rebuild from `?transactionId=` every time). It loses edits between this screen and DTI0-30.

## Testing

Tests stay untracked on the feature branch and move to `dti0-35-e2e-tests` at the end through a temporary
`git worktree`. Leon runs SQL and the live tests himself in Docker with his own environment variables (never pasted
into chat); results are checked with read-only queries and Leon gets cleanup SQL afterwards. Test rows are picked by
transaction id, not by name.

- Unit: `buildThankYouText` with and without a certificate, with Email PDF versus Postal Mail wording, with a
  missing clearance date or specialist email; `thankYouFileName`.
- Live e2e (Donor Care Officer `haychel.tordecilla@caritas.mnl`): the picker lists only Dispatch Preparation
  transactions; selecting one fills the fields and preview; Generate saves one `Generated` row, leaves the transaction
  stage unchanged and lands on the send page; generating again updates the same row; a direct call of the function for
  a Finalized or Receipt Verification transaction is refused; Division Head can view but not generate; the Edit page
  link opens the builder with the transaction selected.

## Out of scope

- DTI0-30 (review screen, PDF, send, finalize, lock trigger for sent letters, `fulfillment_date`).
- The existing "Mark as finalized" button on the Edit page (overlaps with DTI0-30's send; Leon decides then).
- Figma node 1413-6292 (the Figma MCP could not read this file earlier; code wins over Figma).

## Calls made by me (not discussed with Leon, so he can check them)

- `thank_you_letters` has no `file_path` column; the PDF is built on the fly in DTI0-30.
- Read policy is Donor Care Officer, Division Head, System Administrator (renewals pattern), narrower than the
  module-wide read access in `access.ts`, because letters are reached only through the builder.
- The PDF file name prefix is `Receipt` (`Receipt_<Donor>_<year>.pdf`).
- The "Rebuild from transaction" button, the empty-state and not-found messages.
