import { test, expect } from "@playwright/test";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const kinds = [
  ["Companies", "company"],
  ["Plants", "plant", "companyId"],
  ["Sections", "section", "plantId"],
  ["Departments", "department", "sectionId"],
  ["Designations", "designation"],
  ["Contractors", "contractor", "search"],
];
async function start(p, role = "ADMIN") {
  const requests = [];
  const user = {
    id: "db-77",
    employeeCode: "EMP-4",
    name: "Test Worker",
    email: "a@example.test",
    active: true,
    employmentType: "EMPLOYEE",
  };
  const row = { id: "one", name: "North", active: true, code: "N" };
  const tree = [
    {
      ...row,
      plants: [{ ...row, sections: [{ ...row, departments: [row] }] }],
    },
  ];
  await p.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.slice(4),
      method = req.method(),
      body = req.postDataJSON();
    requests.push({
      path,
      method,
      body,
      query: url.searchParams,
      auth: req.headers().authorization,
    });
    const reply = (json) => route.fulfill({ json });
    if (path === "/auth/login")
      return reply({
        user: { name: "HR User", role, id: "viewer" },
        accessToken: "old",
        refreshToken: "token",
      });
    if (path === "/auth/refresh")
      return reply({ accessToken: "new", refreshToken: "token2" });
    if (req.headers().authorization !== "Bearer new")
      return route.fulfill({ status: 401, json: { error: "expired" } });
    if (path === "/hr/overview")
      return reply({
        workforce: {
          totalPeople: 42,
          activePeople: 40,
          employees: 35,
          contractWorkers: 5,
          exitedPeople: 2,
          consentedPeople: 38,
        },
        masters: { companies: 3 },
      });
    if (path === "/hr/org-tree") return reply({ data: tree });
    if (path === "/users")
      return reply({ data: [user], pagination: { totalPages: 1 } });
    if (path.endsWith("/history"))
      return reply({
        data: [
          { id: "2", eventType: "PROMOTED", effectiveAt: "2026-05-01" },
          { id: "1", eventType: "JOINED", effectiveAt: "2025-01-01" },
        ],
      });
    if (method === "GET")
      return reply({
        data: [{ ...row, companyId: "one", plantId: "one", sectionId: "one" }],
        pagination: { totalPages: 1 },
      });
    if (method === "DELETE") return route.fulfill({ status: 204 });
    if (body.name === "Duplicate")
      return route.fulfill({
        status: 409,
        json: { error: "Code already exists." },
      });
    if (path.endsWith("/exit")) user.active = false;
    if (path === "/users/db-77" && method === "PATCH")
      Object.assign(user, body);
    return reply({ user });
  });
  await p.goto("/login");
  await p.getByLabel("Email").fill("admin@example.test");
  await p.getByLabel("Password").fill("sample");
  await button(p, "Sign in").click();
  await expect(p.locator("tbody")).toContainText(user.name);
  return requests;
}
for (const [title, single, filter] of kinds)
  test(title + " CRUD and filters", async ({ page: p }) => {
    const calls = await start(p);
    const path = "/hr/" + title.toLowerCase();
    await p.locator("nav").getByText(title).click();
    await expect(p.locator(".masterRow")).toContainText("North");
    if (filter) {
      if (filter === "search")
        await p.getByPlaceholder("Search contractors").fill("A & B");
      else await p.locator(".toolbar select").selectOption("one");
      await expect
        .poll(() =>
          calls.some(
            (r) =>
              r.path === path &&
              r.query.get(filter) === (filter === "search" ? "A & B" : "one"),
          ),
        )
        .toBeTruthy();
    }
    await button(p, "Add " + single).click();
    const form = p.locator("dialog");
    await form.locator("[name=name]").fill("South");
    await form.locator("[name=code]").fill("S");
    const expected = { name: "South", code: "S", active: true };
    if (filter && filter !== "search") expected[filter] = "one";
    if (single === "contractor") {
      await form.locator("[name=approvedManpower]").fill("0");
      await form.locator("[name=validFrom]").fill("2026-05-01");
      await form.locator("[name=validUntil]").fill("2026-04-01");
      await button(p, "Save contractor").click();
      await expect(form.getByRole("alert")).toContainText("before");
      await form.locator("[name=validUntil]").fill("2026-06-01");
      Object.assign(expected, {
        approvedManpower: 0,
        validFrom: "2026-05-01T00:00:00.000Z",
        validUntil: "2026-06-01T00:00:00.000Z",
      });
    }
    await button(p, "Save " + single).click();
    await expect(form).toHaveCount(0);
    expect(
      calls.find((r) => r.path === path && r.method === "POST").body,
    ).toEqual(expected);
    await button(p, "Edit North").click();
    await form.locator("[name=active]").selectOption("false");
    await button(p, "Save " + single).click();
    await expect(form).toHaveCount(0);
    expect(
      calls.find((r) => r.path === path + "/one" && r.method === "PATCH").body
        .active,
    ).toBe(false);
    await button(p, "Delete North").click();
    await button(p, "Confirm delete").click();
    await expect(form).toHaveCount(0);
    expect(
      calls.some((r) => r.path === path + "/one" && r.method === "DELETE"),
    ).toBeTruthy();
  });
test("overview, organization, promotion, history and exit", async ({
  page: p,
}) => {
  const calls = await start(p);
  await button(p, "Overview").click();
  await expect(p.locator(".summary")).toContainText("Consented38");
  await button(p, "Org chart").click();
  await expect(p.locator(".tree")).toContainText("North");
  await button(p, "Employees").click();
  const profile = () => p.locator("tbody").getByText("Test Worker").click();
  await profile();
  await button(p, "Transfer or promote").click();
  for (const k of [
    "companyId",
    "plantId",
    "sectionId",
    "departmentId",
    "designationId",
  ])
    await p.locator("dialog [name=" + k + "]").selectOption("one");
  await p.locator("[name=eventType]").selectOption("PROMOTED");
  await p.locator("[name=reason]").fill("Team lead");
  await button(p, "Save change").click();
  await expect(p.locator("dialog")).toHaveCount(0);
  expect(
    calls.find((r) => r.path === "/users/db-77/transfer" && r.method === "POST")
      .body,
  ).toEqual({
    plantId: "one",
    sectionId: "one",
    departmentId: "one",
    designationId: "one",
    reason: "Team lead",
    eventType: "PROMOTED",
  });
  await profile();
  await button(p, "History").click();
  await expect(p.locator(".event b")).toHaveText(["Joined", "Promoted"]);
  await button(p, "Close").click();
  await profile();
  await button(p, "Exit employee").click();
  await p.locator("[name=exitedAt]").fill("2026-07-01");
  await button(p, "Confirm exit").click();
  await expect(p.locator("tbody")).toContainText("Exited");
  expect(
    calls.find((r) => r.path === "/users/db-77/exit" && r.method === "POST")
      .body,
  ).toEqual({ exitedAt: "2026-07-01T00:00:00.000Z" });
  expect(calls.filter((r) => r.path === "/auth/refresh")).toHaveLength(1);
});
test("manager sees history and has no mutation controls", async ({
  page: p,
}) => {
  await start(p, "MANAGER");
  await expect(button(p, "Add employee")).toHaveCount(0);
  await p.locator("tbody").getByText("Test Worker").click();
  await expect(button(p, "History")).toBeVisible();
  await expect(button(p, "Exit employee")).toHaveCount(0);
  await button(p, "Close").click();
  await button(p, "Companies").click();
  await expect(p.locator(".masterRow")).toBeVisible();
  await expect(button(p, "Delete North")).toHaveCount(0);
});

test("second page and conflict handling", async ({ page: p }) => {
  await start(p);
  await p.route("**/api/hr/companies?*", (route) => {
    const second =
      new URL(route.request().url()).searchParams.get("page") === "2";
    return route.fulfill({
      json: {
        data: [
          {
            id: second ? "2" : "1",
            name: second ? "East" : "West",
            active: true,
          },
        ],
        pagination: { totalPages: 2 },
      },
    });
  });
  await button(p, "Companies").click();
  await expect(p.locator(".masterRow b")).toHaveText(["West", "East"]);
  await button(p, "Add company").click();
  await p.locator("dialog [name=name]").fill("Duplicate");
  await p.locator("dialog [name=code]").fill("X");
  await button(p, "Save company").click();
  await expect(p.getByRole("alert")).toContainText("Code already exists.");
  await expect(p.locator("dialog [name=code]")).toHaveValue("X");
});
test("reactivation clears the exit date", async ({ page: p }) => {
  const calls = await start(p);
  await p.locator("tbody").getByText("Test Worker").click();
  await button(p, "Exit employee").click();
  await button(p, "Confirm exit").click();
  await expect(p.locator("tbody")).toContainText("Exited");
  await p.locator("tbody").getByText("Test Worker").click();
  await button(p, "Reactivate").click();
  await button(p, "Confirm reactivation").click();
  await expect(p.locator("tbody")).toContainText("Active");
  expect(
    calls.find((r) => r.method === "PATCH" && r.path === "/users/db-77").body,
  ).toEqual({ active: true, exitedAt: null });
});
test("new contract worker sends API IDs only", async ({ page: p }) => {
  const calls = await start(p);
  await button(p, "Add employee").click();
  const person = {
    name: "Jamie",
    employeeCode: "C-1",
    email: "jamie@example.test",
  };
  for (const [k, v] of Object.entries(person))
    await p.locator("dialog [name=" + k + "]").fill(v);
  await p.locator("[name=employmentType]").selectOption("CONTRACT_WORKER");
  await p.locator("[name=contractorId]").selectOption("one");
  await button(p, "Save employee").click();
  await expect(p.locator("dialog")).toHaveCount(0);
  expect(
    calls.find((r) => r.path === "/users" && r.method === "POST").body,
  ).toEqual({
    ...person,
    employmentType: "CONTRACT_WORKER",
    contractorId: "one",
  });
});
