import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import type { EnglishEntry } from "../types";
import {
  defaultGroupIndex,
  type DefinitionLine,
  type EnglishSenseView,
  type PosKey,
  type RegisterKey,
  type SenseGroup,
  type TranslationCluster,
} from "../lib/english-senses";

function groupKey(group: SenseGroup, index: number): string {
  return `${group.kind}-${group.pos ?? group.rawDomain ?? group.domain ?? "other"}-${index}`;
}

export function EnglishSensePanel({
  entry,
  view,
  onOpenWord,
  onOpenSimp,
  chineseLinks = [],
}: {
  entry: EnglishEntry;
  view: EnglishSenseView;
  onOpenWord: (word: string) => void;
  onOpenSimp?: (word: string) => void;
  chineseLinks?: string[];
}) {
  const { t } = useTranslation();
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => {
    const index = defaultGroupIndex(view);
    if (index < 0) return new Set();
    return new Set([groupKey(view.groups[index], index)]);
  });
  const [expandedClusters, setExpandedClusters] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedClusterLists, setExpandedClusterLists] = useState<Set<string>>(
    () => new Set(),
  );

  const posLabel = (pos: PosKey | undefined): string =>
    pos ? t(`entry.senses.pos.${pos}`) : t("entry.senses.other");

  const domainLabel = (group: SenseGroup): string => {
    if (group.domain && group.domain !== "other") {
      return t(`entry.senses.domain.${group.domain}`);
    }
    return group.rawDomain ?? t("entry.senses.specialist");
  };

  const registerLabel = (register: RegisterKey): string =>
    t(`entry.senses.register.${register}`);

  const toggleGroup = (key: string) => {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const jumpToGroup = (index: number) => {
    const key = groupKey(view.groups[index], index);
    setExpandedGroups((current) => new Set(current).add(key));
    window.requestAnimationFrame(() => {
      document
        .getElementById(`${entry.id}-sense-toggle-${index}`)
        ?.focus({ preventScroll: true });
      document
        .getElementById(`${entry.id}-sense-group-${index}`)
        ?.scrollIntoView({ block: "nearest" });
    });
  };

  const renderGlosses = (
    cluster: TranslationCluster,
    key: string,
    limit: number | null,
  ) => {
    const expanded = expandedClusters.has(key);
    const visible =
      limit === null || expanded
        ? cluster.glosses
        : cluster.glosses.slice(0, limit);
    const remaining = cluster.glosses.length - visible.length;

    return (
      <p className="sense-gloss" lang="zh-Hans">
        {visible.join(", ")}
        {remaining > 0 && (
          <>
            {" "}
            <button
              type="button"
              className="sense-more"
              onClick={() =>
                setExpandedClusters((current) => new Set(current).add(key))
              }
            >
              {t("entry.senses.showMore", { count: remaining })}
            </button>
          </>
        )}
      </p>
    );
  };

  const renderClusters = (
    group: SenseGroup,
    groupIndex: number,
    limit: number | null,
  ) => {
    const listKey = groupKey(group, groupIndex);
    const showAllClusters = expandedClusterLists.has(listKey);
    const clusters =
      limit === null || showAllClusters
        ? group.clusters
        : group.clusters.slice(0, limit);
    const hiddenClusters = group.clusters.length - clusters.length;

    return (
      <>
        {clusters.map((cluster, clusterIndex) => {
          const key = `${entry.id}-${groupIndex}-${clusterIndex}`;
          const rawPos = cluster.rawPos;
          const posNote =
            rawPos === "vt"
              ? t("entry.senses.transitive")
              : rawPos === "vi"
                ? t("entry.senses.intransitive")
                : rawPos === "vbl"
                  ? t("entry.senses.pos.verb")
                  : null;
          return (
            <div className="sense-cluster" key={key}>
              {posNote && <span className="sense-pos">{posNote}</span>}
              {cluster.register.length > 0 && (
                <span className="sense-register">
                  {cluster.register.map(registerLabel).join(" · ")}
                </span>
              )}
              {cluster.glosses.length > 0
                ? renderGlosses(cluster, key, limit === null ? null : 5)
                : null}
            </div>
          );
        })}
        {hiddenClusters > 0 && (
          <button
            type="button"
            className="sense-more"
            onClick={() =>
              setExpandedClusterLists((current) => new Set(current).add(listKey))
            }
          >
            {t("entry.senses.showMore", { count: hiddenClusters })}
          </button>
        )}
      </>
    );
  };

  const renderDefinitions = (definitions: DefinitionLine[], lang: "en") => {
    let previousPos: PosKey | undefined;
    return (
      <ul className="sense-definition-list">
        {definitions.map((definition, index) => {
          const showPos = definition.pos && definition.pos !== previousPos;
          previousPos = definition.pos;
          return (
            <li key={`${definition.text}-${index}`}>
              {showPos && (
                <>
                  <span className="definition-pos">
                    {posLabel(definition.pos)}
                  </span>{" "}
                </>
              )}
              <span lang={lang}>{definition.text}</span>
            </li>
          );
        })}
      </ul>
    );
  };

  const unmatched = new Set(view.unmatchedDefinitions);
  const matchedDefinitions = view.definitions.filter(
    (definition) => !unmatched.has(definition),
  );
  const formBase = view.formNote?.base;

  return (
    <>
      <section
        className="panel sense-panel"
        aria-labelledby={`${entry.id}-meanings-heading`}
      >
        <h2 className="panel-kicker" id={`${entry.id}-meanings-heading`}>
          {t("entry.senses.meanings")}
        </h2>

        {view.groups.length === 0 && formBase ? (
          <p className="sense-note">
            {t("entry.senses.formOfLabel")}{" "}
            <button
              type="button"
              className="sense-word-link"
              onClick={() => onOpenWord(formBase)}
            >
              {formBase}
            </button>
          </p>
        ) : view.groups.length === 0 ? (
          <p className="muted">{t("entry.noMeaning")}</p>
        ) : (
          <>
            {view.mode === "accordion" && view.groups.length > 1 && (
              <div
                className="sense-jump"
                role="group"
                aria-label={t("entry.senses.jumpTo")}
              >
                {view.groups.map((group, index) => (
                  <button
                    type="button"
                    className="form-chip form-chip-button"
                    key={groupKey(group, index)}
                    onClick={() => jumpToGroup(index)}
                  >
                    {group.kind === "specialist"
                      ? domainLabel(group)
                      : group.kind === "unclassified"
                        ? t("entry.senses.other")
                        : posLabel(group.pos)}
                  </button>
                ))}
              </div>
            )}

            <div className="sense-groups">
              {view.groups.map((group, index) => {
                const key = groupKey(group, index);
                const expanded =
                  view.mode !== "accordion" || expandedGroups.has(key);
                const heading =
                  group.kind === "specialist"
                    ? `${t("entry.senses.specialist")} · ${domainLabel(group)}`
                    : group.kind === "unclassified"
                      ? t("entry.senses.other")
                      : posLabel(group.pos);
                const count =
                  group.glossCount > 0
                    ? t("entry.senses.meaningCount", {
                        count: group.glossCount,
                      })
                    : null;

                return (
                  <div
                    className={`sense-group sense-group-${group.kind}`}
                    id={`${entry.id}-sense-group-${index}`}
                    key={key}
                  >
                    {view.mode === "plain" ? (
                      group.kind === "specialist" || group.pos ? (
                        <p className="sense-pos-label">{heading}</p>
                      ) : null
                    ) : view.mode === "accordion" ? (
                      <h3 className="sense-heading">
                        <button
                          type="button"
                          className="sense-toggle"
                          id={`${entry.id}-sense-toggle-${index}`}
                          aria-expanded={expanded}
                          aria-controls={`${entry.id}-sense-body-${index}`}
                          onClick={() => toggleGroup(key)}
                        >
                          <span className="sense-heading-label">{heading}</span>
                          {count && <span className="sense-count">{count}</span>}
                          <ChevronDown
                            className={`sense-chevron ${
                              expanded ? "sense-chevron-open" : ""
                            }`}
                            size={18}
                            aria-hidden="true"
                          />
                        </button>
                      </h3>
                    ) : (
                      <h3 className="sense-heading">
                        <span className="sense-heading-label">{heading}</span>
                        {count && <span className="sense-count">{count}</span>}
                      </h3>
                    )}

                    <div
                      id={`${entry.id}-sense-body-${index}`}
                      className="sense-body"
                      hidden={!expanded}
                    >
                      {group.alsoUsedIn ? (
                        <p className="sense-note">
                          {t("entry.senses.alsoUsedIn", {
                            domain: domainLabel(group),
                          })}
                        </p>
                      ) : (
                        renderClusters(
                          group,
                          index,
                          view.mode === "accordion" ? 2 : null,
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {chineseLinks.length > 0 && onOpenSimp && (
          <div className="sense-crosslinks">
            <p className="sense-crosslinks-label">
              {t("entry.senses.chineseEntries")}
            </p>
            <div className="form-chips">
              {chineseLinks.map((link) => (
                <button
                  type="button"
                  className="form-chip form-chip-button"
                  key={link}
                  lang="zh-Hans"
                  onClick={() => onOpenSimp(link)}
                >
                  {link}
                </button>
              ))}
            </div>
          </div>
        )}

        {view.groups.length > 0 &&
          formBase &&
          formBase.toLowerCase() !== entry.word.toLowerCase() && (
            <p className="sense-note">
              {t("entry.senses.formOfLabel")}{" "}
              <button
                type="button"
                className="sense-word-link"
                onClick={() => onOpenWord(formBase)}
              >
                {formBase}
              </button>
            </p>
          )}
      </section>

      {view.definitions.length > 0 && (
        <section
          className="panel english-definition-panel"
          aria-labelledby={`${entry.id}-definitions-heading`}
        >
          <h2
            className="panel-kicker"
            id={`${entry.id}-definitions-heading`}
          >
            {t("entry.senses.englishDefinitions")}
          </h2>

          <p className="sense-note">{t("entry.senses.definitionsNote")}</p>
          {matchedDefinitions.length > 0 &&
            renderDefinitions(matchedDefinitions, "en")}
          {view.unmatchedDefinitions.length > 0 && (
            <>
              <h3 className="sense-subheading">
                {t("entry.senses.moreDefinitions")}
              </h3>
              {renderDefinitions(view.unmatchedDefinitions, "en")}
            </>
          )}
        </section>
      )}
    </>
  );
}
