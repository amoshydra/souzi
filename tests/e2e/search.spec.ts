import { expect, test } from "@playwright/test";
import { openApp } from "./helpers/app";

test("autosuggest completes an English word and opens its lookup route", async ({
  page,
}) => {
  await openApp(page);
  const search = page.getByRole("searchbox", { name: "Search the dictionary" });
  await search.fill("seren");

  const suggestion = page.getByRole("button", { name: "serendipity", exact: true });
  await expect(suggestion).toBeVisible();
  await suggestion.click();

  await expect(page).toHaveURL(/#\/lookup\/serendipity$/);
  await expect(
    page.getByRole("heading", { name: "serendipity", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("AI service isn't connected yet.")).toBeVisible();
});

test("autosuggest offers spelling fixes and Chinese terms", async ({ page }) => {
  await openApp(page);
  const search = page.getByRole("searchbox", { name: "Search the dictionary" });

  await search.fill("serendipitty");
  await expect(page.getByText("Did you mean")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "serendipity", exact: true }),
  ).toBeVisible();

  await search.fill("犹");
  const chineseSuggestion = page.getByRole("button", {
    name: "犹豫",
    exact: true,
  });
  await expect(chineseSuggestion).toBeVisible();
  await chineseSuggestion.click();
  await expect(page).toHaveURL(/#\/lookup\/%E7%8A%B9%E8%B1%AB$/);
  await expect(
    page.getByRole("heading", { name: "犹豫", level: 1 }),
  ).toBeVisible();
});
