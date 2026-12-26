import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
test.beforeEach(async ({ page }) => {
  await page.goto("/");
});
test("create, edit and persist a profile", async ({ page: p }) => {
  await p.getByText("Add employee").click();
  for (const [name, value] of Object.entries({
    name: "Jamie Test",
    email: "jamie@example.com",
    department: "Quality",
    title: "Tester",
    location: "Remote",
  }))
    await p.locator("input[name=" + name + "]").fill(value);
  await p.getByText("Save employee").click();
  await p.getByText("Edit employee").click();
  await p.locator("select[name=status]").selectOption("Inactive");
  await p.getByText("Save employee").click();
  await expect(p.locator("dialog")).toContainText("Inactive");
  await p.reload();
  await expect(p.locator("tbody tr").first()).toContainText("Jamie Test");
});
test("filter, select and export", async ({ page: p }) => {
  await p.getByLabel("Department", { exact: true }).selectOption("Design");
  await expect(p.locator(".bottom")).toContainText("of 16");
  await p.getByLabel("Select Olivia Bennett").check();
  const file = p.waitForEvent("download");
  await p.getByText(/Export/).click();
  const csv = await readFile(await (await file).path(), "utf8");
  expect(csv.split("\n")).toHaveLength(2);
  expect(csv).toContain("TH-1001");
});
test("prevent a reporting cycle", async ({ page: p }) => {
  await p.getByText("Olivia Bennett").click();
  await p.getByText("Edit employee").click();
  await p.locator("select[name=manager]").selectOption("TH-1002");
  await p.getByText("Save employee").click();
  await expect(p.getByRole("alert")).toBeVisible();
});
test("mobile navigation, grid and search", async ({ page: p }) => {
  await p.setViewportSize({ width: 375, height: 812 });
  await p.getByLabel("Toggle navigation").click();
  await p.getByText("Departments", { exact: true }).click();
  await p.locator(".group").filter({ hasText: "Design" }).click();
  await p.getByLabel("Grid view").click();
  await p.getByPlaceholder("Search employees...").fill("Olivia Bennett");
  await expect(p.locator(".group")).toHaveCount(1);
  expect(await p.evaluate(() => document.body.scrollWidth)).toBe(375);
});
