import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const env = process.env;
const url = new URL(env.DATABASE_URL);
assert.equal(url.host, "127.0.0.1:55432");
assert.equal(url.pathname, "/truehrs_local");
const root = new URL(
  existsSync(new URL("../server/package.json", import.meta.url))
    ? "../server/package.json"
    : "../Truehrs-backend/server/package.json",
  import.meta.url,
);
const { PrismaClient } = createRequire(root)("@prisma/client");
const db = new PrismaClient();
const suffix = randomUUID().slice(0, 8),
  password = randomUUID();
const origin = "http://localhost:5173";
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
page.setDefaultTimeout(6500);
const errors = [],
  created = [],
  observed = new Map();
const period = "2099-11";
const month = { year: 2099, month: 11 };
const where = { year_month: month };
let runId;
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => {
  const path = new URL(r.url()).pathname;
  if (!path.startsWith("/api/")) return;
  if (!r.ok()) errors.push(path + " " + r.status());
  if (/^\/api\/hr\/(master-list|salary-structures|payroll)/.test(path))
    observed.set(
      r.request().method() +
        " " +
        path
          .replace(/salary-structures\/[^/]+/, "salary-structures/:userId")
          .replace(/runs\/[^/]+/, "runs/:id"),
      r.status(),
    );
});
const btn = (name) => page.getByRole("button", { name, exact: true });
const field = (name) => page.locator("dialog [name=" + name + "]");
const nav = async (label) => {
  await page.locator("nav").getByText(label, { exact: true }).click();
  await page.locator(".pay h1").waitFor();
};
async function login(email, pwd) {
  await page.goto(origin + "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(pwd);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/auth/login")),
    btn("Sign in").click(),
  ]);
  assert.equal(res.status(), 200);
  await page.locator("tbody tr").first().waitFor();
  return (await res.json()).accessToken;
}
async function api(
  token,
  path,
  body,
  status = 200,
  method = body ? "POST" : "GET",
) {
  const r = await fetch("http://127.0.0.1:4000/api/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  assert.equal(r.status, status, path);
  if (status !== 204) return r.json();
}
async function download(file) {
  const [d] = await Promise.all([
    page.waitForEvent("download"),
    btn("Export CSV").click(),
  ]);
  assert.equal(d.suggestedFilename(), file);
  const text = await readFile(await d.path(), "utf8");
  await d.delete();
  return text.trim().split("\n");
}
async function newRun(mode, rerun = false) {
  await btn("Run payroll").click();
  await page.locator("dialog input[type=month]").fill(period);
  await field("attendanceMode").selectOption(mode);
  if (rerun) await page.locator("dialog input[type=checkbox]").check();
  const [r] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/payroll/run")),
    btn(rerun ? "Replace draft" : "Create draft").click(),
  ]);
  assert.equal(r.status(), rerun ? 200 : 201);
  const result = await r.json();
  if (!rerun) runId = result.payrollRun.id;
  assert.equal(result.payrollRun.id, runId);
  await page.locator(".payTotals").waitFor();
  return result;
}
try {
  assert.equal(
    await db.payrollRun.findUnique({ where }),
    null,
    "Test month is occupied",
  );
  const admin = await login(env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
  for (const [name, role, employmentType] of [
    ["Payroll Test", "MEMBER", "EMPLOYEE"],
    ["Manager Test", "MANAGER", "CONTRACT_WORKER"],
  ]) {
    const employeeCode = role + suffix;
    const { user } = await api(
      admin,
      "users",
      {
        name: name + " " + suffix,
        email: employeeCode + "@example.test",
        employeeCode,
        password,
        role,
        employmentType,
      },
      201,
    );
    created.push(user);
  }
  const [employee, manager] = created;
  await page.reload();
  await nav("Salary structures");
  await btn("Set salary").click();
  await page.locator("dialog select").selectOption(employee.id);
  for (const [k, v] of Object.entries({
    basic: 20000,
    hra: 4000,
    allowances: 500,
    deductions: 300,
  }))
    await field(k).fill(String(v));
  await btn("Save salary").click();
  await page.locator(".pay tbody").getByText(employee.name).waitFor();
  assert.equal(
    (await db.salaryStructure.findUnique({ where: { userId: employee.id } }))
      .basic,
    20000,
  );
  await nav("Master list");
  await btn("Next page").click();
  await page.locator(".bottom").filter({ hasText: /2 \/ / }).waitFor();
  await page.locator(".pay input[type=search]").fill(suffix);
  await btn("Filters").click();
  await field("employmentType").selectOption("EMPLOYEE");
  await field("active").selectOption("true");
  await btn("Apply filters").click();
  await page.locator(".pay tbody").getByText(employee.name).click();
  await page.locator("dialog").getByText("24,200.00").waitFor();
  await btn("Close").click();
  const csv = await download("hr-master-list.csv");
  assert.equal(csv.length, 2);
  assert(csv[1].includes(employee.employeeCode) && csv[1].endsWith("24200.00"));
  console.log("Salary, master list, filters, pagination and CSV passed");
  await nav("Payroll");
  const draft = await newRun("PRORATED");
  assert.equal(draft.attendanceModeUsed, "PRORATED");
  await btn("All payroll runs").click();
  assert.equal(
    draft.payrollRun.payslips.find((s) => s.userId === employee.id).netPay,
    0,
  );
  await newRun("AUTO", true).then((result) =>
    assert.equal(result.attendanceModeUsed, "FULL"),
  );
  await btn("All payroll runs").click();
  const { payrollRun: run } = await newRun("FULL", true);
  assert.equal(
    run.employeeCount,
    await db.user.count({
      where: { active: true, employmentType: "EMPLOYEE" },
    }),
  );
  assert(!run.payslips.some((s) => s.userId === manager.id));
  assert.equal(
    run.payslips.find((s) => s.userId === employee.id).netPay,
    24200,
  );
  await page.locator(".pay tbody").getByText(employee.name).click();
  await page.locator("dialog").getByText("24,200.00").waitFor();
  await btn("Close").click();
  const payroll = await download("payroll-" + period + ".csv");
  assert.equal(payroll.length, run.employeeCount + 1);
  assert(
    payroll.some(
      (line) =>
        line.startsWith(employee.employeeCode + ",") &&
        line.endsWith("24200.00"),
    ),
  );
  await api(
    admin,
    "hr/payroll/runs/" + runId + "/status",
    { status: "PAID" },
    409,
    "PATCH",
  );
  for (const [action, confirm, status] of [
    ["Approve payroll", "Confirm approval", "APPROVED"],
    ["Mark as paid", "Confirm paid", "PAID"],
  ]) {
    await btn(action).click();
    await btn(confirm).click();
    await page
      .locator(".heading .badge")
      .getByText(status, { exact: false })
      .or(
        page
          .locator(".heading .badge")
          .filter({ hasText: new RegExp(status, "i") }),
      )
      .first()
      .waitFor();
    assert.equal((await db.payrollRun.findUnique({ where })).status, status);
    await api(admin, "hr/payroll/run", month, 409);
  }
  await btn("All payroll runs").click();
  await btn("Run payroll").click();
  await page.locator("dialog input[type=month]").fill(period);
  assert(await btn("Create draft").isDisabled());
  await btn("Close").click();
  console.log(
    "Run, rerun, contractor exclusion, payslips, CSV, approval, payment and locked months passed",
  );
  await btn("Settings").click();
  await btn("Sign out").click();
  const mgr = await login(manager.email, password);
  assert.equal(await btn("Salary structures").count(), 0);
  await nav("Master list");
  await page.locator(".pay tbody tr").first().waitFor();
  await download("hr-master-list.csv");
  await nav("Payroll");
  assert.equal(await btn("Run payroll").count(), 0);
  await btn("November 2099").click();
  await page.locator(".payTotals").waitFor();
  await download("payroll-" + period + ".csv");
  await api(mgr, "hr/salary-structures", undefined, 403);
  await api(
    mgr,
    "hr/salary-structures/" + employee.id,
    { basic: 1 },
    403,
    "PUT",
  );
  await api(mgr, "hr/payroll/run", month, 403);
  await api(
    mgr,
    "hr/payroll/runs/" + runId + "/status",
    { status: "PAID" },
    403,
    "PATCH",
  );
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  assert.equal(await page.locator(".pay th:visible").count(), 6);
  assert.equal(observed.size, 9);
  assert.deepEqual(errors, []);
  console.table(Object.fromEntries(observed));
  console.log("Manager restrictions, exports and mobile width passed");
} catch (e) {
  console.error(errors, await page.locator("[role=alert]").allTextContents());
  throw e;
} finally {
  await browser.close();
  if (runId) await db.payrollRun.deleteMany({ where: { id: runId, ...month } });
  for (const u of created)
    await db.user.deleteMany({
      where: { id: u.id, employeeCode: u.employeeCode },
    });
  await db.$disconnect();
}
