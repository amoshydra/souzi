import { expect, test } from "@playwright/test";

/**
 * A constrained connection must never start an extras download. The deferred
 * intent has to survive a reload and stay reachable from the home screen.
 */
test("constrained network defers extras and keeps a resume path", async ({
  page,
}) => {
  const packRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("request", (request) => {
    if (request.url().startsWith("https://raw.githubusercontent.com/")) {
      packRequests.push(request.url());
    }
  });

  await page.addInitScript(() => {
    const state = {
      saveData: true,
      effectiveType: "4g",
      type: "wifi",
    };
    const connection = {
      get saveData() {
        return state.saveData;
      },
      get effectiveType() {
        return state.effectiveType;
      },
      get type() {
        return state.type;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      get: () => connection,
    });
    (window as unknown as { __setNetwork: (next: object) => void }).__setNetwork =
      (next: object) => {
        Object.assign(state, next);
        window.dispatchEvent(new Event("online"));
      };
  });

  await page.goto("/");

  const extras = page.getByRole("region", { name: "Optional extras" });
  await expect(extras).toBeVisible();
  await expect(
    extras.getByRole("button", { name: "Wait for Wi-Fi" }).first(),
  ).toBeVisible();

  // The tap must record the intent, not start the transfer.
  await extras
    .getByRole("button", { name: "Wait for Wi-Fi" })
    .first()
    .click();
  await expect(
    extras.getByText("Saved for Wi-Fi. You can finish in Packs."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Skip for now" }).click();

  // The saved pack resurfaces on the home screen.
  await expect(
    page.getByRole("heading", { name: "Finish setup" }),
  ).toBeVisible();
  await expect(page.getByText("1 extra is saved for later.")).toBeVisible();
  await expect(
    page.getByText(
      "Data Saver is on, so the download did not start.",
    ),
  ).toBeVisible();

  expect(packRequests).toEqual([]);

  // Becoming unmetered shows a prompt but still does not download by itself.
  await page.evaluate(() => {
    (window as unknown as { __setNetwork: (next: object) => void }).__setNetwork(
      { saveData: false, type: "wifi", effectiveType: "4g" },
    );
  });
  await expect(
    page.getByRole("button", { name: "Download now" }),
  ).toBeVisible();
  await expect(
    page.getByText("This connection looks fast enough. Download them now?"),
  ).toBeVisible();
  expect(packRequests).toEqual([]);

  // The deferred state survives a restart.
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Finish setup" }),
  ).toBeVisible();

  // Two taps from the home screen reach the resume control.
  await page.getByRole("button", { name: "Open Packs" }).click();
  await expect(page).toHaveURL(/#\/downloads$/);
  await expect(
    page.getByRole("heading", { name: "Saved for later" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Resume download" }),
  ).toBeVisible();
  expect(packRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
