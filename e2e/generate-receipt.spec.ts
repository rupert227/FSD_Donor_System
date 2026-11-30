import {
  test,
  expect,
  request as pwRequest,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

// DTI0-28 generate receipt (thank-you letter) tests. They run against the LIVE Supabase project
// and the running app. Generating a letter saves a row in thank_you_letters, and saved letters
// cannot be deleted from the app (no DELETE policy), so remove the test rows afterwards in the
// Supabase SQL editor with:
//   delete from thank_you_letters where transaction_id in (469, 484);
// Generating never changes a transaction, so nothing else needs to be put back.
//
// Run: TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... npx playwright test e2e/generate-receipt.spec.ts
// (or in Docker: see docker-compose.e2e.yml)
const PASSWORD = process.env.TEST_PASSWORD;
const SUPABASE_URL = process.env.E2E_SUPABASE_URL;
const KEY = process.env.E2E_SUPABASE_KEY;
const skip = !PASSWORD || !SUPABASE_URL || !KEY;

// The transactions the tests use, picked by id (donors can share a name). On 2026-11-30:
//  469 Dispatch Preparation, no certificate    484 Dispatch Preparation, with a certificate
//  476 Dispatch Preparation (only used by Division Head, never saved)
//  1 Transaction Finalized   498 Receipt Verification (PENDING- OR no.)   505 Certificate Creation
// Transaction 521 holds a letter that was saved by hand; the tests never touch it.
const NO_COD = Number(process.env.E2E_TX_NO_COD ?? 469);
const WITH_COD = Number(process.env.E2E_TX_WITH_COD ?? 484);
const OTHER_OPEN = Number(process.env.E2E_TX_OTHER_OPEN ?? 476);
const FINALIZED = 1;
const PENDING_OR = 498;
const CERT_CREATION = 505;

const DONOR_CARE = "haychel.tordecilla@caritas.mnl";
const DIVISION_HEAD = "rye.zotomayor@caritas.mnl";

const NOT_READY = "That transaction is not ready for a thank-you letter";
const STAGE_ERROR = "Only transactions in Dispatch Preparation can get a thank-you letter";

async function accessToken(request: APIRequestContext, email: string) {
  const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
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
    get: (path: string) => request.get(`${SUPABASE_URL}/rest/v1/${path}`, { headers }),
    rpc: (fn: string, data: unknown) =>
      request.post(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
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

// The transaction the page should show, as the database has it.
async function transactionRow(api: Api, id: number) {
  const res = await api.get(
    `transactions?id=eq.${id}&select=id,treasury_clearance_status,amount_collected,official_receipt_no`,
  );
  expect(res.ok(), `read transaction ${id}`).toBeTruthy();
  const rows = (await res.json()) as {
    treasury_clearance_status: string;
    amount_collected: string | number;
    official_receipt_no: string;
  }[];
  expect(rows).toHaveLength(1);
  return rows[0];
}

async function lettersFor(api: Api, transactionId: number) {
  const res = await api.get(
    `thank_you_letters?transaction_id=eq.${transactionId}&select=id,status,cleared_amount,delivery_preference,letter_text,signatory_name`,
  );
  expect(res.ok(), `read letters for ${transactionId}`).toBeTruthy();
  return (await res.json()) as {
    id: number;
    status: string;
    cleared_amount: string | number;
    delivery_preference: string;
    letter_text: string;
    signatory_name: string;
  }[];
}

function generateLetter(api: Api, transactionId: number, text: string, delivery = "Email PDF (Softcopy)") {
  return api.rpc("generate_thank_you_letter", {
    p_transaction_id: transactionId,
    p_template_id: "standard-thank-you",
    p_letter_date: "2026-11-30",
    p_signatory_name: "Fr. Anton C.T. Pascual",
    p_signatory_title: "Executive Director",
    p_letter_text: text,
    p_delivery: delivery,
  });
}

// Opens the transaction list and clicks one option. The dev page may not be hydrated yet, so
// retry until the visible effect appears.
async function pickTransaction(page: Page, orNo: string) {
  await expect(async () => {
    await page.locator("#transaction").click();
    await page.getByRole("option", { name: new RegExp(orNo) }).click({ timeout: 3000 });
    await expect(page.locator("#transaction")).toHaveValue(new RegExp(orNo), { timeout: 3000 });
  }).toPass({ timeout: 40000 });
}

// Chooses a delivery option from the custom dropdown (retries for the same reason).
async function chooseDelivery(page: Page, from: string, to: string) {
  await expect(async () => {
    await page.getByRole("button", { name: from, exact: true }).click();
    await page.getByText(to, { exact: true }).click({ timeout: 3000 });
    await expect(page.getByRole("button", { name: to, exact: true })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 40000 });
}

// Presses Generate. Prompts left in the letter or a letter over one page ask first; go on.
async function pressGenerate(page: Page) {
  const button = page.getByRole("button", { name: /Generate letter/ });
  await expect(button).toBeEnabled({ timeout: 30000 });
  await button.click();
  await page
    .getByRole("button", { name: "Continue anyway" })
    .click({ timeout: 3000 })
    .catch(() => {});
}

test.describe.serial("DTI0-28 generate receipt (live)", () => {
  test.skip(skip, "needs TEST_PASSWORD, E2E_SUPABASE_URL and E2E_SUPABASE_KEY");

  let care: Api;
  let head: Api;
  let savedLetterId = 0;

  test.beforeAll(async () => {
    const request = await pwRequest.newContext();
    care = asUser(request, await accessToken(request, DONOR_CARE));
    head = asUser(request, await accessToken(request, DIVISION_HEAD));
  });

  test("the picker lists only Dispatch Preparation transactions", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    await page.goto("/donor-care/receipts");
    await expect(page.getByRole("heading", { name: "New thank-you letter" })).toBeVisible();

    await expect(async () => {
      await page.locator("#transaction").click();
      await expect(page.getByRole("option").first()).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 40000 });

    // The same list the database gives: Dispatch Preparation with a real OR no.
    const res = await care.get(
      "transactions?select=id&treasury_clearance_status=eq.Dispatch Preparation&official_receipt_no=not.like.PENDING-*",
    );
    expect(res.ok()).toBeTruthy();
    const expected = ((await res.json()) as unknown[]).length;
    expect(expected).toBeGreaterThan(0);
    await expect(page.getByRole("option")).toHaveCount(expected);

    await expect(page.getByRole("option", { name: /OR-2026-0469/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /OR-2026-0484/ })).toBeVisible();
    // Finalized (OR-2025-0001), Receipt Verification (PENDING-) and Certificate Creation.
    await expect(page.getByRole("option", { name: /OR-2025-0001/ })).toHaveCount(0);
    await expect(page.getByRole("option", { name: /PENDING-/ })).toHaveCount(0);
    await expect(page.getByRole("option", { name: /OR-2026-0505/ })).toHaveCount(0);
  });

  test("no certificate: the fields fill in and the letter has no certificate sentence", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    await page.goto("/donor-care/receipts");
    await pickTransaction(page, "OR-2026-0469");

    await expect(page.getByText("None requested").first()).toBeVisible();
    await expect(
      page.getByText(/Attached is our Official Receipt \(OR\) No\. OR-2026-0469/).first(),
    ).toBeVisible();
    await expect(page.getByText(/Certificate of Donation/)).toHaveCount(0);
  });

  test("with a certificate: the COD shows and the letter has the certificate sentence", async ({ page }) => {
    const res = await care.get(`certificate_of_donation?transaction_id=eq.${WITH_COD}&select=certificate_no`);
    expect(res.ok()).toBeTruthy();
    const certificateNo = ((await res.json()) as { certificate_no: string }[])[0]?.certificate_no;
    expect(certificateNo, "the test transaction has a certificate").toBeTruthy();

    await signInUi(page, DONOR_CARE);
    await page.goto(`/donor-care/receipts?transactionId=${WITH_COD}`);
    await expect(page.locator("#transaction")).toHaveValue(/OR-2026-0484/, { timeout: 30000 });
    await expect(page.getByText(certificateNo).first()).toBeVisible();
    await expect(
      page.getByText(/We also (attach|enclose) Certificate of Donation No\./).first(),
    ).toBeVisible();
  });

  test("choosing Postal Mail changes the letter to Enclosed", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    await page.goto(`/donor-care/receipts?transactionId=${NO_COD}`);
    await expect(page.locator("#transaction")).toHaveValue(/OR-2026-0469/, { timeout: 30000 });
    await expect(page.getByText(/Attached is our Official Receipt/).first()).toBeVisible();

    await chooseDelivery(page, "Email PDF (Softcopy)", "Postal Mail");
    await expect(page.getByText(/Enclosed is our Official Receipt/).first()).toBeVisible();
    await expect(page.getByText(/Attached is our Official Receipt/)).toHaveCount(0);
  });

  test("Generate saves one Generated letter, keeps the stage and opens the send page", async ({ page }) => {
    const before = await transactionRow(care, NO_COD);
    expect(before.treasury_clearance_status).toBe("Dispatch Preparation");
    expect(await lettersFor(care, NO_COD)).toHaveLength(0);

    await signInUi(page, DONOR_CARE);
    await page.goto(`/donor-care/receipts?transactionId=${NO_COD}`);
    await expect(page.locator("#transaction")).toHaveValue(/OR-2026-0469/, { timeout: 30000 });
    await chooseDelivery(page, "Email PDF (Softcopy)", "Postal Mail");
    await pressGenerate(page);

    await expect(page).toHaveURL(/\/donor-care\/receipts\/send-receipt\?letterId=\d+/, {
      timeout: 40000,
    });
    savedLetterId = Number(new URL(page.url(), "http://localhost").searchParams.get("letterId"));
    expect(savedLetterId).toBeGreaterThan(0);

    const letters = await lettersFor(care, NO_COD);
    expect(letters).toHaveLength(1);
    expect(letters[0].id).toBe(savedLetterId);
    expect(letters[0].status).toBe("Generated");
    expect(letters[0].delivery_preference).toBe("Postal Mail");
    // The database copies the collected amount; the browser cannot set it.
    expect(Number(letters[0].cleared_amount)).toBe(Number(before.amount_collected));
    expect(letters[0].letter_text).toContain("Enclosed is our Official Receipt (OR) No. **OR-2026-0469**");
    expect(letters[0].letter_text).not.toContain("****");

    // Generating changes nothing on the transaction.
    const after = await transactionRow(care, NO_COD);
    expect(after.treasury_clearance_status).toBe("Dispatch Preparation");
  });

  test("reopening a transaction with a saved letter shows it, not a new one", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    await page.goto(`/donor-care/receipts?transactionId=${NO_COD}`);
    await expect(page.getByText("Letter Saved")).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(new RegExp(`no\\. ${savedLetterId}\\b`)).first()).toBeVisible();
    // The saved delivery choice comes back.
    await expect(page.getByRole("button", { name: "Postal Mail", exact: true })).toBeVisible();
    await expect(page.getByText(/Enclosed is our Official Receipt/).first()).toBeVisible();
  });

  test("generating again updates the same letter instead of adding one", async () => {
    const res = await generateLetter(care, NO_COD, "E2E TEST updated letter");
    expect(res.ok(), "second generate").toBeTruthy();
    expect((await res.json()).id).toBe(savedLetterId);

    const letters = await lettersFor(care, NO_COD);
    expect(letters).toHaveLength(1);
    expect(letters[0].letter_text).toBe("E2E TEST updated letter");
    expect(letters[0].delivery_preference).toBe("Email PDF (Softcopy)");
  });

  test("a transaction that is not in Dispatch Preparation is refused", async () => {
    for (const id of [FINALIZED, PENDING_OR, CERT_CREATION]) {
      const res = await generateLetter(care, id, "E2E TEST should be refused");
      expect(res.ok(), `generate for ${id} must fail`).toBeFalsy();
      expect((await res.json()).message).toContain(STAGE_ERROR);
    }
    const missing = await generateLetter(care, 999999999, "E2E TEST should be refused");
    expect(missing.ok()).toBeFalsy();
    expect((await missing.json()).message).toContain("was not found");

    const res = await care.get(
      `thank_you_letters?transaction_id=in.(${FINALIZED},${PENDING_OR},${CERT_CREATION})&select=id`,
    );
    expect(await res.json()).toEqual([]);
  });

  test("a transaction id that cannot get a letter shows the not-ready note", async ({ page }) => {
    await signInUi(page, DONOR_CARE);
    for (const value of [String(FINALIZED), "abc"]) {
      await page.goto(`/donor-care/receipts?transactionId=${value}`);
      await expect(page.getByText(NOT_READY)).toBeVisible({ timeout: 30000 });
      await expect(page.locator("#transaction")).toBeVisible();
      await expect(page.locator("#transaction")).toHaveValue("");
    }
    // A page without the parameter has no note.
    await page.goto("/donor-care/receipts");
    await expect(page.locator("#transaction")).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(NOT_READY)).toHaveCount(0);
  });

  test("Division Head can open the page but cannot generate", async ({ page }) => {
    await signInUi(page, DIVISION_HEAD);
    await page.goto(`/donor-care/receipts?transactionId=${NO_COD}`);
    await expect(page.locator("#transaction")).toHaveValue(/OR-2026-0469/, { timeout: 30000 });
    await expect(
      page.getByText("Your role can read thank-you letters but not generate them."),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /Generate letter/ })).toBeDisabled();

    // The database refuses it too, even by calling the function directly.
    const res = await generateLetter(head, OTHER_OPEN, "E2E TEST should be refused");
    expect(res.ok(), "Division Head must not generate").toBeFalsy();
    expect(await lettersFor(care, OTHER_OPEN)).toHaveLength(0);
  });

  test("the Edit Transaction button opens the builder, and closes once finalized", async ({ page }) => {
    await signInUi(page, DONOR_CARE);

    await page.goto(`/donor-care/transactions/edit-transaction?id=${WITH_COD}`);
    const link = page.getByRole("link", { name: "Generate thank-you letter" });
    await expect(link).toBeVisible({ timeout: 30000 });
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/donor-care/receipts\\?transactionId=${WITH_COD}`));
    await expect(page.locator("#transaction")).toHaveValue(/OR-2026-0484/, { timeout: 30000 });

    await page.goto(`/donor-care/transactions/edit-transaction?id=${FINALIZED}`);
    const closed = page.getByText("Generate thank-you letter");
    await expect(closed).toHaveAttribute("title", "This transaction is already finalized", {
      timeout: 30000,
    });
    await expect(page.getByRole("link", { name: "Generate thank-you letter" })).toHaveCount(0);
  });
});
