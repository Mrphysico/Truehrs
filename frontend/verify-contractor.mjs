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
let contractor, shiftSession;
const now = new Date();
const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kolkata",
}).format(now);
const month = day.slice(0, 7);
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => {
  const path = new URL(r.url()).pathname;
  if (!path.startsWith("/api/")) return;
  if (!r.ok()) errors.push(path + " " + r.status());
  if (path.startsWith("/api/contractor/")) {
    const route = path.replace(
      /\/(workers|rosters|leaves|wages|bills)\/(?!generate)[^/]+/,
      "/$1/:id",
    );
    observed.set(r.request().method() + " " + route, r.status());
  }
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
  await page.locator("nav").waitFor();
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

const row = page
  .locator(".contractor tbody tr")
  .filter({ hasText: "Workshop QA" });
async function signout() {
  await btn("Account").click();
  await btn("Sign out").click();
  await btn("Sign in").waitFor();
}
async function hr(email, pwd) {
  const token = await login(email, pwd);
  await btn("Contractor portal").click();
  await page
    .getByLabel("Contractor", { exact: true })
    .selectOption(contractor.id);
  await page
    .locator(".heading p")
    .filter({ hasText: contractor.name })
    .waitFor();
  return token;
}
async function submitBill() {
  await btn("Submit bill").click();
  await btn("Confirm submission").click();
  await page
    .locator(".heading .badge")
    .filter({ hasText: "Submitted" })
    .waitFor();
}
async function viewBill() {
  await nav("Bills");
  await page.locator(".monthLink").first().click();
  await page.locator(".payTotals").waitFor();
}
async function generate(replace = false) {
  await btn("Generate bill").click();
  await field("serviceCharge").fill("55");
  await field("deductions").fill("5");
  if (replace) await page.locator("dialog input[type=checkbox]").check();
  await btn(replace ? "Replace bill" : "Create draft").click();
  await page.locator(".payTotals").getByText("850.00").waitFor();
}
async function review(status) {
  await btn("Review bill").click();
  await field("status").selectOption(status);
  await field("reviewNote").fill("Checked local test bill");
  await btn("Save decision").click();
  await page
    .locator(".heading .badge")
    .filter({ hasText: new RegExp(status, "i") })
    .waitFor();
}
try {
  const auth = await api(null, "auth/login", {
    email: env.SEED_ADMIN_EMAIL,
    password: env.SEED_ADMIN_PASSWORD,
  });

  const admin = auth.accessToken;
  contractor = (
    await api(
      admin,
      "hr/contractors",
      { name: "Portal QA " + suffix, code: "QA" + suffix, approvedManpower: 2 },
      201,
    )
  ).contractor;
  for (const role of ["CONTRACTOR", "MANAGER"]) {
    const employeeCode = role + suffix;
    const { user } = await api(
      admin,
      "users",
      {
        role,
        email: employeeCode + "@example.test",
        name: role + " test",
        employeeCode,
        password,
        contractorId: role === "CONTRACTOR" ? contractor.id : null,
      },
      201,
    );
    created.push(user);
  }
  const [owner, manager] = created;
  const token = await login(owner.email, password);
  await page.getByText("Contractor overview").waitFor();
  assert.equal(await btn("Back to HR").count(), 0);
  const scoped = await api(token, "contractor/overview?contractorId=unrelated");
  assert.equal(scoped.contractor.id, contractor.id);
  await nav("Workers");
  await btn("Add worker").click();
  const workerCode = "WORK" + suffix;
  for (const [k, v] of Object.entries({
    name: "Workshop QA",
    email: suffix + "@example.test",
    employeeCode: workerCode,
    dailyRate: "700",
  }))
    await field(k).fill(v);
  await btn("Save worker").click();
  await row.waitFor();
  const worker = await db.user.findUniqueOrThrow({
    where: { employeeCode: workerCode },
  });
  assert.equal(worker.contractorId, contractor.id);
  assert.equal(worker.employmentType, "CONTRACT_WORKER");
  await nav("Wage rates");
  await btn("Set wage").click();
  await field("dailyRate").fill("800");
  await field("overtimeHourlyRate").fill("100");
  await btn("Save wage").click();
  await row.getByText("800.00").waitFor();
  await nav("Shift rosters");
  await btn("Assign shift").click();
  await field("userId").selectOption(worker.id);
  await field("shiftName").fill("Morning");
  await field("startsAt").fill("08:00");
  await field("endsAt").fill("16:00");
  await btn("Save shift").click();
  await row.getByText("Morning").waitFor();
  await btn("Edit").click();
  await field("shiftName").fill("General");
  await btn("Save shift").click();
  await row.getByText("General").waitFor();
  assert.equal(await db.shiftRoster.count({ where: { userId: worker.id } }), 1);
  await btn("Remove shift for Workshop QA").click();
  await btn("Confirm removal").click();
  await page.getByText("No shifts in this selection.").waitFor();
  await nav("Leave requests");
  await btn("Request leave").click();
  await field("userId").selectOption(worker.id);
  for (const k of ["fromDate", "toDate"]) await field(k).fill(day);
  await field("reason").fill("Test request");
  await btn("Submit request").click();
  await row.getByText("Pending").waitFor();
  assert.equal(await btn("Review").count(), 0);
  const leave = await db.leaveRequest.findFirstOrThrow({
    where: { userId: worker.id },
  });
  await api(
    token,
    "contractor/leaves/" + leave.id + "/review",
    { status: "APPROVED" },
    403,
    "PATCH",
  );
  shiftSession = await db.session.create({
    data: {
      title: "QA " + suffix,
      startsAt: now,
      lateAfter: now,
      endsAt: new Date(+now + 3600000),
    },
  });
  await db.attendance.create({
    data: {
      userId: worker.id,
      sessionId: shiftSession.id,
      status: "PRESENT",
      markedAt: now,
      method: "MANUAL",
    },
  });
  await nav("Overview");
  await btn("Refresh contractor data").click();
  await page
    .locator(".metric")
    .filter({ hasText: "Present today" })
    .getByText("1", { exact: true })
    .waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  await page.setViewportSize({ width: 1440, height: 950 });
  await nav("Bills");
  await generate();
  const lines = await download(
    "contractor-bill-" + contractor.code + "-" + month + ".csv",
  );
  assert.equal(lines.length, 2);
  assert(lines[1].endsWith(",1,800.00,800.00"));
  await submitBill();
  const bill = await db.contractorBill.findFirstOrThrow({
    where: { contractorId: contractor.id },
  });
  await api(
    token,
    "contractor/bills/" + bill.id + "/review",
    { status: "APPROVED" },
    403,
    "PATCH",
  );
  await signout();
  await hr(manager.email, password);
  await nav("Leave requests");
  await btn("Review").click();
  await field("status").selectOption("APPROVED");
  await btn("Save decision").click();
  await row.getByText("Approved").waitFor();
  await viewBill();
  await review("REJECTED");
  await signout();
  await login(owner.email, password);
  await nav("Bills");
  await generate(true);
  await submitBill();
  await signout();
  await hr(env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
  await nav("Workers");
  await row.getByText("Edit").click();
  for (const k of ["plantId", "sectionId", "departmentId", "designationId"]) {
    await field(k).locator("option").nth(1).waitFor({ state: "attached" });
    await field(k).selectOption({ index: 1 });
  }
  await btn("Save worker").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  const assigned = await db.user.findUniqueOrThrow({
    where: { id: worker.id },
  });
  assert(
    assigned.departmentId &&
      assigned.sectionId &&
      assigned.plantId &&
      assigned.designationId,
  );
  await viewBill();
  await review("APPROVED");
  await btn("Mark as paid").click();
  await btn("Confirm paid").click();
  await page.locator(".heading .badge").filter({ hasText: "Paid" }).waitFor();
  assert.equal(
    (await db.contractorBill.findUnique({ where: { id: bill.id } })).status,
    "PAID",
  );
  await api(
    token,
    "contractor/bills/generate",
    { year: +day.slice(0, 4), month: +day.slice(5, 7) },
    409,
  );
  assert.deepEqual(errors, []);
  console.table(Object.fromEntries(observed));
  assert.equal(observed.size, 17);
  await signout();
  await api(admin, "auth/logout", { refreshToken: auth.refreshToken }, 204);
} catch (e) {
  console.error(
    errors,
    await page.locator("[role=alert]").allTextContents(),
    (
      await page
        .locator("article")
        .innerText()
        .catch(() => "")
    ).slice(0, 320),
  );
  throw e;
} finally {
  await browser.close();
  if (shiftSession) await db.session.delete({ where: { id: shiftSession.id } });
  if (contractor)
    await db.user.deleteMany({
      where: { contractorId: contractor.id, employeeCode: "WORK" + suffix },
    });
  for (const u of created)
    await db.user.deleteMany({
      where: { id: u.id, employeeCode: u.employeeCode },
    });
  if (contractor)
    await db.contractor.deleteMany({
      where: { id: contractor.id, code: "QA" + suffix },
    });
  await db.$disconnect();
}
