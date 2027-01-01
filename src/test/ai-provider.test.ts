import { describe, expect, it } from "vitest";
import {
  allowsNoAuth,
  assertEndpointAllowed,
  validateAiEntry,
  type AiEntry,
} from "../lib/ai-provider";

function entry(overrides: Partial<AiEntry> = {}): AiEntry {
  return {
    kind: "word",
    headword: "serendipity",
    senses: [
      {
        pos: "n.",
        zh: "意外发现美好事物的运气",
        en: "a happy accident",
        examples: [
          { en: "Finding this cafe was pure serendipity.", zh: "找到这家咖啡馆纯属意外之喜。" },
          { en: "She credits serendipity for meeting her mentor.", zh: "她把遇见导师归功于机缘巧合。" },
          { en: "Science often advances through serendipity.", zh: "科学常常靠偶然的发现而进步。" },
        ],
      },
    ],
    collocations: [
      { en: "pure serendipity", zh: "纯粹的机缘" },
      { en: "a moment of serendipity", zh: "机缘巧合的时刻" },
    ],
    synonyms: [{ word: "chance", note: "更中性，不含“美好”的意思" }],
    antonyms: [{ word: "misfortune", note: "指不幸" }],
    phrases: [
      { en: "by serendipity", zh: "出于机缘" },
      { en: "a case of serendipity", zh: "机缘巧合的例子" },
    ],
    family: [{ word: "serendipitous", pos: "adj.", zh: "偶然发现的" }],
    note: "常用于描述意外的好运。",
    confidence: 0.9,
    caveat: { en: "", zh: "" },
    ...overrides,
  };
}

describe("validateAiEntry", () => {
  it("accepts a complete sense-tagged entry", () => {
    const result = validateAiEntry("serendipity", entry());
    expect(result.pass).toBe(true);
    expect(result.errorCount).toBe(0);
  });

  it("rejects Chinese translations that leak unquoted English", () => {
    const broken = entry();
    broken.senses[0].examples[0].zh = "找到这家 cafe 纯属意外之喜。";
    const result = validateAiEntry("serendipity", broken);
    expect(result.pass).toBe(false);
    expect(result.issues.some((issue) => issue.code === "example-latin")).toBe(true);
  });

  it("allows quoted English inside Chinese", () => {
    const quoted = entry();
    quoted.senses[0].examples[0].zh = "“serendipity”这个词很难翻译。";
    expect(validateAiEntry("serendipity", quoted).pass).toBe(true);
  });

  it("rejects a headword that does not match the query", () => {
    const result = validateAiEntry("serendipity", entry({ headword: "luck" }));
    expect(result.pass).toBe(false);
    expect(result.issues.some((issue) => issue.code === "headword")).toBe(true);
  });

  it("treats low confidence as a warning, not a failure", () => {
    const result = validateAiEntry("serendipity", entry({ confidence: 0.2 }));
    expect(result.pass).toBe(true);
    expect(result.warningCount).toBe(1);
  });

  it("rejects examples that never use the term", () => {
    const wrong = entry();
    wrong.senses = [
      {
        ...wrong.senses[0],
        examples: wrong.senses[0].examples.map((example) => ({
          en: example.en.replace("serendipity", "luck"),
          zh: example.zh,
        })),
      },
    ];
    const result = validateAiEntry("serendipity", wrong);
    expect(result.issues.some((issue) => issue.code === "example-term")).toBe(true);
  });

  it("rejects a sense with no examples", () => {
    const empty = entry();
    empty.senses[0].examples = [];
    const result = validateAiEntry("serendipity", empty);
    expect(result.issues.some((issue) => issue.code === "sense-examples")).toBe(true);
  });
});

describe("validateAiEntry (Chinese direction)", () => {
  it("accepts a Chinese entry whose examples use the Chinese term", () => {
    const result = validateAiEntry(
      "打卡",
      {
        ...entry({
          kind: "word",
          headword: "打卡",
          pinyin: "dǎ kǎ",
          senses: [
            {
              pos: "动",
              zh: "上下班或到某地时记录时间",
              en: "to clock in or check in",
              examples: [
                { zh: "他每天上班都要打卡。", en: "He clocks in every day at work." },
                { zh: "游客在门口拍照打卡。", en: "Visitors check in by taking photos at the entrance." },
                { zh: "别忘了下班前打卡。", en: "Don't forget to clock out before leaving." },
              ],
            },
          ],
        }),
      },
      "zh",
    );
    expect(result.pass).toBe(true);
  });
});


describe("provider endpoints", () => {
  it("allows HTTPS and explicit private-network HTTP", () => {
    expect(() => assertEndpointAllowed("https://api.example.com/v1", false)).not.toThrow();
    expect(() => assertEndpointAllowed("http://127.0.0.1:8080/v1", false)).toThrow("cleartext-off");
    expect(() => assertEndpointAllowed("http://127.0.0.1:8080/v1", true)).not.toThrow();
    expect(() => assertEndpointAllowed("http://api.example.com/v1", true)).toThrow("insecure-endpoint");
  });

  it("allows local providers without an API key", () => {
    expect(allowsNoAuth("http://127.0.0.1:11434/v1")).toBe(true);
    expect(allowsNoAuth("http://192.168.1.20:8081/v1")).toBe(true);
    expect(allowsNoAuth("https://api.example.com/v1")).toBe(false);
  });
});
