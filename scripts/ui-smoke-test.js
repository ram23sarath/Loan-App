#!/usr/bin/env node
import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(scriptDir, "..");
const reportDir = path.join(projectDir, "artifacts", "ui-smoke");
const startedAt = new Date();
const runId = startedAt.toISOString().replace(/[:.]/g, "-");
const reportPath = path.join(reportDir, `report-${runId}.json`);
const baseURL = process.env.SMOKE_BASE_URL || "http://127.0.0.1:5173";
const email = process.env.SMOKE_TEST_EMAIL;
const password = process.env.SMOKE_TEST_PASSWORD;
const writeMode = process.argv.includes("--write");
const rounds = Number.parseInt(process.env.SMOKE_ROUNDS || "1", 10);
const results = [];
const browserIssues = [];
const createdDummyData = [];

const routes = [
  { path: "/home", name: "Home", expected: /Welfare Loan App/i },
  { path: "/", name: "Add customer", expected: /Onboard New Customer/i, admin: true },
  { path: "/add-record", name: "Add record", expected: /Record an Action/i, admin: true },
  { path: "/customers", name: "Customers", expected: /All Customers/i, admin: true },
  { path: "/loans", name: "Loans", expected: /Loan Details/i },
  { path: "/loan-seniority", name: "Loan seniority", expected: /Loan Seniority/i },
  { path: "/subscriptions", name: "Subscriptions", expected: /Subscription Details/i },
  { path: "/summary", name: "Summary", expected: /Summary|Annual|Report/i },
  { path: "/data", name: "Expenditure", expected: /New Data Entry|All Entries|Misc Entries/i },
  { path: "/audit-log", name: "Audit log", expected: /Audit Log|Activity Audit|Audit/i, admin: true },
  { path: "/trash", name: "Trash", expected: /^Trash$/im, admin: true },
];

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function validateConfig() {
  if (!email || !password) {
    throw new Error("Set SMOKE_TEST_EMAIL and SMOKE_TEST_PASSWORD before running the UI smoke test.");
  }
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) {
    throw new Error("SMOKE_ROUNDS must be a whole number from 1 through 10.");
  }
  if (writeMode && process.env.SMOKE_TEST_ALLOW_WRITES !== "YES") {
    throw new Error("Write mode requires SMOKE_TEST_ALLOW_WRITES=YES and the --write argument.");
  }

  const url = new URL(baseURL);
  const isLocalHost = (hostname) => ["localhost", "127.0.0.1", "::1"].includes(hostname);
  const appIsRemote = !isLocalHost(url.hostname);
  let backendIsRemote = true;
  if (process.env.VITE_SUPABASE_URL) {
    backendIsRemote = !isLocalHost(new URL(process.env.VITE_SUPABASE_URL).hostname);
  }
  if (writeMode && (appIsRemote || backendIsRemote) && process.env.SMOKE_TEST_ALLOW_REMOTE_WRITES !== "YES") {
    throw new Error("Writes to a hosted or unknown backend require SMOKE_TEST_ALLOW_REMOTE_WRITES=YES.");
  }
}

function skip(name, reason) {
  results.push({ name, status: "skipped", reason });
  console.log(`SKIP ${name}: ${reason}`);
}

async function check(page, name, action) {
  const stepStartedAt = Date.now();
  try {
    const details = await action();
    results.push({ name, status: "passed", durationMs: Date.now() - stepStartedAt, ...(details || {}) });
    console.log(`PASS ${name}`);
    return true;
  } catch (error) {
    const screenshot = path.join(reportDir, `failure-${results.length + 1}-${runId}.png`);
    try {
      await page.screenshot({ path: screenshot, fullPage: true, timeout: 10000 });
    } catch {}
    results.push({
      name,
      status: "failed",
      durationMs: Date.now() - stepStartedAt,
      error: errorText(error),
      screenshot: path.relative(projectDir, screenshot),
    });
    console.error(`FAIL ${name}: ${errorText(error)}`);
    return false;
  }
}

async function expectRoute(page, route) {
  await page.goto(new URL(route.path, baseURL).toString(), { waitUntil: "domcontentloaded" });
  await page.getByText(route.expected).first().waitFor({ state: "visible", timeout: 15000 });
  const actualPath = new URL(page.url()).pathname;
  if (actualPath !== route.path) {
    throw new Error(`Expected route ${route.path}, but the app opened ${actualPath}. The account may not have access.`);
  }
  const visibleAppError = page.getByText(/failed to (load|fetch)|something went wrong|permission denied/i).first();
  if (await visibleAppError.isVisible().catch(() => false)) {
    throw new Error(`Visible app error: ${(await visibleAppError.innerText()).trim()}`);
  }
}

async function login(page) {
  await page.goto(new URL("/login", baseURL).toString(), { waitUntil: "domcontentloaded" });
  await page.getByLabel("Phone Number").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /^Login$/i }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 45000 });
  await page.goto(new URL("/home", baseURL).toString(), { waitUntil: "domcontentloaded" });
  await page.getByText(/Welfare Loan App/i).first().waitFor({ state: "visible", timeout: 20000 });
}

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function submitDummyRecords(page) {
  const phone = `9${String(Date.now()).slice(-9)}`;
  const customerName = `SMOKE-${runId}`;
  createdDummyData.push({
    customer: { name: customerName, phone },
    records: ["loan", "installment", "subscription"],
    status: "attempted",
    cleanup: "Customers → find this name → move to Trash",
  });

  const customerCreated = await check(page, "Create tagged dummy customer", async () => {
    await page.goto(new URL("/", baseURL).toString(), { waitUntil: "domcontentloaded" });
    await page.getByLabel("Customer Name").fill(customerName);
    await page.getByLabel("Phone Number").fill(phone);
    await page.getByRole("button", { name: /Add Customer & Proceed/i }).click();
    await page.waitForURL((url) => url.pathname === "/add-record", { timeout: 20000 });
    await page.getByText(customerName, { exact: false }).first().waitFor({ state: "visible", timeout: 15000 });
    return { customerName, phone };
  });
  if (!customerCreated) return;
  createdDummyData[createdDummyData.length - 1].status = "customer created";

  const loanCreated = await check(page, "Submit dummy loan", async () => {
    await page.getByRole("button", { name: /^Record Loan$/i }).click();
    const loanForm = page.locator("form").filter({ hasText: "Loan Details" });
    await loanForm.getByPlaceholder("₹ Original Amount").fill("200");
    await loanForm.getByPlaceholder("₹ Total Repayable Amount").fill("240");
    await loanForm.locator('input[type="date"]').fill(today());
    await loanForm.getByPlaceholder("Total Instalments").fill("4");
    await loanForm.getByRole("button", { name: /Submit Loan/i }).click();
    await page.getByText("Loan recorded successfully!", { exact: true }).waitFor({ state: "visible", timeout: 20000 });
  });

  const subscriptionCreated = await check(page, "Submit dummy subscription", async () => {
    await page.getByRole("button", { name: /Record Subscription/i }).click();
    const subscriptionForm = page.locator("form").filter({ hasText: "Subscription Details" });
    await subscriptionForm.getByPlaceholder("₹ Amount").fill("25");
    await subscriptionForm.locator('input[type="date"]').fill(today());
    await subscriptionForm.getByPlaceholder("Receipt", { exact: true }).fill(`SMOKE-${Date.now()}`);
    await subscriptionForm.getByRole("button", { name: /Submit Subscription/i }).click();
    await page.getByText("Subscription recorded successfully!", { exact: true }).waitFor({ state: "visible", timeout: 20000 });
  });

  let installmentCreated = false;
  if (loanCreated) {
    installmentCreated = await check(page, "Submit dummy installment", async () => {
      await page.getByRole("button", { name: /^Record Installment$/i }).click();
      const installmentForm = page.locator("form").filter({ hasText: "Record Installment for" });
      await installmentForm.locator('input[type="number"]').first().fill("60");
      await installmentForm.locator('select[name="installment_number"]').selectOption("1");
      await installmentForm.locator('input[type="date"]').fill(today());
      await installmentForm.getByPlaceholder("Installment Receipt No.").fill(`SMOKE-${Date.now()}`);
      await installmentForm.getByRole("button", { name: /Submit Payment/i }).click();
      await page.getByText("Installment #1 recorded!", { exact: true }).waitFor({ state: "visible", timeout: 20000 });
    });
  } else {
    skip("Submit dummy installment", "The loan step failed, so no installment was attempted.");
  }

  if (!loanCreated || !subscriptionCreated || !installmentCreated) {
    createdDummyData[createdDummyData.length - 1].status = "partial; check failed steps in report";
  } else {
    createdDummyData[createdDummyData.length - 1].status = "complete";
  }
}

async function main() {
  validateConfig();
  await mkdir(reportDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => browserIssues.push({ type: "pageerror", message: error.message }));
  page.on("console", (message) => {
    if (message.type() === "error") browserIssues.push({ type: "console.error", message: message.text() });
  });
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(baseURL)) {
      browserIssues.push({ type: "requestfailed", url: request.url(), message: request.failure()?.errorText || "request failed" });
    }
  });

  let adminAccess = false;
  try {
    await check(page, "Login", async () => {
      await login(page);
      adminAccess = await page.locator('a[href="/customers"]').count() > 0;
      return { roleDetected: adminAccess ? "admin" : "scoped customer" };
    });

    for (let round = 1; round <= rounds; round += 1) {
      for (const route of routes) {
        const name = `Route ${route.name} (round ${round})`;
        if (route.admin && !adminAccess) {
          skip(name, "The signed-in account has no admin navigation access.");
          continue;
        }
        await check(page, name, () => expectRoute(page, route));
      }
    }

    await check(page, "Mobile home layout", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await expectRoute(page, routes[0]);
      await page.getByRole("link", { name: /^Home$/i }).first().waitFor({ state: "visible", timeout: 10000 });
      return { viewport: "390x844" };
    });
    await page.setViewportSize({ width: 1440, height: 1000 });

    if (writeMode) {
      if (!adminAccess) {
        results.push({ name: "Write mode access", status: "failed", error: "Write mode needs an admin test account." });
      } else {
        await submitDummyRecords(page);
      }
    } else {
      skip("Dummy record writes", "Run with --write and SMOKE_TEST_ALLOW_WRITES=YES to enable writes.");
    }

    if (browserIssues.length > 0) {
      results.push({ name: "Browser runtime issues", status: "failed", issues: browserIssues });
      console.error(`FAIL Browser runtime issues: ${browserIssues.length} issue(s) captured`);
    } else {
      results.push({ name: "Browser runtime issues", status: "passed", issues: [] });
      console.log("PASS Browser runtime issues");
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const failed = results.filter((result) => result.status === "failed").length;
  const report = {
    runId,
    startedAt: startedAt.toISOString(),
    baseURL,
    mode: writeMode ? "write" : "read-only",
    rounds,
    summary: {
      passed: results.filter((result) => result.status === "passed").length,
      failed,
      skipped: results.filter((result) => result.status === "skipped").length,
    },
    results,
    browserIssues,
    createdDummyData,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`\nReport: ${path.relative(projectDir, reportPath)}`);
  console.log(`Summary: ${report.summary.passed} passed, ${failed} failed, ${report.summary.skipped} skipped`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(async (error) => {
  await mkdir(reportDir, { recursive: true });
  const report = {
    runId,
    startedAt: startedAt.toISOString(),
    baseURL,
    mode: writeMode ? "write" : "read-only",
    fatalError: errorText(error),
    results,
    browserIssues,
    createdDummyData,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.error(`UI smoke test could not start: ${errorText(error)}`);
  console.error(`Report: ${path.relative(projectDir, reportPath)}`);
  process.exitCode = 1;
});
