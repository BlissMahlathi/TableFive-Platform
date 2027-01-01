import { expect, test } from "@playwright/test";

test("database health endpoint reports ready", async ({ request }) => {
  const response = await request.get("/api/healthz");

  expect(response.status()).toBe(200);
  await expect(response).toBeOK();
  expect(await response.json()).toEqual({ status: "ok" });
});

test("home search opens the public food exploration page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Give the table a turn." })).toBeVisible();
  await page.getByTestId("input-search").fill("kota");
  await page.getByTestId("button-search").click();

  await expect(page).toHaveURL(/\/explore\?q=kota$/);
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  await expect(page.getByTestId("input-explore-search")).toHaveValue("kota");
});

test("public pages fit the current viewport without horizontal overflow", async ({ page }) => {
  for (const route of ["/", "/explore"]) {
    await page.goto(route);
    await expect(page.getByRole("main")).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow, `${route} should not overflow horizontally`).toBe(false);
  }
});
