import { expect, test } from "@playwright/test";

test("loads endpoint models into a native select", async ({ page }) => {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const baseUrl = `${origin}/mock-ai-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}`;
  await page.route(`${baseUrl}/models`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [{ id: "model-b" }, { id: "model-fast" }],
      }),
    });
  });
  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: "Settings" })
    .click();
  await page.getByLabel("Base URL").fill(baseUrl);
  await page.getByLabel("Key").fill("test-key");
  await page.getByLabel("Allow HTTP for local servers", { exact: true }).check();
  const model = page.locator(".ai-model-row select");
  await expect(model).toBeVisible();

  await page.getByRole("button", { name: "Load models" }).click();
  await expect(page.getByText("2 models available")).toBeVisible();
  await expect(model).toHaveValue("model-fast");
  await expect(model.locator("option")).toHaveText([
    "Choose a model",
    "model-fast",
    "model-b",
  ]);

  await model.selectOption("model-b");
  await expect(model).toHaveValue("model-b");
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("souzi-ai-provider") ?? "{}").model,
      ),
    )
    .toBe("model-b");
});


test("falls back to manual model entry when the model list cannot be loaded", async ({
  page,
}) => {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const baseUrl = `${origin}/mock-ai-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}`;
  await page.route(`${baseUrl}/models`, async (route) => {
    await route.fulfill({ status: 404, body: "not found" });
  });

  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: "Settings" })
    .click();
  await page.getByLabel("Base URL").fill(baseUrl);
  await page.getByLabel("Key").fill("test-key");
  await page.getByLabel("Allow HTTP for local servers", { exact: true }).check();
  await page.getByRole("button", { name: "Load models" }).click();

  await expect(
    page.getByText(/Couldn't load the model list.*Enter the model name manually/),
  ).toBeVisible();
  await expect(page.locator(".ai-model-row select")).toHaveCount(0);
  const manual = page.locator(".ai-model-row input");
  await expect(manual).toBeVisible();
  await manual.fill("manual-model");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await manual.blur();
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("souzi-ai-provider") ?? "{}").model,
      ),
    )
    .toBe("manual-model");
});
