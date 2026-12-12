import { expect, test, type Page } from "@playwright/test";

async function openSearch(page: Page): Promise<void> {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Skip for now" })
    .click({ timeout: 5_000 })
    .catch(() => {
      // Setup is already complete in this browser profile.
    });
  await page.locator("#dictionary-search").waitFor({ timeout: 30_000 });
}

async function openWord(page: Page, word: string): Promise<void> {
  await page.fill("#dictionary-search", word);
  const card = page.locator(".en-result-card", { hasText: word }).first();
  await card.waitFor({ timeout: 30_000 });
  await card.click();
  await page.locator(".sense-panel").waitFor({ timeout: 10_000 });
}

test("run is grouped by POS without numbering comma glosses", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSearch(page);
  await openWord(page, "run");

  const level = page.locator(".level-line");
  await expect(level).toContainText("Top 500");
  await expect(level).toContainText("Middle-school exam");
  await expect(level).toContainText("Oxford 3000");
  await expect(level).toContainText("Collins 5★");

  const panel = page.locator(".sense-panel");
  await expect(panel.getByText("8 meanings", { exact: true })).toBeVisible();
  await expect(panel.getByText("Computing", { exact: true }).first()).toBeVisible();

  // The largest group opens by default: for run that is Verb, not Noun.
  await expect(panel.getByText("intransitive", { exact: true })).toBeVisible();
  await expect(panel.getByText("transitive", { exact: true })).toBeVisible();
  await expect(panel.locator("button.sense-more:visible").first()).toBeVisible();

  // English definitions are always visible: they are the usage signal for
  // readers who look up an English word.
  const definitions = page.locator(".english-definition-panel");
  await expect(definitions.getByText(/different senses/)).toBeVisible();
  await expect(
    definitions.getByText(/a score in baseball/),
  ).toBeVisible();
  await expect(
    definitions.getByRole("button", { name: /Show \d+ definitions?/ }),
  ).toHaveCount(0);

  // Examples highlight the target and never leak an inflection note.
  await expect(page.locator(".example-target").first()).toBeVisible();
  await expect(panel.getByText("run的过去式和过去分词")).toHaveCount(0);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("bank keeps the medicine sense separate from the general meaning", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSearch(page);
  await openWord(page, "bank");

  const panel = page.locator(".sense-panel");
  await expect(panel.getByText("银行, 堤, 岸", { exact: true })).toBeVisible();
  await expect(panel.getByText("Specialist · Medicine", { exact: true })).toBeVisible();
  await expect(panel.getByText("库", { exact: true })).toBeVisible();

  const definitions = page.locator(".english-definition-panel");
  await expect(definitions.getByText(/sloping land/)).toBeVisible();
});

test("a POS-less phrase renders flat", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSearch(page);
  await openWord(page, "a bit");

  const panel = page.locator(".sense-panel");
  await expect(panel.getByText("一点儿, 有一点儿", { exact: true })).toBeVisible();
  await expect(panel.locator(".sense-pos-label")).toHaveCount(0);
});

test("the grouped entry fits at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openSearch(page);
  await openWord(page, "run");

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
