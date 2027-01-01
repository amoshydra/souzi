import { describe, expect, it } from "vitest";
import {
  resolveLookupSuggestion,
  suggestSpellings,
  suggestTerms,
  type SuggestionIndex,
} from "../lib/suggestions";

function index(): SuggestionIndex {
  const words = ["run", "runner", "running", "bank", "serendipity"];
  return {
    words,
    wordOrder: new Map(words.map((word, i) => [word, i])),
    chinese: ["银行", "犹豫"],
    examples: ["run"],
  };
}

describe("suggestion helpers", () => {
  it("suggests English prefixes in priority order without duplicating the exact term", () => {
    expect(suggestTerms(index(), "run", 6)).toEqual(["runner", "running"]);
    expect(suggestTerms(index(), "seren", 6)).toEqual(["serendipity"]);
  });

  it("suggests Chinese prefixes", () => {
    expect(suggestTerms(index(), "犹", 6)).toEqual(["犹豫"]);
    expect(suggestTerms(index(), "银", 6)).toEqual(["银行"]);
  });

  it("suggests spelling fixes for typos", () => {
    expect(suggestSpellings(index(), "serendipitty", 3)).toEqual([
      "serendipity",
    ]);
  });

  it("resolves simple inflections only when the base exists", () => {
    const idx = index();
    idx.words = ["run", "running"];
    idx.wordOrder = new Map([
      ["run", 0],
      ["running", 1],
    ]);
    expect(resolveLookupSuggestion(idx, "runs")).toBe("run");
    expect(resolveLookupSuggestion(idx, "unknown")).toBe("unknown");
    expect(resolveLookupSuggestion(idx, "犹豫")).toBe("犹豫");
    expect(resolveLookupSuggestion(null, "Run")).toBe("Run");
  });
});
