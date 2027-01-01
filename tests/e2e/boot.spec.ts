import { expect, test } from "@playwright/test";
import { openApp } from "./helpers/app";

test("opens search directly, shows the AI setup banner, and keeps working after reload", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await openApp(page);
  await expect(page.getByRole("navigation", { name: "Mobile" })).toBeVisible();
  await expect(
    page.getByText("AI service isn't connected", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent words" })).toHaveCount(0);

  await page.reload();
  await expect(
    page.getByRole("searchbox", { name: "Search the dictionary" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent words" })).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
