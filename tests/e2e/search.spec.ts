import { expect, test } from "@playwright/test";
import { openApp, openEnglishEntry } from "./helpers/app";

test("a Chinese query surfaces English words by meaning", async ({ page }) => {
  await openApp(page);

  const search = page.getByRole("searchbox", { name: "Search the dictionary" });
  await search.fill("银行");

  const result = page.getByRole("button", { name: "Open the entry for bank" }).first();
  await expect(result).toBeVisible();
  await result.click();
  await expect(
    page.getByRole("heading", { name: "bank", level: 1 }),
  ).toBeVisible();
});

test("searches English, opens an entry, and returns to search", async ({
  page,
}) => {
  await openApp(page);
  await openEnglishEntry(page, "run");

  await expect(page).toHaveURL(/#\/en\/\d+$/);
  await expect(page.getByRole("heading", { name: "run", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Back" }).click();

  const search = page.getByRole("searchbox", { name: "Search the dictionary" });
  await expect(search).toBeVisible();
  await expect(search).toHaveValue("run");

  // The browser back button should also unwind the same flow.
  await openEnglishEntry(page, "run");
  await page.goBack();
  await expect(search).toBeVisible();
});
