import { useCallback, useEffect, useRef, useState } from "react";
import {
  canAutoDownload,
  clearPendingPack,
  deferReason,
  markPackDeferred,
  readDownloadPolicy,
  readNetworkSnapshot,
  readPendingPacks,
  subscribeToNetwork,
  writeDownloadPolicy,
  type DeferReason,
  type DownloadPolicy,
  type NetworkSnapshot,
  type PackId,
  type PendingPack,
} from "../lib/network-policy";

export type InstallOutcome = {
  started: boolean;
  reason: DeferReason | null;
};

export type PackPolicy = {
  network: NetworkSnapshot;
  policy: DownloadPolicy;
  pending: PendingPack[];
  /** A user tap may start a download on the current connection. */
  allowedNow: boolean;
  /** Background downloads may start: the user opted in and the link is free. */
  autoAllowed: boolean;
  /** Why a user-initiated download would wait, or null. */
  reasonNow: DeferReason | null;
  isPending: (id: PackId) => boolean;
  setWifiOnly: (value: boolean) => void;
  setAutoDownloadOnWifi: (value: boolean) => void;
  /**
   * Gate an install button through the policy. When the connection is
   * constrained this records the deferred intent and does not fetch anything.
   */
  requestInstall: (
    id: PackId,
    install: () => Promise<void>,
  ) => Promise<InstallOutcome>;
  /** Forget a saved download (the user dismissed the reminder). */
  dismiss: (id: PackId) => void;
};

export function usePackPolicy(): PackPolicy {
  const [network, setNetwork] = useState<NetworkSnapshot>(() =>
    readNetworkSnapshot(),
  );
  const [policy, setPolicy] = useState<DownloadPolicy>(() => readDownloadPolicy());
  const [pending, setPending] = useState<PendingPack[]>(() =>
    readPendingPacks(),
  );
  const policyRef = useRef(policy);

  useEffect(() => {
    policyRef.current = policy;
  }, [policy]);

  useEffect(
    () => subscribeToNetwork(() => setNetwork(readNetworkSnapshot())),
    [],
  );

  const applyPolicy = useCallback((next: DownloadPolicy) => {
    policyRef.current = next;
    setPolicy(next);
    writeDownloadPolicy(next);
  }, []);

  const setWifiOnly = useCallback(
    (value: boolean) => {
      applyPolicy({ ...policyRef.current, wifiOnly: value });
    },
    [applyPolicy],
  );

  const setAutoDownloadOnWifi = useCallback(
    (value: boolean) => {
      applyPolicy({ ...policyRef.current, autoDownloadOnWifi: value });
    },
    [applyPolicy],
  );

  const requestInstall = useCallback(
    async (
      id: PackId,
      install: () => Promise<void>,
    ): Promise<InstallOutcome> => {
      // Read the live connection instead of the last render's snapshot so a
      // tap landing right after a network change cannot slip through.
      const snapshot = readNetworkSnapshot();
      const reason = deferReason(snapshot, policyRef.current, {
        userInitiated: true,
      });
      if (reason) {
        setPending(markPackDeferred(id, reason));
        return { started: false, reason };
      }
      setPending(clearPendingPack(id));
      await install();
      return { started: true, reason: null };
    },
    [],
  );

  const dismiss = useCallback((id: PackId) => {
    setPending(clearPendingPack(id));
  }, []);

  const isPending = useCallback(
    (id: PackId) => pending.some((entry) => entry.id === id),
    [pending],
  );

  const reasonNow = deferReason(network, policy, { userInitiated: true });

  return {
    network,
    policy,
    pending,
    allowedNow: reasonNow === null,
    autoAllowed: canAutoDownload(network, policy),
    reasonNow,
    isPending,
    setWifiOnly,
    setAutoDownloadOnWifi,
    requestInstall,
    dismiss,
  };
}
