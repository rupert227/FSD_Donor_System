## 1. `lead_prospects`

Records prospective donors and monitors pipeline conversion steps prior to commitment.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique prospect record identifier.
- **`month`** (`ENUM`, `NULLABLE`)  
  Calendar month label (JAN to DEC).
- **`status`** (`ENUM`, `NULLABLE`)  
  Operational status of record.
- **`prospect_name`** (`VARCHAR(100)`, `NOT NULL`)  
  Corporate entity or prospect title.
- **`donor_type`** (`ENUM`, `NOT NULL`)  
  *Permitted values: `individual`, `corporate`, `community`, `international`*
- **`lead_source_origin`** (`ENUM`, `NOT NULL`)  
  Source channel of prospect lead.  
  *Permitted values: `Referral`, `Research`, `Booths`, `Direct Call`, `Walk-in`*
- **`primary_contact_person`** (`VARCHAR(100)`, `NOT NULL`)  
  Primary contact person for communication.
- **`title_designation`** (`VARCHAR(100)`, `NULLABLE`)  
  Official corporate title or role.
- **`email_address`** (`VARCHAR(150)`, `NULLABLE`)  
  Contact email address for formal outreach.
- **`phone_number`** (`VARCHAR(50)`, `NOT NULL`)  
  Telephone or mobile contact number.
- **`street_address`** (`VARCHAR(255)`, `NULLABLE`)  
  Street and office address details.
- **`city_province`** (`VARCHAR(100)`, `NULLABLE`)  
  City and provincial location.
- **`target_campaign`** (`ENUM`, `NOT NULL`)  
  Charitable initiative or allocation program.  
  *Permitted values:*
  - *`Youth Servant Leadership`*
  - *`Health and Disaster Relief`*
  - *`In-Kind Social Enterprise`*
  - *`At-Risk Restorative Justice`*
  - *`Institute for Stewardship`*
- **`target_amount`** (`DECIMAL(14,2)`, `NOT NULL`)  
  Target cash donation forecast value.
- **`pipeline_status`** (`ENUM`, `NOT NULL`)  
  Current phase in conversion pipeline.  
  *Permitted values:*
  - *`New Lead`*
  - *`Under Research`*
  - *`Outreach Started`*
  - *`Proposal Sent`*
  - *`Secured Donor`*
- **`probability_score`** (`INTEGER`, `DEFAULT 20`)  
  Likelihood score of successful conversion.
- **`assigned_officer`** (`VARCHAR(100)`, `NOT NULL`)  
  Staff member assigned to lead outreach. Kept as free text until every page uses `assigned_officer_id`.
- **`assigned_officer_id`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference to the assigned officer's profile in `officer_profiles`.
- **`target_followup_date`** (`DATE`, `NULLABLE`)  
  Next scheduled touchpoint date.
- **`next_step_action_plan`** (`TEXT`, `NULLABLE`)  
  Planned action steps for conversion team.

## 2. `donor_profiles`

Stores active donor records, contact details, and historical loyalty metrics.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique donor record identifier.
- **`donor_name`** (`VARCHAR(150)`, `NOT NULL`)  
  Official donor or corporate foundation title.
- **`donor_type`** (`ENUM`, `NOT NULL`)  
  Legal entity classification of donor.  
  *Permitted values: `individual`, `corporate`, `community`, `international`*
- **`primary_contact_person`** (`VARCHAR(100)`, `NOT NULL`)  
  Lead representative for donor relations.
- **`title_designation`** (`VARCHAR(100)`, `NULLABLE`)  
  Designation of primary contact person.
- **`email_address`** (`VARCHAR(150)`, `NOT NULL`)  
  Official email address for communication.
- **`mobile_number`** (`VARCHAR(50)`, `NOT NULL`)  
  Primary phone or mobile contact details.
- **`tax_id`** (`VARCHAR(50)`, `NULLABLE`)  
  Official Bureau of Internal Revenue tax identification number.
- **`delivery_address`** (`TEXT`, `NOT NULL`)  
  Postal street address for receipt dispatch.
- **`target_campaign`** (`ENUM`, `NOT NULL`)  
  Primary supported program cause.  
  *Permitted values:*
  - *`Youth Servant Leadership`*
  - *`Health and Disaster Relief`*
  - *`In-Kind Social Enterprise`*
  - *`At-Risk Restorative Justice`*
  - *`Institute for Stewardship`*
- **`engagement_status`** (`ENUM`, `NOT NULL`)  
  Current outreach and renewal status.  
  *Permitted values:*
  - *`Uncontacted`*
  - *`Followed-up`*
  - *`Renewal Started`*
  - *`Recommitted`*
  - *`Lapsed Donor`*
- **`donor_tenure`** (`ENUM`, `NOT NULL`)  
  Donor retention and loyalty category.  
  *Permitted values:*
  - *`3+ Years Loyal`*
  - *`2 Years Retained`*
  - *`1 Year Retained`*
  - *`New Renewal`*
- **`assigned_officer`** (`VARCHAR(100)`, `NOT NULL`)  
  Staff member assigned to donor account.
- **`converted_from_lead_id`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference back to the original prospect in `lead_prospects` if this donor was converted from a lead.
- **`last_contact_date`** (`DATE`, `NULLABLE`)  
  Date of most recent outreach touchpoint.
- **`target_followup_date`** (`DATE`, `NULLABLE`)  
  Next scheduled renewal contact date.

## 3. `donor_profiles_archive`

Stores the full donor profile snapshot for duplicate merges, along with IDs of the transactions, renewals, certificates, and outreach activities moved during the merge. The database `merge_donors` function writes the archive entry and moves/deletes the active profile in one transaction. The `restore_merged_donor(archive_id)` function recreates the profile and returns those captured records in one transaction. Only Donor Care Officers and System Administrators can read or restore archive entries.

Older archive entries created before linked-record IDs were captured can restore the donor profile only; their moved records stay assigned to the surviving donor. New merges set `can_restore = TRUE` and restore the captured profile and linked records together. All restores record the time and actor.

## 4. `transactions`

Maintains cash remittance ledgers, deposit records, and receipt clearance statuses.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique transaction record identifier.
- **`donor_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key link to donor profile record.
- **`source_of_funds`** (`ENUM`, `NOT NULL`)  
  Revenue channel for transaction intake.  
  *Permitted values:*
  - *`Corporate Partners`*
  - *`Direct (Individual)`*
  - *`Church Institutions`*
  - *`Community/Association`*
  - *`Social Enterprise`*
- **`campaign_name`** (`ENUM`, `NOT NULL`)  
  Fund allocation program for received remittance.  
  *Permitted values:*
  - *`Youth Servant Leadership`*
  - *`Health and Disaster Relief`*
  - *`In-Kind Social Enterprise`*
  - *`At-Risk Restorative Justice`*
  - *`Institute for Stewardship`*
- **`amount_pledge`** (`DECIMAL(14,2)`, `NOT NULL`)  
  Committed donation value for current fiscal period.
- **`amount_collected`** (`DECIMAL(14,2)`, `NOT NULL`)  
  Actual cash remittance cleared by Treasury.
- **`transaction_date`** (`DATE`, `NOT NULL`)  
  Calendar date of bank deposit or transfer.
- **`payment_method`** (`ENUM`, `NOT NULL`)  
  Financial channel used for cash transfer.  
  *Permitted values: `Bank Transfer`, `Check Payment`, `Cash`*
- **`deposit_bank`** (`VARCHAR(100)`, `NOT NULL`)  
  Depository bank institution.
- **`bank_reference_no`** (`VARCHAR(100)`, `NOT NULL`)  
  Bank transaction code or check serial number.
- **`official_receipt_no`** (`VARCHAR(50)`, `UNIQUE`, `NOT NULL`)  
  Sequential official donation receipt number.
- **`tax_certificate_no`** (`VARCHAR(50)`, `NULLABLE`)  
  Bureau of Internal Revenue Certificate of Donation number.
- **`cod_requested`** (`BOOLEAN`, `DEFAULT FALSE`)  
  Flag to indicate if donor requested tax certificate.
- **`treasury_clearance_status`** (`ENUM`, `NOT NULL`)  
  Current workflow status in Donor Care.  
  *Permitted values:*
  - *`Receipt Verification`*
  - *`Certificate Creation`*
  - *`Dispatch Preparation`*
  - *`Transaction Finalized`*
- **`deposit_clearance_date`** (`DATE`, `NULLABLE`)  
  Date Treasury verified the cash deposit.
- **`fulfillment_date`** (`DATE`, `NULLABLE`)  
  Date official receipt was dispatched to donor.

## 5. `certificate_of_donation`

Records certified tax deduction documents prepared for eligible donors.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique certificate record identifier.
- **`certificate_no`** (`VARCHAR(50)`, `UNIQUE`, `NOT NULL`)  
  Official control number for BIR tax documentation.
- **`transaction_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key reference to related transaction.
- **`donor_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key reference to donor account.
- **`certified_amount`** (`DECIMAL(14,2)`, `NOT NULL`)  
  Total monetary donation amount declared for tax deduction.
- **`issuance_date`** (`DATE`, `NOT NULL`)  
  Date certificate received executive approval.
- **`delivery_preference`** (`ENUM`, `NOT NULL`)  
  Selected method for document dispatch.  
  *Permitted values: `Email PDF (Softcopy)`, `Postal Mail`, `Hand Delivered`*
- **`dispatch_date`** (`DATE`, `NULLABLE`)  
  Date document was dispatched to donor.

## 6. `user_accounts`

Controls platform access, staff sign-in credentials, and role privileges.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique system user identifier.
- **`email_address`** (`VARCHAR(150)`, `UNIQUE`, `NOT NULL`)  
  Corporate email address used for portal access.
- **`password_hash`** (`VARCHAR(255)`, `NULLABLE`)  
  Unused. Supabase Auth keeps the real password. Can be dropped later.
- **`auth_user_id`** (`UUID`, `UNIQUE`, `NULLABLE`, `FK -> auth.users.id`)  
  The Supabase Auth user this account belongs to. Sign-in works through Supabase Auth, and this links the person to their role and status.
- **`user_role`** (`ENUM`, `NOT NULL`)  
  Division role and system permissions.  
  *Permitted values:*
  - *`Conversion Officer`*
  - *`Retention Officer`*
  - *`Donor Care Officer`*
  - *`Division Head`*
  - *`System Administrator`*
- **`account_status`** (`ENUM`, `NOT NULL`)  
  Current status of user account.  
  *Permitted values: `Active`, `Suspended`*

## 7. `proposals`

Stores generated proposal letters as saved text, and records their dispatch to the prospect.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique proposal record identifier.
- **`prospect_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key reference to the prospect the letter is addressed to.
- **`template_id`** (`VARCHAR(50)`, `NOT NULL`)  
  Template the letter was started from (reference only).
- **`letter_date`** (`DATE`, `NOT NULL`)  
  Date printed on the letter.
- **`signatory_name`** (`VARCHAR(100)`, `NOT NULL`)  
  Name of the signatory, copied as text when the letter is generated.
- **`signatory_title`** (`VARCHAR(100)`, `NULLABLE`)  
  Title of the signatory, copied as text when the letter is generated.
- **`letter_text`** (`TEXT`, `NOT NULL`)  
  Final letter text, including any manual edits by the officer.
- **`status`** (`ENUM`, `NOT NULL`)  
  Stage of the proposal letter. A `Sent` proposal is not edited again.  
  *Permitted values: `Generated`, `Sent`*
- **`delivery_preference`** (`ENUM`, `NULLABLE`)  
  Method used to dispatch the letter. Empty until the letter is sent.  
  *Permitted values: `Email PDF (Softcopy)`, `Postal Mail`, `Hand Delivered`*
- **`dispatched_at`** (`TIMESTAMPTZ`, `NULLABLE`)  
  Date and time the letter was dispatched. Empty until the letter is sent.
- **`email_subject`** (`VARCHAR(200)`, `NULLABLE`)  
  Subject of the email sent with the PDF. Empty for Postal Mail and Hand Delivered.
- **`email_body`** (`TEXT`, `NULLABLE`)  
  Message of the email sent with the PDF, including any edits by the officer. Empty for Postal Mail and Hand Delivered.
- **`created_by`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference to the user account that generated the letter. Set by the database from the signed-in user.
- **`file_path`** (`TEXT`, `NULLABLE`)  
  Reserved for a stored PDF file. Not used yet.

Sending a proposal sets `status` to `Sent` and updates `lead_prospects.pipeline_status` to `Proposal Sent`, in the same transaction.

## 6b. `renewals`

Stores generated renewal letters as saved text, and records their dispatch to the donor. It has the same shape as `proposals`, but it points at a donor.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique renewal record identifier.
- **`donor_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key reference to the donor the letter is addressed to. A donor with saved renewals cannot be deleted.
- **`template_id`** (`VARCHAR(50)`, `NOT NULL`)  
  Template the letter was started from (reference only).
- **`letter_date`** (`DATE`, `NOT NULL`)  
  Date printed on the letter.
- **`signatory_name`** (`VARCHAR(100)`, `NOT NULL`)  
  Name of the signatory, copied as text when the letter is generated.
- **`signatory_title`** (`VARCHAR(100)`, `NULLABLE`)  
  Title of the signatory, copied as text when the letter is generated.
- **`letter_text`** (`TEXT`, `NOT NULL`)  
  Final letter text, including any manual edits by the officer.
- **`renewal_amount`** (`DECIMAL(14,2)`, `NULLABLE`)  
  Amount shown in the letter. Starts as the donor's latest pledge and can be edited by the officer. Empty if no amount was given.
- **`status`** (`ENUM`, `NOT NULL`)  
  Stage of the renewal letter. A `Sent` renewal is not edited again.  
  *Permitted values: `Generated`, `Sent`*
- **`delivery_preference`**, **`dispatched_at`**, **`email_subject`**, **`email_body`**  
  Same as in `proposals`. Empty until the letter is sent (Send Renewal).
- **`created_by`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference to the user account that generated the letter. Set by the database from the signed-in user.
- **`file_path`** (`TEXT`, `NULLABLE`)  
  Reserved for a stored PDF file. Not used yet.

Generating a renewal (`generate_renewal()`) saves the letter, moves the donor's `engagement_status` to `Renewal Started` (only from `Uncontacted`, `Followed-up` or `Lapsed Donor`; `Renewal Started` and `Recommitted` stay), and adds a line to `donor_outreach_activities`, all in the same transaction.

Everyone signed in can read renewals. Only the Retention Officer, Donor Care Officer and System Administrator can create or update them. Renewals cannot be deleted from the app.

Sending a renewal (`send_renewal()`) marks it `Sent`, stores `delivery_preference`, `dispatched_at`, `email_subject` and `email_body`, and adds a line to `donor_outreach_activities` ("Renewal letter sent by ..."), all in the same transaction. It only works on a `Generated` renewal, and an `Email PDF (Softcopy)` send needs a valid donor email address. It does not change the donor's `engagement_status`. A database trigger (`trigger_block_sent_renewal_changes`) locks a renewal that is already `Sent`: its content and dispatch details cannot change. The only exception is `created_by`, which Postgres clears when the officer's account is deleted. Reopening a sent renewal will need a higher role's approval (a separate feature).

## 6c. `thank_you_letters`

Stores generated thank-you letters (the receipt letter sent to a donor once their gift is cleared) as saved text. It has the same shape as `renewals`, but it points at a transaction. One row per generated letter.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique letter record identifier.
- **`transaction_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key reference to the transaction the letter thanks the donor for. A transaction with saved letters cannot be deleted.
- **`template_id`** (`VARCHAR(50)`, `NOT NULL`)  
  Template the letter was started from (reference only).
- **`letter_date`** (`DATE`, `NOT NULL`)  
  Date printed on the letter.
- **`signatory_name`** (`VARCHAR(100)`, `NOT NULL`) and **`signatory_title`** (`VARCHAR(100)`, `NULLABLE`)  
  Who signs the letter.
- **`letter_text`** (`TEXT`, `NOT NULL`)  
  The final letter text, including any edits the officer made.
- **`cleared_amount`** (`DECIMAL(14,2)`, `NULLABLE`)  
  The amount the letter thanks the donor for. The database copies it from `transactions.amount_collected`; the browser cannot set it.
- **`status`** (`thank_you_letter_status_enum`, `NOT NULL`, default `Generated`)  
  `Generated` (saved, not yet sent) or `Sent`.
- **`delivery_preference`** (`delivery_preference_enum`, `NOT NULL`, default `Email PDF (Softcopy)`)  
  How the letter is delivered. Prefilled from the transaction's certificate when there is one; the officer can change it.
- **`dispatched_at`**, **`email_subject`**, **`email_body`** (all `NULLABLE`)  
  Empty until a letter is sent (Send Receipt). When it is sent, the email fields hold the subject and message that went out (for Postal Mail and Hand Delivered they stay empty).
- **`created_by`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference to the user account that generated the letter. Set by the database from the signed-in user.
- **`created_at`**, **`updated_at`** (`TIMESTAMPTZ`)  
  Maintained by the database.

A transaction can have at most one `Generated` (unsent) letter. A partial unique index enforces this in the database.

Generating a letter (`generate_thank_you_letter()`) only works for a transaction in `Dispatch Preparation` with a real OR no. (not a `PENDING-` placeholder). If the transaction already has an unsent letter, that letter is updated instead of a second one being added. Generating does not change the transaction's `treasury_clearance_status` and writes no history line; the transaction is finalized when the letter is sent.

Donor Care Officers, Division Heads and System Administrators can read letters. Only Donor Care Officers and System Administrators can create or update them. Letters cannot be deleted from the app.

Sending a letter (`send_thank_you_letter()`) marks it `Sent`, stores `dispatched_at`, `email_subject` and `email_body`, finalizes the transaction (`treasury_clearance_status` becomes `Transaction Finalized`, and `fulfillment_date` is set to today in Manila time unless it already has a date), and adds a line to `donor_outreach_activities` ("Thank-you letter (OR No. ...) sent by ..."), all in the same transaction. It only works on a `Generated` letter whose transaction is in `Dispatch Preparation` or already `Transaction Finalized`, and an `Email PDF (Softcopy)` send needs a valid donor email address. The delivery is the one saved on the letter. It does not change the donor's `engagement_status`. A database trigger (`trigger_block_sent_thank_you_letter_changes`) locks a letter that is already `Sent`: its content and dispatch details cannot change. The only exception is `created_by`, which Postgres clears when the officer's account is deleted. Reopening a sent letter will need a higher role's approval (a separate feature).

## 8. `officer_profiles`

Stores staff details used in letters, kept separate from the sign-in credentials in `user_accounts`. The officer's email is read from `user_accounts.email_address`.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique officer profile identifier.
- **`user_id`** (`INTEGER`, `FK`, `UNIQUE`, `NULLABLE`)  
  Foreign key reference to the user account. One profile per account. Empty for a person with no sign-in account (for example a signatory).
- **`full_name`** (`VARCHAR(100)`, `NOT NULL`)  
  Officer name as printed in letters.
- **`job_title`** (`VARCHAR(100)`, `NULLABLE`)  
  Officer job title as printed in letters.
- **`phone_number`** (`VARCHAR(50)`, `NULLABLE`)  
  Officer contact number as printed in letters.
- **`is_signatory`** (`BOOLEAN`, `NOT NULL`, default `false`)  
  `true` when this person can sign letters. Only these profiles appear in the Signatory dropdown.

## 9. `lead_outreach_activities`

Stores the chronological outreach history, call notes, status transitions, and follow-up plans for prospects.

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique outreach activity record identifier.
- **`prospect_id`** (`INTEGER`, `FK`, `NOT NULL`)  
  Foreign key reference to `lead_prospects`.
- **`status`** (`ENUM`, `NOT NULL`)  
  Pipeline status at the time of outreach touchpoint.
- **`followup_date`** (`DATE`, `NULLABLE`)  
  Target date set for the subsequent outreach action.
- **`notes`** (`TEXT`, `NOT NULL`)  
  Detailed notes, summary of discussion, or action plan from the touchpoint.
- **`recorded_by`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference to `user_accounts` for the officer who logged the outreach.
- **`created_at`** (`TIMESTAMPTZ`, `NOT NULL`, `DEFAULT NOW()`)  
  Timestamp when the outreach entry was recorded.

## 10. `notifications`

Stores persistent system notifications, reminders, and cross-module workflow alerts (such as notices sent to Donor Care when a prospect is secured).

- **`id`** (`INTEGER`, `PK`, `AUTO_INCREMENT`, `UNIQUE`)  
  Unique notification identifier.
- **`title`** (`VARCHAR(150)`, `NOT NULL`)  
  Short headline of the notification.
- **`message`** (`TEXT`, `NOT NULL`)  
  Full descriptive message body.
- **`module`** (`VARCHAR(50)`, `NOT NULL`)  
  Module context: `Donor Conversion`, `Donor Retention`, or `Donor Care`.
- **`type`** (`VARCHAR(50)`, `NOT NULL`)  
  Notification category: `prospect`, `proposal`, `recommitted`, `care_notice`, `receipt`, `followup_due`, or `overdue`.
- **`is_alert`** (`BOOLEAN`, `DEFAULT FALSE`)  
  Flag indicating high priority or urgency.
- **`is_read`** (`BOOLEAN`, `DEFAULT FALSE`)  
  Status tracking whether the notification has been marked read by the recipient.
- **`assigned_officer`** (`VARCHAR(100)`, `NULLABLE`)  
  Target officer recipient (or `NULL` if broadcast to all module users).
- **`link_url`** (`TEXT`, `NULLABLE`)  
  In-app route link associated with the alert action.
- **`user_id`** (`INTEGER`, `FK`, `NULLABLE`)  
  Foreign key reference to `user_accounts` if targeted to a specific user.
- **`created_at`** (`TIMESTAMPTZ`, `NOT NULL`, `DEFAULT NOW()`)  
  Creation timestamp.
