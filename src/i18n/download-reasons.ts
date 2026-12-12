import type { TFunction } from "i18next";
import type { DeferReason } from "../lib/network-policy";

/**
 * Human explanation for a deferred download. Every reason has its own message
 * so the UI never shows an unlabeled pause.
 */
export function deferReasonText(t: TFunction, reason: DeferReason): string {
  switch (reason) {
    case "offline":
      return String(t("packs.pendingReasonOffline"));
    case "metered":
      return String(t("packs.pendingReasonMetered"));
    case "saveData":
      return String(t("packs.pendingReasonSaveData"));
    case "unknown":
      return String(t("packs.pendingReasonUnknown"));
    case "userSkipped":
      return String(t("packs.pendingReasonUserSkipped"));
    case "quota":
      return String(t("packs.pendingReasonQuota"));
  }
}
