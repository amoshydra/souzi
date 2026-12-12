import type { EnglishEntry, ExampleSentence } from "../types";

/**
 * Presentation model for English→Chinese entries.
 *
 * ECDICT stores meanings as source clusters such as `vi. 跑, 奔跑, 跑步` and
 * `[计] 运行`. Those are not validated senses: one line can mix synonyms and
 * distinct meanings. This module groups the existing clusters by part of
 * speech, separates specialist (domain-tagged) lines, and keeps the source
 * order. It never invents sense boundaries.
 */

export type PosKey =
  | "noun"
  | "verb"
  | "adjective"
  | "adverb"
  | "pronoun"
  | "preposition"
  | "conjunction"
  | "numeral"
  | "article"
  | "interjection"
  | "auxiliary"
  | "abbreviation"
  | "phrase"
  | "other";

export type DomainKey =
  | "computing"
  | "medicine"
  | "law"
  | "chemistry"
  | "economics"
  | "accounting"
  | "finance"
  | "engineering"
  | "electronics"
  | "architecture"
  | "sports"
  | "military"
  | "botany"
  | "anatomy"
  | "biology"
  | "name"
  | "place"
  | "other";

export type RegisterKey =
  | "british"
  | "american"
  | "informal"
  | "slang"
  | "formal"
  | "figurative"
  | "archaic"
  | "dialect"
  | "biblical";

export type SenseFlag =
  | "no-pos"
  | "no-definitions"
  | "domain-only"
  | "pos-mismatch"
  | "many-glosses"
  | "phrase"
  | "has-form-note";

export interface TranslationCluster {
  /** Cleaned source line without its POS/domain prefix. */
  text: string;
  /** Display units inside the line. Never rendered as numbered senses. */
  glosses: string[];
  pos?: PosKey;
  /** Keep the raw abbreviation so `vt.`/`vi.` transitivity is not lost. */
  rawPos?: string;
  domain?: DomainKey;
  rawDomain?: string;
  register: RegisterKey[];
  kind: "meaning" | "inflection-note";
  /** Set for pure inflection notes, for example "abide的过去式和过去分词". */
  baseWord?: string;
}

export interface DefinitionLine {
  text: string;
  pos?: PosKey;
}

export interface SenseGroup {
  kind: "pos" | "specialist" | "unclassified";
  pos?: PosKey;
  domain?: DomainKey;
  rawDomain?: string;
  clusters: TranslationCluster[];
  glossCount: number;
  /** A specialist group whose only glosses repeated general meanings. */
  alsoUsedIn?: boolean;
}

export interface EnglishSenseView {
  groups: SenseGroup[];
  definitions: DefinitionLine[];
  /** Definitions whose POS has no matching Chinese group. */
  unmatchedDefinitions: DefinitionLine[];
  mode: "plain" | "grouped" | "accordion";
  flags: SenseFlag[];
  formNote?: { base: string };
  glossCount: number;
}

const POS_MAP: Record<string, PosKey> = {
  n: "noun",
  v: "verb",
  vt: "verb",
  vi: "verb",
  a: "adjective",
  ad: "adverb",
  adv: "adverb",
  adj: "adjective",
  prep: "preposition",
  conj: "conjunction",
  pron: "pronoun",
  num: "numeral",
  art: "article",
  int: "interjection",
  interj: "interjection",
  aux: "auxiliary",
  abbr: "abbreviation",
  pl: "noun",
  vbl: "verb",
  phr: "phrase",
  pref: "other",
  un: "other",
  quant: "other",
  comb: "other",
  na: "other",
};

/** WordNet definition prefixes, including `r.` for adverb and `s.` for satellite. */
const DEFINITION_POS_MAP: Record<string, PosKey> = {
  ...POS_MAP,
  r: "adverb",
  s: "adjective",
};

const DOMAIN_MAP: Record<string, DomainKey> = {
  计: "computing",
  医: "medicine",
  经: "economics",
  会计: "accounting",
  财: "finance",
  化: "chemistry",
  法: "law",
  机: "engineering",
  电: "electronics",
  建: "architecture",
  体: "sports",
  军: "military",
  植: "botany",
  脊椎: "anatomy",
  生态: "biology",
  人名: "name",
  地名: "place",
};

const REGISTER_MAP: Record<string, RegisterKey[]> = {
  英: ["british"],
  主英: ["british"],
  美: ["american"],
  主美: ["american"],
  英口: ["british", "informal"],
  美俚: ["american", "slang"],
  口: ["informal"],
  俚: ["slang"],
  古: ["archaic"],
  方: ["dialect"],
  书: ["formal"],
  比: ["figurative"],
  圣经: ["biblical"],
};

const POS_PREFIX = /^([A-Za-z]{1,5})\.\s*/;
const DOMAIN_PREFIX = /^\[([^\]]{1,6})\]\s*/;
const BRACKET_TAG = /【([^】]{1,6})】/g;
const ANGLE_TAG = /<([^<>]{1,6})>/g;
const INFLECTION_NOTE =
  /^(.+?)的(过去式和过去分词|过去式|过去分词|现在分词|复数形式|复数|第三人称单数|比较级|最高级)(?:形式)?$/;
const PAREN_INFLECTION =
  /[（(]\s*([^（）()]{1,40}?)的(过去式和过去分词|过去式|过去分词|现在分词|复数形式|复数|第三人称单数|比较级|最高级)(?:形式)?\s*[）)]/g;

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function cleanText(value: string): string {
  return collapse(
    value
      .replace(/^>\s?/gm, "")
      .replace(/^["“”]+|["“”]+$/g, "")
      .replace(/[;；,，:：]+$/g, "")
      .replace(/\s+([;；,，:：])/g, "$1"),
  );
}

function normalizeGloss(value: string): string {
  return cleanText(value)
    .replace(/[.。]+$/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function splitGlosses(value: string): string[] {
  const pieces: string[] = [];
  let current = "";
  let depth = 0;

  for (const char of value) {
    if ("([（【".includes(char)) depth += 1;
    else if (")]）】".includes(char)) depth = Math.max(0, depth - 1);

    if (depth === 0 && /[,，;；]/.test(char)) {
      pieces.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  pieces.push(current);

  const seen = new Set<string>();
  const glosses: string[] = [];
  for (const piece of pieces) {
    const gloss = cleanText(piece);
    if (!gloss) continue;
    const key = normalizeGloss(gloss);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    glosses.push(gloss);
  }
  return glosses;
}

function stripTags(value: string): {
  text: string;
  register: RegisterKey[];
  domain?: DomainKey;
  rawDomain?: string;
} {
  const register = new Set<RegisterKey>();

  const applyTag = (tag: string): string => {
    const trimmed = tag.trim();
    if (REGISTER_MAP[trimmed]) {
      for (const item of REGISTER_MAP[trimmed]) register.add(item);
    }
    // Unknown angle/bracket tags are upstream artifacts (`<X>`, `<DDX>`),
    // not usage labels. Drop them instead of showing the raw letters.
    return "";
  };

  // Raw ECDICT uses <英>; the loader converts those to 【英】.
  let text = value.replace(ANGLE_TAG, (_match, tag: string) => applyTag(tag));
  text = text.replace(BRACKET_TAG, (_match, tag: string) => applyTag(tag));
  return { text, register: [...register] };
}

function parseDomainPrefix(value: string): {
  text: string;
  domain?: DomainKey;
  rawDomain?: string;
} {
  const match = value.match(DOMAIN_PREFIX);
  if (!match) return { text: value };
  const raw = match[1].trim();
  return {
    text: value.slice(match[0].length),
    domain: DOMAIN_MAP[raw] ?? "other",
    rawDomain: raw,
  };
}

function parsePosPrefix(value: string): {
  text: string;
  pos?: PosKey;
  rawPos?: string;
} {
  const match = value.match(POS_PREFIX);
  if (!match) return { text: value };
  const raw = match[1].toLowerCase();
  const pos = POS_MAP[raw];
  if (!pos) return { text: value };
  return { text: value.slice(match[0].length), pos, rawPos: raw };
}

/**
 * Remove a parenthetical inflection note and report it.
 * `成年人（adult的复数形式）` keeps `成年人` and reports `adult`.
 */
function extractParenNote(value: string): { text: string; base?: string } {
  let base: string | undefined;
  const text = value.replace(PAREN_INFLECTION, (_match, word: string) => {
    base = cleanText(word);
    return " ";
  });
  return { text, base };
}

/** Remove inline POS crumbs such as `... 零乱 vt. ; ...`. */
function stripInlinePos(value: string): string {
  return value
    .replace(
      /(^|[\s;；,，])(?:vt|vi|v|n|a|ad|adv)\.\s*/g,
      (_match, lead: string) => (lead === " " ? " " : lead),
    )
    .replace(
      /([\u3400-\u9fff])\s*(?:vt|vi|v|n|a|ad|adv)\.\s*/g,
      (_match, lead: string) => lead,
    );
}

function parseTranslationLine(line: string): TranslationCluster {
  const domain = parseDomainPrefix(collapse(line));
  const pos = parsePosPrefix(domain.text);
  const tagged = stripTags(pos.text);

  // A pure inflection note has no content after the note is removed.
  const pure = tagged.text.trim().match(INFLECTION_NOTE);
  if (pure) {
    return {
      text: "",
      glosses: [],
      kind: "inflection-note",
      baseWord: cleanText(pure[1]),
      register: tagged.register,
      domain: domain.domain,
      rawDomain: domain.rawDomain,
    };
  }

  const paren = extractParenNote(stripInlinePos(tagged.text));
  const text = cleanText(paren.text);
  const glosses = splitGlosses(text);

  return {
    text,
    glosses,
    pos: pos.pos,
    rawPos: pos.rawPos,
    domain: domain.domain,
    rawDomain: domain.rawDomain,
    register: tagged.register,
    kind: glosses.length > 0 ? "meaning" : "inflection-note",
    baseWord: paren.base,
  };
}

function parseDefinitionLine(line: string): DefinitionLine {
  const text = cleanText(collapse(line).replace(/^>\s?/, ""));
  if (!text) return { text: "" };

  const match = text.match(/^([A-Za-z]{1,4})(\.)?\s+(.*)$/);
  if (match) {
    const raw = match[1].toLowerCase();
    const pos = DEFINITION_POS_MAP[raw];
    // WordNet sometimes drops the dot for noun/verb/satellite/adverb, but a
    // bare `a ` at the start of a continuation ("a long ridge") is an article,
    // not an adjective prefix.
    const dotOptional = raw === "n" || raw === "v" || raw === "s" || raw === "r";
    if (pos && (match[2] || dotOptional)) {
      return { pos, text: match[3].trim() };
    }
  }
  return { text };
}

function buildDefinitions(lines: string[]): DefinitionLine[] {
  const merged: DefinitionLine[] = [];

  for (const line of lines) {
    const parsed = parseDefinitionLine(line);
    if (!parsed.text) continue;
    if (!parsed.pos && merged.length > 0) {
      // A long WordNet definition was split across lines: join the fragment.
      merged[merged.length - 1].text = cleanText(
        `${merged[merged.length - 1].text} ${parsed.text}`,
      );
      continue;
    }
    merged.push(parsed);
  }

  const seen = new Set<string>();
  return merged.filter((definition) => {
    const key = normalizeGloss(definition.text);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function groupKey(group: SenseGroup): string {
  if (group.kind === "specialist") return `specialist:${group.rawDomain ?? group.domain ?? "other"}`;
  if (group.kind === "unclassified") return "unclassified";
  return `pos:${group.pos ?? "other"}`;
}

export function buildEnglishSenseView(entry: EnglishEntry): EnglishSenseView {
  const parsed = entry.translations.map(parseTranslationLine);
  const notes = parsed.filter((cluster) => cluster.kind === "inflection-note");
  const meanings = parsed.filter((cluster) => cluster.kind === "meaning");

  const posGroups = new Map<PosKey, SenseGroup>();
  const specialistGroups = new Map<string, SenseGroup>();
  let unclassified: SenseGroup | undefined;

  for (const cluster of meanings) {
    if (cluster.domain) {
      const group: SenseGroup = specialistGroups.get(
        cluster.rawDomain ?? cluster.domain,
      ) ?? {
        kind: "specialist",
        domain: cluster.domain,
        rawDomain: cluster.rawDomain,
        clusters: [],
        glossCount: 0,
      };
      group.clusters.push(cluster);
      specialistGroups.set(cluster.rawDomain ?? cluster.domain, group);
      continue;
    }

    if (!cluster.pos) {
      unclassified ??= {
        kind: "unclassified",
        clusters: [],
        glossCount: 0,
      };
      unclassified.clusters.push(cluster);
      continue;
    }

    const group: SenseGroup = posGroups.get(cluster.pos) ?? {
      kind: "pos",
      pos: cluster.pos,
      clusters: [],
      glossCount: 0,
    };
    group.clusters.push(cluster);
    posGroups.set(cluster.pos, group);
  }

  const orderedMeanings = [...posGroups.values()];
  if (unclassified) orderedMeanings.push(unclassified);

  // Domain lines often repeat a gloss that is already in the general list:
  // `ability` has 能力 in both the noun and [经] lines. Drop the repeat but
  // keep the domain label when it carries usage information (`run` → Computing).
  const generalGlosses = new Set<string>();
  for (const group of orderedMeanings) {
    for (const cluster of group.clusters) {
      for (const gloss of cluster.glosses) generalGlosses.add(normalizeGloss(gloss));
    }
  }

  const orderedSpecialists = [...specialistGroups.values()];
  for (const group of orderedSpecialists) {
    const nextClusters: TranslationCluster[] = [];
    for (const cluster of group.clusters) {
      const glosses = cluster.glosses.filter(
        (gloss) => !generalGlosses.has(normalizeGloss(gloss)),
      );
      if (glosses.length === 0) continue;
      nextClusters.push({ ...cluster, glosses, text: glosses.join(", ") });
    }
    group.clusters = nextClusters;
    if (nextClusters.length === 0) group.alsoUsedIn = true;
  }

  const groups =
    orderedMeanings.length > 0
      ? [...orderedMeanings, ...orderedSpecialists]
      : orderedSpecialists;

  for (const group of groups) {
    group.glossCount = group.clusters.reduce(
      (total, cluster) => total + cluster.glosses.length,
      0,
    );
  }

  const meaningGroups = groupKindFilter(groups, "specialist", true);
  const displayGroups =
    meaningGroups.length > 0 ? meaningGroups : groupKindFilter(groups, "specialist", false);
  const totalGlosses = displayGroups.reduce(
    (total, group) => total + group.glossCount,
    0,
  );
  const hasSpecialist =
    meaningGroups.length > 0 && groups.some((group) => group.kind === "specialist");
  const hasRegister = groups.some((group) =>
    group.clusters.some((cluster) => cluster.register.length > 0),
  );

  let mode: EnglishSenseView["mode"];
  if (
    displayGroups.length <= 1 &&
    totalGlosses <= 4 &&
    !hasSpecialist &&
    !hasRegister
  ) {
    mode = "plain";
  } else if (displayGroups.length <= 2 && totalGlosses <= 8) {
    mode = "grouped";
  } else {
    mode = "accordion";
  }

  const definitions = buildDefinitions(entry.definitions);
  const translationPos = new Set(
    groups
      .filter((group) => group.kind === "pos" && group.pos)
      .map((group) => group.pos),
  );
  const unmatchedDefinitions =
    translationPos.size > 0
      ? definitions.filter(
          (definition) => definition.pos && !translationPos.has(definition.pos),
        )
      : [];

  const flags: SenseFlag[] = [];
  if (!groups.some((group) => group.kind === "pos")) flags.push("no-pos");
  if (definitions.length === 0) flags.push("no-definitions");
  if (meaningGroups.length === 0 && orderedSpecialists.length > 0) {
    flags.push("domain-only");
  }
  if (
    translationPos.size > 0 &&
    definitions.some((definition) => definition.pos) &&
    unmatchedDefinitions.length > 0
  ) {
    flags.push("pos-mismatch");
  }
  if (totalGlosses >= 10) flags.push("many-glosses");
  if (entry.word.includes(" ") && translationPos.size === 0) flags.push("phrase");
  if (notes.length > 0) flags.push("has-form-note");

  const formNote =
    notes.find((note) => note.baseWord)?.baseWord ??
    parsed.find((cluster) => cluster.baseWord)?.baseWord;

  return {
    groups,
    definitions,
    unmatchedDefinitions,
    mode,
    flags,
    formNote: formNote ? { base: formNote } : undefined,
    glossCount: totalGlosses,
  };
}

function groupKindFilter(
  groups: SenseGroup[],
  kind: SenseGroup["kind"],
  exclude: boolean,
): SenseGroup[] {
  return groups.filter((group) => (group.kind === kind) !== exclude);
}

/**
 * Index of the group to open in accordion mode.
 *
 * Open the non-specialist group with the most glosses. Source order is not
 * frequency order, so opening the first group would hide the verb meanings of
 * `run`; the largest group is a data-driven default, not a claim about which
 * meaning is most common.
 */
export function defaultGroupIndex(view: EnglishSenseView): number {
  if (view.mode !== "accordion" || view.groups.length === 0) return -1;

  const candidates = view.groups
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => group.kind !== "specialist");
  const pool =
    candidates.length > 0
      ? candidates
      : view.groups.map((group, index) => ({ group, index }));

  let best = pool[0];
  for (const item of pool) {
    if (item.group.glossCount > best.group.glossCount) best = item;
  }
  return best.index;
}

const HAN_GLOSS = /^[\u3400-\u9fff]{1,8}$/;

/**
 * Chinese glosses that can act as cross-links into the Chinese dictionary.
 * The caller still checks that each one exists before rendering a link.
 */
export function chineseGlossCandidates(
  entry: EnglishEntry,
  limit = 12,
): string[] {
  const view = buildEnglishSenseView(entry);
  const seen = new Set<string>();

  for (const group of view.groups) {
    for (const cluster of group.clusters) {
      for (const gloss of cluster.glosses) {
        if (!HAN_GLOSS.test(gloss)) continue;
        seen.add(gloss);
        if (seen.size >= limit) return [...seen];
      }
    }
  }

  return [...seen];
}

/** A compact search-result preview: first POS plus the first glosses. */
export function summarizeEnglishEntry(entry: EnglishEntry): {
  pos?: PosKey;
  domain?: DomainKey;
  rawDomain?: string;
  glosses: string[];
  remaining: number;
} {
  const view = buildEnglishSenseView(entry);
  const group = view.groups[0];
  const glosses = group
    ? group.clusters.flatMap((cluster) => cluster.glosses)
    : entry.translations.flatMap((line) => splitGlosses(line));
  const visible = glosses.slice(0, 3);
  return {
    pos: group?.pos,
    domain: group?.domain,
    rawDomain: group?.rawDomain,
    glosses: visible,
    remaining: Math.max(0, glosses.length - visible.length),
  };
}

/** Copy text keeps the source clusters and skips duplicate/form-only lines. */
export function englishSenseCopyText(
  entry: EnglishEntry,
  view: EnglishSenseView,
): string {
  const lines = [
    `${entry.word}${entry.phonetic ? ` /${entry.phonetic}/` : ""}`,
  ];

  for (const group of view.groups) {
    const heading =
      group.kind === "specialist"
        ? group.rawDomain ?? group.domain ?? ""
        : group.pos ?? "other";
    if (heading) lines.push(heading);
    for (const cluster of group.clusters) {
      if (cluster.glosses.length > 0) lines.push(cluster.glosses.join(", "));
    }
  }

  if (
    view.formNote &&
    view.formNote.base.toLowerCase() !== entry.word.toLowerCase()
  ) {
    lines.push(`form of ${view.formNote.base}`);
  }
  return lines.join("\n");
}

/** Split example text into highlighted and plain runs for the target word. */
export function highlightParts(
  text: string,
  forms: string[],
): Array<{ text: string; match: boolean }> {
  const unique = [...new Set(forms.map((form) => form.trim()))]
    .filter((form) => form.length > 1)
    .sort((a, b) => b.length - a.length);
  if (unique.length === 0) return [{ text, match: false }];

  const escaped = unique.map((form) =>
    form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const pattern = new RegExp(`\\b(?:${escaped.join("|")})\\b`, "gi");
  const parts: Array<{ text: string; match: boolean }> = [];
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, index), match: false });
    }
    parts.push({ text: match[0], match: true });
    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), match: false });
  }
  return parts;
}

/**
 * Prefer the pack's stored target offsets; fall back to a safe runtime search
 * for old packs that do not carry them.
 */
export function highlightExampleParts(
  example: ExampleSentence,
  forms: string[],
): Array<{ text: string; match: boolean }> {
  const { text, start, end } = example;
  if (
    typeof start === "number" &&
    typeof end === "number" &&
    start >= 0 &&
    end > start &&
    end <= text.length
  ) {
    return [
      ...(start > 0 ? [{ text: text.slice(0, start), match: false }] : []),
      { text: text.slice(start, end), match: true },
      ...(end < text.length ? [{ text: text.slice(end), match: false }] : []),
    ];
  }
  return highlightParts(text, forms);
}

/** Exposed for tests and for the future override pack. */
export function posFromAbbreviation(value: string): PosKey | undefined {
  return POS_MAP[value.toLowerCase()];
}

export function domainFromTag(value: string): DomainKey | undefined {
  return DOMAIN_MAP[value];
}

export function groupId(group: SenseGroup): string {
  return groupKey(group);
}
