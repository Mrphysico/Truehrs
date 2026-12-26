// Run after npm run build. Only the newly allocated local schema is used.
require("dotenv/config");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");

test("approvals API with migrated PostgreSQL and real bearer authentication", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "Use a local test database");
  const schema = "test_approvals_" + randomBytes(12).toString("hex");
  url.searchParams.set("schema", schema);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_ACCESS_SECRET = randomBytes(32).toString("hex");
  process.env.JWT_REFRESH_SECRET = randomBytes(32).toString("hex");
  process.env.NODE_ENV = "test";
  const { prisma: db } = require("../dist/config/prisma");
  const { createApp } = require("../dist/app");
  const { signAccessToken } = require("../dist/utils/jwt");
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    try {
      await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
    } finally {
      await db.$disconnect();
    }
  });
  execFileSync(
    process.execPath,
    [require.resolve("../node_modules/prisma/build/index.js"), "migrate", "deploy"],
    { stdio: "inherit" },
  );
  const tokens = {};
  for (const role of ["ADMIN", "MANAGER", "MEMBER", "CONTRACTOR"]) {
    const u = await db.user.create({
      data: { id: role, role, name: role, email: role + "@example.test", employeeCode: role },
    });
    tokens[role] = signAccessToken(u);
  }
  const now = new Date();
  const session = await db.session.create({
    data: { title: "Morning", startsAt: now, lateAfter: now, endsAt: now },
  });
  const contractor = await db.contractor.create({
    data: { name: "Co", code: "C", approvedManpower: 3, validUntil: now },
  });
  const worker = { userId: "MEMBER", contractorId: contractor.id };
  const leave = await db.leaveRequest.create({ data: { ...worker, fromDate: now, toDate: now } });
  await db.shiftRoster.create({
    data: { ...worker, shiftDate: now, shiftName: "A", startsAt: "08:00", endsAt: "16:00" },
  });
  await db.contractorBill.create({
    data: { contractorId: contractor.id, year: 2026, month: 12, status: "SUBMITTED" },
  });
  async function call(role, path, method = "GET", data, expected = 200) {
    const r = await fetch("http://127.0.0.1:" + server.address().port + "/api/approvals/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(role ? { Authorization: "Bearer " + tokens[role] } : {}),
      },
      body: JSON.stringify(data),
    });
    const json = await r.json();
    assert.equal(r.status, expected, path + " " + JSON.stringify(json));
    return json;
  }
  await call(null, "inbox", "GET", undefined, 401);
  for (const path of ["inbox", "flags", "audit"]) await call("MEMBER", path, "GET", undefined, 403);
  const request = { sessionId: session.id, requestedStatus: "PRESENT", reason: "Missed clock in" };
  await call("MEMBER", "corrections", "POST", { ...request, userId: "ADMIN" }, 403);
  const { correction } = await call("MANAGER", "corrections", "POST", { ...request, userId: "MEMBER" }, 201);
  assert.equal((await call("CONTRACTOR", "corrections")).pagination.total, 0);
  assert.equal((await call("MEMBER", "corrections?status=PENDING")).data.length, 1);
  const inbox = await call("ADMIN", "inbox");
  assert.deepEqual(
    [
      inbox.pendingCorrections.length,
      inbox.pendingLeaves.length,
      inbox.submittedBills.length,
      inbox.openFlagCount,
    ],
    [1, 1, 1, 0],
  );
  assert.ok(!("passwordHash" in inbox.pendingCorrections[0].user));
  const review = "corrections/" + correction.id + "/review";
  await call("MANAGER", review, "PATCH", { status: "APPROVED" }, 403);
  assert.equal(await db.attendance.count(), 0);
  await call("ADMIN", review, "PATCH", { status: "APPROVED" });
  await call("ADMIN", review, "PATCH", { status: "REJECTED" }, 409);
  const second = await call("MEMBER", "corrections", "POST", { ...request, requestedStatus: "LATE" }, 201);
  await call("ADMIN", "corrections/" + second.correction.id + "/review", "PATCH", { status: "APPROVED" });
  const record = await db.attendance.findFirstOrThrow();
  assert.equal(record.status, "LATE");
  const log = await call(
    "MANAGER",
    "audit?entityType=Attendance&actorId=ADMIN&action=CORRECTED&entityId=" + record.id + "&limit=1",
  );
  assert.equal(log.pagination.totalPages, 2);
  assert.equal(log.data[0].before.status, "PRESENT");
  assert.equal(log.data[0].after.status, "LATE");
  const { flag } = await call(
    "ADMIN",
    "flags",
    "POST",
    { category: "OTHER", description: "Manual check", title: "Verify", severity: "HIGH" },
    201,
  );
  await call("MANAGER", "flags/" + flag.id, "PATCH", {
    ownerId: "ADMIN",
    dueAt: now.toISOString(),
    severity: "LOW",
  });
  assert.equal(
    (await call("ADMIN", "flags?category=OTHER&severity=LOW&status=OPEN")).data[0].owner.name,
    "ADMIN",
  );
  await call("MANAGER", "flags/" + flag.id, "PATCH", { status: "IN_PROGRESS" });
  assert.equal((await call("ADMIN", "flags?status=IN_PROGRESS")).data[0].id, flag.id);
  await call("MANAGER", "flags/" + flag.id, "PATCH", { status: "RESOLVED" }, 400);
  await call("MANAGER", "flags/" + flag.id, "PATCH", { status: "RESOLVED", resolutionNote: "Verified" });
  const resolved = await db.exceptionFlag.findUniqueOrThrow({ where: { id: flag.id } });
  assert.equal(resolved.resolvedById, "MANAGER");
  assert.ok(resolved.resolvedAt);
  await db.leaveRequest.update({ where: { id: leave.id }, data: { status: "APPROVED" } });
  for (const n of [3, 0]) assert.equal((await call("ADMIN", "flags/scan", "POST", {})).created, n);
  assert.equal((await call("MANAGER", "inbox")).openFlagCount, 3);
});
