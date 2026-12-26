import { test, expect } from "@playwright/test";

test("Login layout, help, password visibility and language selection", async ({
  page,
}) => {
  await page.goto("/login");
  for (const width of [320, 390, 768, 1024, 1366, 1600]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator(".authSubmit")).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
  }
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await page.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "password",
  );
  for (const name of ["Forgot password?", "Get account access"]) {
    await page.getByRole("button", { name }).click();
    await expect(page.getByRole("dialog")).toContainText("HR administrator");
    await page.keyboard.press("Escape");
  }
  for (const language of ["hi", "mr", "en"]) {
    await page.getByLabel("Language").selectOption(language);
    await page.reload();
    await expect(page.locator(".authScreen")).toHaveAttribute("lang", language);
  }
});

test("Login error and retry with remembered email", async ({ page }) => {
  await page.route("**/api/auth/login", (route) =>
    route.fulfill({ status: 401, json: { error: "Invalid" } }),
  );
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@example.test");
  await page.getByLabel("Password").fill("test-only");
  await page.getByText("Remember me").click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.route("**/api/auth/login", (route) =>
    route.fulfill({
      json: {
        accessToken: "example",
        user: { id: "1", name: "Test", role: "MEMBER" },
      },
    }),
  );
  await page.route("**/api/users/1/history", (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route("**/api/approvals/corrections?*", (route) =>
    route.fulfill({ json: { data: [], pagination: { totalPages: 1 } } }),
  );
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("Sign out").click();
  await expect(page.getByLabel("Email")).toHaveValue("demo@example.test");
  await expect(page.getByLabel("Password")).toHaveValue("");
  await page.getByText("Remember me").click();
  await page.reload();
  await expect(page.getByLabel("Email")).toHaveValue("");
});
