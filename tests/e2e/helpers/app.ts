import { expect, type Page } from "@playwright/test";

export async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(
    page.getByRole("searchbox", { name: "Search the dictionary" }),
  ).toBeVisible();
}

export async function openLookup(page: Page, term: string): Promise<void> {
  const search = page.getByRole("searchbox", { name: "Search the dictionary" });
  await search.fill(term);
  await search.press("Enter");
  await expect(page.getByRole("heading", { name: term, level: 1 })).toBeVisible();
}
