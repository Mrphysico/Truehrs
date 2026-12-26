import { test, expect } from "@playwright/test";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function start(p, role) {
  const requests = [];
  await p.addInitScript(
    (role) =>
      sessionStorage.setItem(
        "truehrs.session",
        JSON.stringify({
          user: { role, id: "me", name: "Alex" },
          accessToken: "jwt",
        }),
      ),
    role,
  );
  await p.route("**/api/**", (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.slice(5);
    const reply = (json) => route.fulfill({ json });
    if (path === "contractor/overview")
      return reply({
        contractor: { name: "Co" },
        manpower: { activeWorkers: 1 },
        bills: {},
        pendingLeaves: 0,
      });
    if (path === "sessions")
      return reply({ data: [{ id: "s", title: "Morning shift" }] });
    if (!path.startsWith("approvals/")) return reply({ data: [] });
    expect(req.headers().authorization).toBe("Bearer jwt");
    requests.push({
      path,
      query: Object.fromEntries(url.searchParams),
      method: req.method(),
      body: req.postDataJSON(),
    });
    if (req.method() !== "GET") return reply({ created: 2 });
    const row = {
      id: "r",
      requestedById: "other",
      userId: "me",
      requestedStatus: "LATE",
      status: "PENDING",
      reason: "Clock failed",
    };
    if (path.endsWith("inbox"))
      return reply({
        pendingCorrections: [
          row,
          { ...row, id: "self", userId: "other", requestedById: "me" },
        ],
        pendingLeaves: [],
        submittedBills: [],
        openFlagCount: 3,
      });
    const rows = {
      corrections: [row],
      flags: [
        {
          id: "f",
          title: "Missing shift",
          status: "OPEN",
          severity: "HIGH",
          category: "OTHER",
        },
      ],
      audit: [{ id: "a", action: "Reviewed", entityId: "r" }],
    };
    return reply({
      data: rows[path.split("/")[1]],
      pagination: { totalPages: 2 },
    });
  });
  await p.goto("/");
  if (role === "CONTRACTOR") await button(p, "Corrections").click();
  else if (role !== "MEMBER") await button(p, "Approvals").click();
  return requests;
}
test("Manager inbox, review, pagination and audit", async ({ page: p }) => {
  const req = await start(p, "MANAGER");
  await expect(p.getByText("Awaiting another reviewer")).toBeVisible();
  await button(p, "Review").click();
  await p.getByLabel("Decision").selectOption("APPROVED");
  await button(p, "Confirm decision").click();
  await expect(p.getByText("Review saved.")).toBeVisible();
  expect(req).toContainEqual(
    expect.objectContaining({
      path: "approvals/corrections/r/review",
      method: "PATCH",
      body: { status: "APPROVED" },
    }),
  );
  await button(p, "Corrections").click();
  await p.getByLabel("Status", { exact: true }).selectOption("PENDING");
  await button(p, "Next").click();
  await expect(p.getByText("Page 2 of 2")).toBeVisible();
  expect(req.at(-1).query).toMatchObject({ status: "PENDING", page: "2" });
  await button(p, "Audit trail").click();
  await p.getByLabel("Actor ID").fill("me");
  await button(p, "Apply filters").click();
  await expect.poll(() => req.at(-1).query.actorId).toBe("me");
  await p.getByText("Event details").click();
  await expect(p.locator("pre")).toContainText("Reviewed");
});
test("Admin flags", async ({ page: p }) => {
  const req = await start(p, "ADMIN");
  await p.getByText("Open flags").click();
  await expect(p.getByText("Missing shift")).toBeVisible();
  expect(req.at(-1).query.status).toBe("OPEN");
  await button(p, "Update").click();
  await p.locator("dialog select[name=status]").selectOption("RESOLVED");
  await p.getByLabel("Resolution note").fill("Checked roster");
  await button(p, "Save changes").click();
  await expect(p.getByText("Flag updated.")).toBeVisible();
  expect(req.find((r) => r.method === "PATCH").body).toMatchObject({
    resolutionNote: "Checked roster",
    status: "RESOLVED",
  });
  await button(p, "New flag").click();
  await p.getByLabel("Title", { exact: true }).fill("Roster issue");
  await p.getByLabel("Description").fill("Shift missing");
  await button(p, "Create flag").click();
  await expect(p.getByText("Flag created.")).toBeVisible();
  expect(req.find((r) => r.method === "POST").body.title).toBe("Roster issue");
  await button(p, "Auto-scan").click();
  await button(p, "Run scan").click();
  await expect(p.getByText("2 new flags created.")).toBeVisible();
  expect(
    req.some((r) => r.path === "approvals/flags/scan" && r.method === "POST"),
  ).toBeTruthy();
});
for (const role of ["MEMBER", "CONTRACTOR"])
  test(role + " corrections only", async ({ page: p }) => {
    const req = await start(p, role);
    await expect(p.getByText("Clock failed")).toBeVisible();
    await expect(button(p, "Review")).toHaveCount(0);
    await p.setViewportSize({ width: 390, height: 844 });
    await button(p, "New correction").click();
    await p.getByLabel("Attendance session").selectOption("s");
    await p.getByLabel("Requested status").selectOption("PRESENT");
    await p.getByLabel("Reason").fill("Clock in missing");
    await button(p, "Submit request").click();
    await expect(p.getByText("Correction submitted.")).toBeVisible();
    expect(req.every((r) => r.path === "approvals/corrections")).toBeTruthy();
    expect(req.find((r) => r.method === "POST").body).toEqual({
      sessionId: "s",
      requestedStatus: "PRESENT",
      reason: "Clock in missing",
    });
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });
test("403 review error keeps form open", async ({ page: p }) => {
  await start(p, "ADMIN");
  await p.route("**/corrections/r/review", (route) =>
    route.fulfill({
      status: 403,
      json: { message: "Cannot review your own request" },
    }),
  );
  await button(p, "Review").click();
  await p.getByLabel("Decision").selectOption("REJECTED");
  await button(p, "Confirm decision").click();
  await expect(p.locator("dialog [role=alert]")).toContainText("Cannot review");
});

test("Inbox routes leave and bill decisions to contractor reviews", async ({
  page: p,
}) => {
  await start(p, "ADMIN");
  await p.route("**/api/approvals/inbox", (route) =>
    route.fulfill({
      json: {
        pendingCorrections: [],
        openFlagCount: 0,
        pendingLeaves: [
          {
            id: "leave",
            user: { name: "Jo" },
            reason: "Annual leave",
            status: "PENDING",
          },
        ],
        submittedBills: [
          {
            id: "bill",
            contractorId: "co",
            month: 6,
            year: 2026,
            netAmount: 1000,
            status: "SUBMITTED",
          },
        ],
      },
    }),
  );
  await button(p, "Refresh approvals").click();
  for (const [kind, id] of [
    ["leaves", "leave"],
    ["bills", "bill"],
  ]) {
    await button(p.locator("#queue-" + kind), "Review").click();
    await p.getByLabel("Decision").selectOption("REJECTED");
    await p.getByLabel("Review note").fill("Check dates");
    const sent = p.waitForRequest(
      (r) =>
        new URL(r.url()).pathname ===
        "/api/contractor/" + kind + "/" + id + "/review",
    );
    await button(p, "Confirm decision").click();
    const request = await sent;
    expect(request.method()).toBe("PATCH");
    expect(request.postDataJSON()).toEqual({
      status: "REJECTED",
      reviewNote: "Check dates",
    });
    await expect(p.locator("dialog")).toHaveCount(0);
  }
});
