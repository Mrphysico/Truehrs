import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
const env = process.env;
assert.equal(new URL(env.DATABASE_URL).host, "127.0.0.1:55432");
const origin = "http://localhost:5173";
const browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(8000);
const suffix = randomUUID().slice(0, 8);
const kinds = [
  ["Companies", "company"],
  ["Plants", "plant", "companyId"],
  ["Sections", "section", "plantId"],
  ["Departments", "department", "sectionId"],
  ["Designations", "designation"],
  ["Contractors", "contractor", "search"],
];
const pathOf = (r) => new URL(r.url()).pathname.slice(4);
const observed = new Map();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("response", (r) => {
  const path = pathOf(r);
  if (!r.url().startsWith(origin + "/api/")) return;
  if (!r.ok()) errors.push(path + " " + r.status());
  if (
    path.startsWith("/hr/") ||
    /\/users\/[^/]+\/(exit|transfer|history)$/.test(path)
  ) {
    const normalized = path
      .replace(/^\/users\/[^/]+\//, "/users/:id/")
      .replace(/^(\/hr\/[^/]+)\/[^/]+$/, "$1/:id");
    observed.set(r.request().method() + " /api" + normalized, r.status());
  }
});
const btn = (name) => p.getByRole("button", { name, exact: true });
const nav = (name) =>
  p.locator("nav").getByRole("button", { name, exact: true }).click();
const field = (k) => p.locator("dialog [name=" + k + "]");
async function trigger(action, method, path, status = 200, query = "") {
  const [r] = await Promise.all([
    p.waitForResponse(
      (r) =>
        pathOf(r) === path &&
        r.url().includes(query) &&
        r.request().method() === method,
    ),
    action(),
  ]);
  assert.equal(r.status(), status, method + " " + path);
  return status === 204 ? null : r.json();
}
let token;
async function read(path, method = "GET") {
  const r = await fetch("http://127.0.0.1:4000/api" + path, {
    method,
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(r.status, method === "DELETE" ? 204 : 200, path);
  if (method !== "DELETE") return r.json();
}
const records = [];
const worker = "Local QA " + suffix;
let uid;
try {
  await p.goto(origin);
  await p.getByLabel("Email").fill(env.SEED_ADMIN_EMAIL);
  await p.getByLabel("Password").fill(env.SEED_ADMIN_PASSWORD);
  const auth = await trigger(
    () => btn("Sign in").click(),
    "POST",
    "/auth/login",
  );
  token = auth.accessToken;
  await p.locator("tbody tr").first().waitFor();
  const before = await read("/hr/overview");
  await nav("Overview");
  await p.locator(".summary").waitFor();
  assert(
    (await p.locator(".summary").textContent()).includes(
      "Consented" + before.workforce.consentedPeople,
    ),
  );
  assert(
    (await p.locator(".summary").innerText()).includes(
      String(before.workforce.totalPeople),
    ),
  );
  for (const [title, key, filter] of kinds) {
    const kind = title.toLowerCase(),
      path = "/hr/" + kind,
      name = "Test " + key + " " + suffix;
    await trigger(() => nav(title), "GET", path);
    const parent = records.at(-1);
    if (filter && filter !== "search") {
      const reply = await trigger(
        () => p.locator(".toolbar select").selectOption(parent.id),
        "GET",
        path,
      );
      assert(reply.data.every((x) => x[filter] === parent.id));
    }
    await btn("Add " + key).click();
    await field("name").fill(name);
    await field("code").fill(key + suffix);
    if (key === "contractor") {
      await field("approvedManpower").fill("17");
      await field("validFrom").fill("2026-01-01");
      await field("validUntil").fill("2027-01-01");
    }
    if (key === "plant") await field("location").fill("Pune");
    if (key === "designation") await field("level").fill("L2");
    const created = (
      await trigger(() => btn("Save " + key).click(), "POST", path, 201)
    )[key];
    records.push({ id: created.id, name: name + " saved", path, title, key });
    assert.equal(created.name, name);
    if (filter && filter !== "search") assert.equal(created[filter], parent.id);
    if (key === "contractor") {
      assert.equal(created.approvedManpower, 17);
      const match = await trigger(
        () => p.getByPlaceholder("Search contractors").fill(suffix),
        "GET",
        path,
        200,
        "search=" + suffix,
      );
      assert.deepEqual(
        match.data.map((x) => x.id),
        [created.id],
      );
    }
    await btn("Edit " + name).click();
    await field("name").fill(name + " saved");
    const updated = await trigger(
      () => btn("Save " + key).click(),
      "PATCH",
      path + "/" + created.id,
    );
    assert.equal(updated[key].name, name + " saved");
    assert.equal(
      (await read(path + "?limit=100")).data.find((x) => x.id === created.id)
        .name,
      name + " saved",
    );
    console.log(title, "create, filter, update and read passed");
  }
  await nav("Org chart");
  await p
    .locator(".tree")
    .getByText(records[0].name, { exact: false })
    .first()
    .waitFor();
  const org = (await read("/hr/org-tree")).data.find(
    (c) => c.id === records[0].id,
  );
  assert.equal(org.plants[0].sections[0].departments[0].id, records[3].id);
  await nav("Employees");
  await btn("Add employee").click();
  await field("name").fill(worker);
  await field("employeeCode").fill("QA-" + suffix);
  await field("email").fill(suffix + "@example.test");
  await field("employmentType").selectOption("CONTRACT_WORKER");
  await field("contractorId").selectOption(records[5].id);
  const joined = await trigger(
    () => btn("Save employee").click(),
    "POST",
    "/users",
    201,
  );
  uid = joined.user.id;
  assert.equal(joined.user.contractorId, records[5].id);
  const path = "/users/" + uid;
  const profile = () =>
    p.locator("tbody").getByText(worker, { exact: true }).click();
  await profile();
  await btn("Transfer or promote").click();
  for (const [i, key] of [
    "companyId",
    "plantId",
    "sectionId",
    "departmentId",
  ].entries())
    await field(key).selectOption(records[i].id);
  await field("reason").fill("Site transfer");
  await trigger(() => btn("Save change").click(), "POST", path + "/transfer");
  assert.equal((await read(path)).user.departmentId, records[3].id);
  await profile();
  await btn("Transfer or promote").click();
  await field("eventType").selectOption("PROMOTED");
  await field("designationId").selectOption(records[4].id);
  await trigger(() => btn("Save change").click(), "POST", path + "/transfer");
  assert.equal((await read(path)).user.designationId, records[4].id);
  await profile();
  await btn("Exit employee").click();
  await field("reason").fill("Assignment completed");
  await trigger(() => btn("Confirm exit").click(), "POST", path + "/exit");
  const exited = (await read(path)).user;
  assert(!exited.active && exited.exitedAt);
  await profile();
  await btn("Reactivate").click();
  await trigger(() => btn("Confirm reactivation").click(), "PATCH", path);
  await profile();
  const events = await trigger(
    () => btn("History").click(),
    "GET",
    path + "/history",
  );
  assert.deepEqual(events.data.map((e) => e.eventType).reverse(), [
    "JOINED",
    "TRANSFERRED",
    "PROMOTED",
    "EXITED",
    "REACTIVATED",
  ]);
  await p.locator(".event").last().waitFor();
  assert.deepEqual(await p.locator(".event b").allTextContents(), [
    "Joined",
    "Transferred",
    "Promoted",
    "Exited",
    "Reactivated",
  ]);
  await btn("Close").click();
  console.log("Lifecycle and chronological history passed");
  await read(path, "DELETE");
  uid = null;
  for (const r of [...records].reverse()) {
    await trigger(() => nav(r.title), "GET", r.path);
    await btn("Delete " + r.name).click();
    await trigger(
      () => btn("Confirm delete").click(),
      "DELETE",
      r.path + "/" + r.id,
      204,
    );
    assert(
      !(await read(r.path + "?limit=100")).data.some((v) => v.id === r.id),
    );
    records.pop();
  }
  assert.deepEqual(await read("/hr/overview"), before);
  assert.deepEqual(errors, []);
  assert.equal(observed.size, 29);
  console.table(Object.fromEntries(observed));
  await writeFile(
    "local-results.md",
    [
      "# Truehrs local integration check",
      "",
      new Date().toISOString(),
      "",
      "29 operations passed through React, Vite, Express and PostgreSQL. All temporary records were removed.",
      "",
      "| Request | HTTP status |",
      "| --- | --- |",
      ...[...observed].sort().map(([k, v]) => "| " + k + " | " + v + " |"),
    ].join("\n"),
  );
  await btn("Settings").click();
  await btn("Sign out").click();
  await btn("Sign in").waitFor();
} catch (e) {
  console.error(errors, await p.locator("[role=alert]").allTextContents());
  if (uid) await read("/users/" + uid, "DELETE");
  for (const r of records.reverse()) await read(r.path + "/" + r.id, "DELETE");
  throw e;
} finally {
  await browser.close();
}
