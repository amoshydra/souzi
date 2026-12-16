import { expect, test } from "@playwright/test";

test("removed recent word stays removed after switching tabs", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Skip for now" })
    .click({ timeout: 5_000 })
    .catch(() => {
      // Setup is already complete in this browser profile.
    });
  await page.locator("#dictionary-search").waitFor({ timeout: 30_000 });

  // Seed the same entry across all stores a recent row can come from: a
  // lookup with a different term ("ran"), its history entry ("run"), and AI
  // history. Removing the row must clear every backing source.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("souzi");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        ["englishHistory", "recentLookups", "aiHistory"],
        "readwrite",
      );
      tx.objectStore("englishHistory").put({
        id: 1,
        key: "run",
        word: "run",
        phonetic: "",
        translations: [],
        tags: [],
        savedAt: now,
        viewedAt: now,
      });
      tx.objectStore("recentLookups").put({
        term: "ran",
        direction: "en",
        headword: "run",
        viewedAt: now,
      });
      tx.objectStore("aiHistory").put({
        term: "ran",
        direction: "en",
        headword: "run",
        viewedAt: now,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    sessionStorage.removeItem("souzi-query");
  });

  await page.reload();
  await page.locator("#dictionary-search").waitFor({ timeout: 30_000 });
  const rows = page.locator(".history-item", { hasText: "run" });
  await expect(rows).toHaveCount(2);
  // Click the history-backed row; the lookup row uses a different term key.
  await rows.last().locator(".history-remove").click();
  await expect(rows).toHaveCount(0);

  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: /Saved/ })
    .click();
  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: /Search/ })
    .click();
  await expect(page.locator("#dictionary-search")).toBeVisible();
  await expect(page.locator(".history-item", { hasText: "run" })).toHaveCount(0);
});
