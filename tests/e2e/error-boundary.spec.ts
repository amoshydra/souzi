import { expect, test } from "@playwright/test";
import { openApp } from "./helpers/app";

test("shows a recovery screen when a route fails to load", async ({ page }) => {
  await page.route("**/SavedView.tsx*", (route) => route.abort());
  await openApp(page);
  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: /^Saved/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Something went wrong" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload app" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to search" })).toBeVisible();
});
