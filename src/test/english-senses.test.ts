import { describe, expect, it } from "vitest";
import type { EnglishEntry } from "../types";
import {
  buildEnglishSenseView,
  chineseGlossCandidates,
  defaultGroupIndex,
  englishSenseCopyText,
  highlightExampleParts,
  highlightParts,
  summarizeEnglishEntry,
} from "../lib/english-senses";

function entry(
  word: string,
  translations: string[],
  definitions: string[],
  exchange = "",
): EnglishEntry {
  return {
    id: 1,
    word,
    phonetic: "",
    translations,
    definitions,
    pos: "",
    tags: [],
    collins: 0,
    oxford: 0,
    bnc: 0,
    frq: 0,
    exchange,
    source: "ecdict",
  };
}

const run = entry(
  "run",
  [
    "n. 跑, 赛跑, 奔跑, 奔跑的路程, 趋向, 流出, 运转时间, 连续",
    "vi. 跑, 奔跑, 跑步, 赛跑, 竞赛, 行驶, 运转, 进行, 蔓延",
    "vt. 使跑, 参赛, 追究, 驾驶, 开动, 管理, 经营, 使流出, 运行",
    "a. 熔化的, 融化的, 浇铸的",
    "run的过去式和过去分词",
    "[计] 运行",
  ],
  [
    "n. a score in baseball made by a runner touching all four bases safely",
    "n. (American football) a play in which a player attempts to carry the ball through or past the opposing team",
    "n. a regular trip",
    "n. the act of running; traveling on foot at a fast pace",
  ],
  "p:ran/i:running/d:run/0:run/1:d/3:runs/s:runs",
);

const bank = entry(
  "bank",
  ["n. 银行, 堤, 岸", "[医] 库"],
  [
    "n. sloping land (especially the slope beside a body of water)",
    "n. a long ridge or pile",
    "n. an arrangement of similar objects in a row or in tiers",
    "n. a supply or stock held in reserve for future use (especially in emergencies)",
  ],
  "s:banks/i:banking/d:banked/p:banked/3:banks",
);

const set = entry(
  "set",
  [
    "n. 日落, 同伙, 组合, 集合, 装置",
    "vt. 放, 安置, 放置, 设定, 使凝结, 点燃, 确定, 点缀, 使就位, 树立, 分配, 调整",
    "vi. 日落, 凝固, 定型, 搁住, 结果, 适合",
    "a. 决心的, 规定的, 故意的, 持久的, 固定的, 老套的, 准备好的",
    "[计] 设置; DOS内部命令:改变或显示分配给环境变量的值",
  ],
  [
    "n. a group of things of the same kind that belong together and are so used",
    "n. (mathematics) an abstract collection of numbers or symbols",
  ],
);

const get = entry(
  "get",
  [
    "vt. 得到, 获得, 变成, 使得, 收获, 接通, 抓住, 染上",
    "vi. 到达, 成为, 变得",
    "n. (网球等)救球, 生殖, 幼兽",
    "[计] 取得指令, 获取文件",
  ],
  [
    "n. a return on a shot that seemed impossible to reach and would normally have resulted in a point for the opponent",
    "v. come into the possession of something concrete or abstract",
    "v. cause to move; cause to be in a certain position or condition",
  ],
  "d:got/p:got/i:getting/3:gets",
);

const however = entry(
  "however",
  ["adv. 然而, 无论如何, 究竟怎样", "conj. 然而, 可是"],
  [
    "r. despite anything to the contrary (usually following a concession)",
    'r. by contrast; on the other hand; the second, however, took hours"',
    "r. to whatever degree or extent",
    "r. in whatever way or manner",
  ],
);

const make = entry(
  "make",
  [
    "vt. 制造, 安排, 创造, 构成, 使得, 产生, 造成, 整理, 布置, 引起, 到达, 进行",
    "vi. 开始, 前进, 增大, 被制造, 被处理",
    "n. 制造, 构造, 性情",
  ],
  ["v. engage in", "v. give certain properties to something"],
  "d:made/p:made/i:making/3:makes",
);

const ability = entry(
  "ability",
  ["n. 能力, 才干", "[经] 能力, 才能"],
  ["n. the quality of being able to perform; a quality that permits or facilitates achievement or accomplishment"],
  "s:abilities",
);

const aBit = entry("a bit", ["一点儿；有一点儿"], []);

const abode = entry(
  "abode",
  ["n. 住所, 住处", "abide的过去式和过去分词"],
  [
    "n any address at which you dwell more than temporarily",
    "n housing that someone is living in",
    "v dwell",
    "v put up with something or somebody unpleasant",
  ],
  "1:pd/0:abide/s:abodes",
);

const against = entry(
  "against",
  ["prep. 反对, 对着, 倚靠"],
  [
    "prep. Abreast; opposite to; facing; towards; as, against the",
    "mouth of a river; -- in this sense often preceded by over.",
    "prep. From an opposite direction so as to strike or come in",
    "contact with; in contact with; upon; as, hail beats against the roof.",
  ],
);

const cluttered = entry(
  "cluttered",
  [
    "v. 杂物, 零乱的东西<X>零乱<DDX>vt.( clutter的过去式和过去分词 ); 乱糟糟地堆满, 把…弄得很乱; （以…）塞满…",
  ],
  ["s. filled or scattered with a disorderly accumulation of objects or rubbish"],
  "0:clutter/1:dp/d:cluttered/p:cluttered",
);

const good = entry(
  "good",
  ["n. 善行, 好处, 利益", "a. 好的, 优良的, 上等的, 愉快的, 有益的, 好心的, 慈善的, 虔诚的"],
  ["n. benefit", "a. having desirable or positive qualities"],
  "t:best/r:better",
);

const ridge = entry(
  "ridge",
  ["n. 山脊, 岭"],
  ["n. a long narrow hilltop", "a long ridge or pile"],
);

const domainOnly = entry("AA", ["[医] 再生障碍性贫血"], []);

describe("buildEnglishSenseView", () => {
  it("groups run by POS and separates Computing without numbering glosses", () => {
    const view = buildEnglishSenseView(run);

    expect(view.mode).toBe("accordion");
    expect(view.groups.map((group) => group.kind)).toEqual([
      "pos",
      "pos",
      "pos",
      "specialist",
    ]);
    expect(view.groups.map((group) => group.pos ?? group.rawDomain)).toEqual([
      "noun",
      "verb",
      "adjective",
      "计",
    ]);
    expect(view.groups[1].clusters.map((cluster) => cluster.rawPos)).toEqual([
      "vi",
      "vt",
    ]);
    expect(view.groups[3].alsoUsedIn).toBe(true);
    expect(view.formNote).toEqual({ base: "run" });
    expect(view.flags).toContain("has-form-note");
  });

  it("keeps bank's medicine sense as a specialist row", () => {
    const view = buildEnglishSenseView(bank);

    expect(view.mode).toBe("grouped");
    expect(view.groups).toHaveLength(2);
    expect(view.groups[0].pos).toBe("noun");
    expect(view.groups[1].kind).toBe("specialist");
    expect(view.groups[1].domain).toBe("medicine");
    expect(view.groups[1].clusters[0].glosses).toEqual(["库"]);
    expect(view.definitions).toHaveLength(4);
  });

  it("combines vt and vi under one Verb group", () => {
    const view = buildEnglishSenseView(set);
    const verb = view.groups.find((group) => group.pos === "verb");

    expect(view.mode).toBe("accordion");
    expect(verb?.clusters).toHaveLength(2);
    expect(verb?.glossCount).toBe(18);
  });

  it("keeps definitions in a separate POS-tagged panel", () => {
    const view = buildEnglishSenseView(get);

    expect(view.groups.map((group) => group.pos ?? group.rawDomain)).toEqual([
      "verb",
      "noun",
      "计",
    ]);
    expect(view.definitions.map((definition) => definition.pos)).toEqual([
      "noun",
      "verb",
      "verb",
    ]);
  });

  it("uses grouped mode for however and accordion for make and good", () => {
    expect(buildEnglishSenseView(however).mode).toBe("grouped");
    expect(buildEnglishSenseView(make).mode).toBe("accordion");
    expect(buildEnglishSenseView(good).mode).toBe("accordion");
  });

  it("dedupes a specialist gloss that repeats a general meaning", () => {
    const view = buildEnglishSenseView(ability);
    const specialist = view.groups.find((group) => group.kind === "specialist");

    expect(view.groups[0].clusters[0].glosses).toEqual(["能力", "才干"]);
    expect(specialist?.clusters[0].glosses).toEqual(["才能"]);
    expect(specialist?.alsoUsedIn).toBeUndefined();
  });

  it("keeps a domain-only entry as a labelled plain group", () => {
    const view = buildEnglishSenseView(domainOnly);

    expect(view.mode).toBe("plain");
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0].kind).toBe("specialist");
    expect(view.groups[0].domain).toBe("medicine");
    expect(view.flags).toContain("domain-only");
  });

  it("renders a phrase with no POS as one plain group", () => {
    const view = buildEnglishSenseView(aBit);

    expect(view.mode).toBe("plain");
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0].kind).toBe("unclassified");
    expect(view.groups[0].clusters[0].glosses).toEqual([
      "一点儿",
      "有一点儿",
    ]);
    expect(view.flags).toContain("no-pos");
  });

  it("excludes a pure inflection note from meanings and links its base", () => {
    const view = buildEnglishSenseView(abode);

    expect(view.formNote).toEqual({ base: "abide" });
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0].clusters).toHaveLength(1);
    expect(view.groups[0].clusters[0].glosses).toEqual(["住所", "住处"]);
  });

  it("merges split WordNet definition fragments", () => {
    const view = buildEnglishSenseView(against);

    expect(view.definitions).toHaveLength(2);
    expect(view.definitions[0].text).toContain("mouth of a river");
    expect(view.definitions[1].text).toContain("contact with");
  });

  it("does not read a continuation that starts with 'a' as an adjective", () => {
    const view = buildEnglishSenseView(ridge);

    expect(view.definitions).toHaveLength(1);
    expect(view.definitions[0].pos).toBe("noun");
    expect(view.definitions[0].text).toContain("a long ridge or pile");
  });

  it("cleans malformed angle artifacts and inline POS crumbs", () => {
    const view = buildEnglishSenseView(cluttered);
    const glosses = view.groups.flatMap((group) =>
      group.clusters.flatMap((cluster) => cluster.glosses),
    );

    expect(glosses.some((gloss) => /[A-Z]{2,}/.test(gloss))).toBe(false);
    expect(glosses.some((gloss) => /\b(?:vt|vi)\./.test(gloss))).toBe(false);
    expect(view.formNote).toEqual({ base: "clutter" });
  });

  it("never returns an empty group without a note", () => {
    for (const fixture of [run, bank, set, get, however, make, ability, aBit, abode, against, cluttered, good]) {
      const view = buildEnglishSenseView(fixture);
      for (const group of view.groups) {
        expect(group.glossCount > 0 || group.alsoUsedIn).toBe(true);
      }
    }
  });
});

describe("chineseGlossCandidates", () => {
  it("returns only Han-only glosses, drama-free and in source order", () => {
    expect(chineseGlossCandidates(bank)).toEqual(["银行", "堤", "岸", "库"]);
    expect(chineseGlossCandidates(run)).toContain("跑");
    expect(chineseGlossCandidates(run)).not.toContain(
      "run的过去式和过去分词",
    );
  });
});

describe("defaultGroupIndex", () => {
  it("opens the largest non-specialist group, not the first source group", () => {
    expect(defaultGroupIndex(buildEnglishSenseView(run))).toBe(1); // Verb
    expect(defaultGroupIndex(buildEnglishSenseView(set))).toBe(1); // Verb
    expect(defaultGroupIndex(buildEnglishSenseView(get))).toBe(0); // Verb
    expect(defaultGroupIndex(buildEnglishSenseView(good))).toBe(1); // Adjective
  });

  it("returns no default for plain and grouped modes", () => {
    expect(defaultGroupIndex(buildEnglishSenseView(bank))).toBe(-1);
    expect(defaultGroupIndex(buildEnglishSenseView(aBit))).toBe(-1);
  });
});

describe("summarizeEnglishEntry", () => {
  it("shows the first POS and three glosses with a remainder count", () => {
    const summary = summarizeEnglishEntry(run);

    expect(summary.pos).toBe("noun");
    expect(summary.glosses).toEqual(["跑", "赛跑", "奔跑"]);
    expect(summary.remaining).toBe(5);
  });
});

describe("englishSenseCopyText", () => {
  it("keeps word, phonetic, POS headings, and source clusters", () => {
    const text = englishSenseCopyText(run, buildEnglishSenseView(run));

    expect(text.split("\n")[0]).toBe("run");
    expect(text).toContain("noun");
    expect(text).toContain("跑, 赛跑, 奔跑");
    expect(text).not.toContain("run的过去式和过去分词");
  });
});

describe("highlightParts", () => {
  it("marks the exact word and inflected forms", () => {
    const forms = ["run", "ran", "running"];

    expect(highlightParts("I run every morning.", forms)).toEqual([
      { text: "I ", match: false },
      { text: "run", match: true },
      { text: " every morning.", match: false },
    ]);
    expect(highlightParts("She is running.", forms)).toEqual([
      { text: "She is ", match: false },
      { text: "running", match: true },
      { text: ".", match: false },
    ]);
  });

  it("leaves text untouched when no form matches", () => {
    expect(highlightParts("Nothing here.", ["run"])).toEqual([
      { text: "Nothing here.", match: false },
    ]);
  });
});

describe("highlightExampleParts", () => {
  it("uses pack offsets instead of re-searching the sentence", () => {
    expect(
      highlightExampleParts(
        {
          text: "She ran home.",
          translation: "她跑回家了。",
          start: 4,
          end: 7,
        },
        [],
      ),
    ).toEqual([
      { text: "She ", match: false },
      { text: "ran", match: true },
      { text: " home.", match: false },
    ]);
  });

  it("falls back to a runtime search when offsets are missing or invalid", () => {
    expect(
      highlightExampleParts(
        { text: "I run daily.", translation: "我每天跑。" },
        ["run"],
      ),
    ).toEqual([
      { text: "I ", match: false },
      { text: "run", match: true },
      { text: " daily.", match: false },
    ]);
    expect(
      highlightExampleParts(
        { text: "I run daily.", translation: "我每天跑。", start: 99, end: 120 },
        ["run"],
      ),
    ).toEqual([
      { text: "I ", match: false },
      { text: "run", match: true },
      { text: " daily.", match: false },
    ]);
  });
});
