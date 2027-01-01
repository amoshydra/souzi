import { expect, test } from "@playwright/test";
import { openApp } from "./helpers/app";

test("removed recent word stays removed after switching tabs", async ({
  page,
}) => {
  await openApp(page);

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("souzi");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["recentLookups", "aiHistory"], "readwrite");
      tx.objectStore("recentLookups").put({
        term: "ran",
        direction: "en",
        headword: "run",
        viewedAt: now,
      });
      tx.objectStore("aiHistory").put({
        term: "run",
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
  await expect(
    page.getByRole("searchbox", { name: "Search the dictionary" }),
  ).toBeVisible();
  const rows = page.locator(".history-item", { hasText: "run" });
  await expect(rows).toHaveCount(2);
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
  await expect(
    page.locator("#dictionary-search"),
  ).toBeVisible();
  await expect(page.locator(".history-item", { hasText: "run" })).toHaveCount(0);
});
