import {
  test,
  expect,
  request as pwRequest,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

// DTI0-30 send receipt tests. They run against the LIVE Supabase project and the running app
// (the app must NOT be in MAIL_MODE=send: start it with MAIL_MODE=dry-run, or use
// docker-compose.e2e.yml). Sent letters cannot be deleted from the app (no DELETE policy), so every
// test letter carries the marker "E2E TEST" in its text; remove them afterwards in the Supabase
// SQL editor with:
//   delete from thank_you_letters where letter_text like '%E2E TEST%';
// Sending finalizes a transaction, so before each test the transaction goes back to Dispatch
// Preparation, and afterAll puts back its original values, the donor's email and removes the
// history lines the tests created.
//
// Run: E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... npx playwright test e2e/send-receipt.spec.ts
// TEST_PASSWORD is read from the gitignored file .env.e2e (one line: TEST_PASSWORD=...), or from
// the environment.
try {
  process.loadEnvFile(".env.e2e");
} catch {
  // No .env.e2e file: TEST_PASSWORD must then come from the environment.
}

const PASSWORD = process.env.TEST_PASSWORD;
const URL = process.env.E2E_SUPABASE_URL;
const KEY = process.env.E2E_SUPABASE_KEY;
const skip = !PASSWORD || !URL || !KEY;

// A transaction in Dispatch Preparation with a real OR no., whose donor has a valid email address.
const TRANSACTION_ID = Number(process.env.E2E_TRANSACTION_ID ?? 469);

const DONOR_CARE = process.env.E2E_DONOR_CARE ?? "haychel.tordecilla@caritas.mnl";
const DIVISION_HEAD = "rye.zotomayor@caritas.mnl";

const EMAIL = "Email PDF (Softcopy)";
const POSTAL = "Postal Mail";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function accessToken(request: APIRequestContext, email: string) {
  const res = await request.post(`${URL}/auth/v1/token?grant_type=password`, {
    headers: { apikey: KEY! },
    data: { email, password: PASSWORD },
  });
  expect(res.ok(), `sign-in as ${email}`).toBeTruthy();
  return (await res.json()).access_token as string;
}

// A tiny REST helper that acts as one signed-in user (so row level security applies).
function asUser(request: APIRequestContext, token: string) {
  const headers = { apikey: KEY!, Authorization: `Bearer ${token}` };
  return {
    get: (path: string) => request.get(`${URL}/rest/v1/${path}`, { headers }),
    patch: (path: string, data: unknown) =>
      request.patch(`${URL}/rest/v1/${path}`, { headers, data }),
    del: (path: string) => request.delete(`${URL}/rest/v1/${path}`, { headers }),
    rpc: (fn: string, data: unknown) =>
      request.post(`${URL}/rest/v1/rpc/${fn}`, {
        headers: { ...headers, Prefer: "return=representation" },
        data,
      }),
  };
}
type Api = ReturnType<typeof asUser>;

async function signInUi(page: Page, email: string) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD!);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await expect(page).toHaveURL(/^(?!.*\/login).*$/, { timeout: 30000 });
}

const enc = encodeURIComponent;
const sendPath = "/donor-care/receipts/send-receipt";

// Today's date in Manila, the way the database stamps fulfillment_date.
const manilaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

type TransactionRow = {
  id: number;
  donor_id: number;
  official_receipt_no: string;
  treasury_clearance_status: string;
  fulfillment_date: string | null;
};
type Donor = { id: number; email_address: string };

async function createLetter(api: Api, delivery: string): Promise<number> {
  const res = await api.rpc("generate_thank_you_letter", {
    p_transaction_id: TRANSACTION_ID,
    p_template_id: "standard-thank-you",
    p_letter_date: "2026-11-30",
    p_signatory_name: "Fr. Anton C.T. Pascual",
    p_signatory_title: "Executive Director",
    p_letter_text: "E2E TEST thank-you letter",
    p_delivery: delivery,
  });
  expect(res.ok(), `generate_thank_you_letter: ${await res.text()}`).toBeTruthy();
  return (await res.json()).id as number;
}

function sendLetter(api: Api, id: number, subject: string | null = null, body: string | null = null) {
  return api.rpc("send_thank_you_letter", {
    p_letter_id: id,
    p_email_subject: subject,
    p_email_body: body,
  });
}

async function letterRow(api: Api, id: number) {
  const res = await api.get(
    `thank_you_letters?id=eq.${id}&select=status,delivery_preference,dispatched_at,email_subject,email_body,letter_text`,
  );
  return (await res.json())[0];
}

async function transactionRow(api: Api): Promise<TransactionRow> {
  const res = await api.get(
    `transactions?id=eq.${TRANSACTION_ID}&select=id,donor_id,official_receipt_no,treasury_clearance_status,fulfillment_date`,
  );
  return (await res.json())[0];
}

async function donorStatus(api: Api, donorId: number): Promise<string> {
  const res = await api.get(`donor_profiles?id=eq.${donorId}&select=engagement_status`);
  return (await res.json())[0].engagement_status;
}

test.describe.configure({ mode: "serial" });

test.describe("DTI0-30 send receipt", () => {
  test.skip(skip, "TEST_PASSWORD, E2E_SUPABASE_URL or E2E_SUPABASE_KEY not set");

  const startedAt = new Date().toISOString();
  // Our own request context: the { request } fixture of beforeAll cannot be reused inside tests.
  let ctx: APIRequestContext;
  let api: Api;
  let headApi: Api;
  let original: TransactionRow;
  let donor: Donor;
  let sentId: number;
  let openId: number;

  // Sending finalizes the transaction. This puts it back to how the tests found it, so the next
  // test can create a fresh letter.
  async function resetTransaction() {
    const res = await api.patch(`transactions?id=eq.${TRANSACTION_ID}`, {
      treasury_clearance_status: original.treasury_clearance_status,
      fulfillment_date: original.fulfillment_date,
    });
    expect(res.ok(), `reset transaction: ${await res.text()}`).toBeTruthy();
  }

  test.beforeAll(async () => {
    ctx = await pwRequest.newContext();
    api = asUser(ctx, await accessToken(ctx, DONOR_CARE));
    headApi = asUser(ctx, await accessToken(ctx, DIVISION_HEAD));

    original = await transactionRow(api);
    expect(original, `transaction ${TRANSACTION_ID} exists`).toBeTruthy();
    expect(original.treasury_clearance_status, "the test transaction must be in Dispatch Preparation").toBe(
      "Dispatch Preparation",
    );
    const res = await api.get(`donor_profiles?id=eq.${original.donor_id}&select=id,email_address`);
    donor = (await res.json())[0];
    expect(donor.email_address, "the test donor needs a valid email address").toMatch(EMAIL_PATTERN);

    // An open letter left by an earlier run of these tests is fine (createLetter just updates it,
    // and it cannot be deleted from the app). Anyone else's open letter is not.
    const open = (await (
      await api.get(
        `thank_you_letters?transaction_id=eq.${TRANSACTION_ID}&status=eq.Generated&select=id,letter_text`,
      )
    ).json()) as { id: number; letter_text: string }[];
    expect(
      open.filter((letter) => !letter.letter_text.includes("E2E TEST")),
      "the test transaction must have no open letter that is not a test letter",
    ).toHaveLength(0);
  });

  test.afterAll(async () => {
    if (api && original && donor) {
      await resetTransaction();
      await api.patch(`donor_profiles?id=eq.${donor.id}`, { email_address: donor.email_address });
      await api.del(
        `donor_outreach_activities?donor_id=eq.${donor.id}&notes=like.${enc("Thank-you letter (OR No.*")}&created_at=gte.${enc(startedAt)}`,
      );
      console.log("Cleanup SQL: delete from thank_you_letters where letter_text like '%E2E TEST%';");
    }
    await ctx?.dispose();
  });

  test("Postal Mail send marks the letter Sent, finalizes the transaction and adds one history line", async () => {
    const id = await createLetter(api, POSTAL);
    const statusBefore = await donorStatus(api, donor.id);

    const res = await sendLetter(api, id);
    expect(res.ok(), await res.text()).toBeTruthy();

    const row = await letterRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.dispatched_at).not.toBeNull();
    expect(row.email_subject).toBeNull();
    expect(row.email_body).toBeNull();

    const tx = await transactionRow(api);
    expect(tx.treasury_clearance_status).toBe("Transaction Finalized");
    expect(tx.fulfillment_date).toBe(manilaToday());

    const history = await (
      await api.get(
        `donor_outreach_activities?donor_id=eq.${donor.id}&notes=like.${enc("Thank-you letter (OR No.*")}&created_at=gte.${enc(startedAt)}&select=id,notes`,
      )
    ).json();
    expect(history).toHaveLength(1);
    expect(history[0].notes).toContain(original.official_receipt_no);
    // Sending does not change the donor's engagement status.
    expect(await donorStatus(api, donor.id)).toBe(statusBefore);
    sentId = id;
  });

  test("an email send saves the subject and the message", async () => {
    await resetTransaction();
    const id = await createLetter(api, EMAIL);
    const res = await sendLetter(api, id, "E2E TEST subject", "E2E TEST body");
    expect(res.ok(), await res.text()).toBeTruthy();
    const row = await letterRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.delivery_preference).toBe(EMAIL);
    expect(row.email_subject).toBe("E2E TEST subject");
    expect(row.email_body).toBe("E2E TEST body");
  });

  test("a second send is refused", async () => {
    const res = await sendLetter(api, sentId);
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toContain("already sent");
  });

  test("a sent letter cannot be changed directly", async () => {
    const res = await api.patch(`thank_you_letters?id=eq.${sentId}`, { letter_text: "E2E TEST changed" });
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toContain("already been sent");
    expect((await letterRow(api, sentId)).letter_text).toBe("E2E TEST thank-you letter");
  });

  test("an existing fulfillment date is kept", async () => {
    await resetTransaction();
    const patched = await api.patch(`transactions?id=eq.${TRANSACTION_ID}`, {
      fulfillment_date: "2026-01-15",
    });
    expect(patched.ok(), await patched.text()).toBeTruthy();
    const id = await createLetter(api, POSTAL);
    const res = await sendLetter(api, id);
    expect(res.ok(), await res.text()).toBeTruthy();
    expect((await transactionRow(api)).fulfillment_date).toBe("2026-01-15");
  });

  test("an email send is refused for a donor with no valid email address, and nothing changes", async () => {
    await resetTransaction();
    try {
      await api.patch(`donor_profiles?id=eq.${donor.id}`, { email_address: "not-an-email" });
      const id = await createLetter(api, EMAIL);
      const res = await sendLetter(api, id, "Subject", "Body");
      expect(res.ok()).toBeFalsy();
      expect(await res.text()).toContain("no valid email");
      expect((await letterRow(api, id)).status).toBe("Generated");
      expect((await transactionRow(api)).treasury_clearance_status).toBe("Dispatch Preparation");
    } finally {
      await api.patch(`donor_profiles?id=eq.${donor.id}`, { email_address: donor.email_address });
    }
  });

  test("a Division Head can read a letter but cannot send it", async () => {
    await resetTransaction();
    openId = await createLetter(api, POSTAL);
    const seen = await (await headApi.get(`thank_you_letters?id=eq.${openId}&select=id`)).json();
    expect(seen).toHaveLength(1);

    const res = await sendLetter(headApi, openId);
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toContain("not allowed");
    expect((await letterRow(api, openId)).status).toBe("Generated");
    expect((await transactionRow(api)).treasury_clearance_status).toBe("Dispatch Preparation");
  });

  test("screen: a missing or invalid letter id shows the not-found message", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    for (const id of ["abc", "999999999"]) {
      await page.goto(`${sendPath}?letterId=${id}`);
      await expect(page.getByText(/That letter was not found/)).toBeVisible({ timeout: 60000 });
    }
  });

  test("screen: a Division Head can review but not send", async ({ page }) => {
    await signInUi(page, DIVISION_HEAD);
    await page.goto(`${sendPath}?letterId=${openId}`);
    await expect(page.getByText("Dispatch prepared")).toBeVisible({ timeout: 60000 });
    await expect(page.getByText(/your role cannot send it/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Mark as dispatched|Send to donor)$/ })).toHaveCount(0);
  });

  test("screen: a Postal Mail letter can be marked as dispatched", async ({ page }) => {
    await resetTransaction();
    const id = await createLetter(api, POSTAL);
    await signInUi(page, DONOR_CARE);
    await page.goto(`${sendPath}?letterId=${id}`);
    await expect(page.getByText("Dispatch prepared")).toBeVisible({ timeout: 60000 });
    await expect(page.getByText(/Nothing is emailed/)).toBeVisible();

    // In dev mode the page can still be hydrating, and a click before that is lost. Click again
    // until the confirmation shows, which proves React registered it.
    await expect(async () => {
      await page.getByRole("button", { name: /^Mark as dispatched$/ }).click();
      await expect(page.getByRole("button", { name: /^Confirm and send$/ })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 30000 });
    await page.getByRole("button", { name: /^Confirm and send$/ }).click();

    await expect(page).toHaveURL(/\/donor-care\/transactions/, { timeout: 30000 });
    expect((await letterRow(api, id)).status).toBe("Sent");
    expect((await transactionRow(api)).treasury_clearance_status).toBe("Transaction Finalized");
  });

  test("screen: an email letter is sent in test mode with the default subject and message", async ({ page }) => {
    await resetTransaction();
    const id = await createLetter(api, EMAIL);
    await signInUi(page, DONOR_CARE);
    await page.goto(`${sendPath}?letterId=${id}`);
    // Guard: this note only shows when the server is NOT in send mode.
    await expect(page.getByText(/Test mode/)).toBeVisible({ timeout: 60000 });
    await expect(page.getByText(/Attached:/)).toContainText("Receipt_");
    await expect(page.locator("#subject")).toHaveValue(/^Thank you for your gift to Caritas Manila: /);

    await expect(async () => {
      await page.getByRole("button", { name: /^Send to donor$/ }).click();
      await expect(page.getByRole("button", { name: /^Confirm and send$/ })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 30000 });
    await page.getByRole("button", { name: /^Confirm and send$/ }).click();

    await expect(page).toHaveURL(/\/donor-care\/transactions/, { timeout: 30000 });
    const row = await letterRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.delivery_preference).toBe(EMAIL);
    expect(row.email_subject).toMatch(/^Thank you for your gift to Caritas Manila: /);
    expect(row.email_body).toContain(original.official_receipt_no);
    expect((await transactionRow(api)).treasury_clearance_status).toBe("Transaction Finalized");
  });

  test("screen: a sent letter is shown read-only", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    await page.goto(`${sendPath}?letterId=${sentId}`);
    await expect(page.getByText("Sent", { exact: true }).first()).toBeVisible({ timeout: 60000 });
    await expect(page.getByRole("button", { name: /^(Mark as dispatched|Send to donor)$/ })).toHaveCount(0);
  });
});
