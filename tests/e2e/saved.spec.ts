import { expect, test, type Page } from "@playwright/test";

const ENTRY = {
  kind: "word",
  headword: "microfrontend",
  senses: [
    {
      pos: "n.",
      zh: "微前端",
      en: "a frontend composed of independently deployed micro applications",
      examples: [
        {
          en: "The team split the dashboard into a microfrontend.",
          zh: "团队把仪表盘拆分成了微前端。",
        },
      ],
    },
  ],
  confidence: 0.9,
  caveat: { en: "", zh: "" },
};

async function configureMockProvider(page: Page): Promise<void> {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const baseUrl = `${origin}/mock-ai-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}`;
  await page.route(`${baseUrl}/chat/completions`, async (route) => {
    const body = route.request().postDataJSON() as {
      messages?: { content?: string }[];
    };
    const system = body.messages?.[0]?.content ?? "";
    const payload = system.includes("collocations")
      ? { collocations: [], synonyms: [], antonyms: [], phrases: [], family: [], note: "" }
      : ENTRY;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        choices: [{ message: { content: JSON.stringify(payload) } }],
      }),
    });
  });
  await page.evaluate(
    ({ url }) => {
      localStorage.setItem(
        "souzi-ai-provider",
        JSON.stringify({ baseUrl: url, model: "mock-model", apiKey: "test-key" }),
      );
      localStorage.setItem("souzi-allow-cleartext", "1");
    },
    { url: baseUrl },
  );
  await page.reload();
}

test("an AI lookup renders the entry, reads the Chinese gloss, and saves/removes it", async ({
  page,
}) => {
  await configureMockProvider(page);
  const search = page.getByRole("searchbox", { name: "Search the dictionary" });
  await expect(search).toBeVisible();
  await search.fill("microfrontend");
  await search.press("Enter");

  await expect(
    page.getByRole("heading", { name: "microfrontend", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("微前端", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Listen to 微前端" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Save word" }).click();
  await expect(
    page.getByRole("button", { name: "Saved — remove from saved words" }),
  ).toBeVisible();

  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: /^Saved/ })
    .click();
  await expect(page.getByRole("heading", { name: "Saved words", level: 1 })).toBeVisible();
  await expect(page.locator(".saved-main").filter({ hasText: "microfrontend" })).toBeVisible();

  await page.getByRole("button", { name: "Remove microfrontend from saved words" }).click();
  await expect(page.getByRole("heading", { name: "No saved words yet" })).toBeVisible();
});
