import { describe, expect, it } from "vitest";
import type { EnglishEntry, Entry } from "../types";
import { chineseLevelSignals, englishLevelSignals } from "../lib/level";

function english(overrides: Partial<EnglishEntry>): EnglishEntry {
  return {
    id: 1,
    word: "run",
    phonetic: "",
    translations: [],
    definitions: [],
    pos: "",
    tags: [],
    collins: 0,
    oxford: 0,
    bnc: 0,
    frq: 0,
    exchange: "",
    source: "ecdict",
    ...overrides,
  };
}

function chinese(overrides: Partial<Entry>): Entry {
  return {
    id: 1,
    simp: "银行",
    trad: "銀行",
    pinyin: "yín háng",
    pinyinPlain: "yin hang",
    definitions: ["bank"],
    classifiers: [],
    source: "cedict",
    ...overrides,
  };
}

describe("englishLevelSignals", () => {
  it("shows frequency, the earliest exam tag, Oxford, and Collins", () => {
    expect(
      englishLevelSignals(
        english({
          tags: ["zk", "gk", "cet4"],
          collins: 5,
          oxford: 1,
          bnc: 208,
          frq: 202,
        }),
      ),
    ).toEqual([
      { kind: "frequency", bucket: "top500" },
      { kind: "exam", exam: "zk" },
      { kind: "oxford" },
      { kind: "collins", stars: 5 },
    ]);
  });

  it("uses the best corpus rank and skips weak Collins ratings", () => {
    expect(
      englishLevelSignals(
        english({
          tags: ["zk", "gk", "ielts"],
          collins: 1,
          oxford: 1,
          bnc: 406,
          frq: 663,
        }),
      ),
    ).toEqual([
      { kind: "frequency", bucket: "top500" },
      { kind: "exam", exam: "zk" },
      { kind: "oxford" },
    ]);
  });

  it("returns nothing for an unranked, untagged word", () => {
    expect(englishLevelSignals(english({ word: "quux" }))).toEqual([]);
  });

  it("stops showing frequency after the top ten thousand", () => {
    expect(
      englishLevelSignals(english({ bnc: 5_000, frq: 0 })),
    ).toEqual([{ kind: "frequency", bucket: "top5000" }]);
    expect(
      englishLevelSignals(english({ bnc: 12_000, frq: 0 })),
    ).toEqual([]);
  });
});

describe("chineseLevelSignals", () => {
  it("shows HSK and a frequency bucket for imported entries", () => {
    expect(
      chineseLevelSignals(chinese({ hsk: 2, frequency: 500 })),
    ).toEqual([
      { kind: "hsk", level: 2 },
      { kind: "frequency", bucket: "top500" },
    ]);
  });

  it("skips the synthetic frequency rank used by starter entries", () => {
    expect(
      chineseLevelSignals(
        chinese({ source: "starter", hsk: 3, frequency: 1_200 }),
      ),
    ).toEqual([{ kind: "hsk", level: 3 }]);
  });

  it("shows only frequency when there is no HSK level", () => {
    expect(chineseLevelSignals(chinese({ frequency: 2_500 }))).toEqual([
      { kind: "frequency", bucket: "top5000" },
    ]);
  });
});
