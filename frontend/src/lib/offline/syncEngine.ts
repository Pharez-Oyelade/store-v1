// OFFLINE SYNCHRONIZATION ENGINE & ID RECONCILIATION
import api from "@/lib/api";
import { queryClient } from "@/lib/react-query";
import {
  getPendingMutations,
  recoverStaleSyncingMutations,
  markMutationSyncing,
  markMutationFailed,
  removeMutation,
  getBlob,
  removeBlob,
  saveIdMapping,
  getAllIdMappings,
  removeLocalRecord,
} from "./outbox";
import { useNetworkStore, registerSyncTrigger } from "@/store/networkStore";
import { useAuthStore } from "@/store/authStore";
import toast from "react-hot-toast";

/**
 * Replace any tempId substrings inside an API endpoint URL (e.g. /suppliers/temp_supplier_123)
 */
function reconcileEndpoint(endpoint: string, idMap: Record<string, string>): string {
  let result = endpoint;
  for (const [tempId, serverId] of Object.entries(idMap)) {
    if (result.includes(tempId)) {
      result = result.split(tempId).join(serverId);
    }
  }
  return result;
}

function referencesFailedTempId(value: unknown, failedTempIds: Set<string>): boolean {
  if (failedTempIds.size === 0 || value == null) return false;
  if (typeof value === "string") {
    for (const id of failedTempIds) {
      if (value.includes(id)) return true;
    }
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => referencesFailedTempId(item, failedTempIds));
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some((v) =>
      referencesFailedTempId(v, failedTempIds)
    );
  }
  return false;
}

/**
 * Recursively scans an object and replaces any values that match a known tempId
 * with the reconciled serverId.
 */
function reconcilePayload(data: any, idMap: Record<string, string>): any {
  if (!data || typeof data !== "object") {
    if (typeof data === "string" && idMap[data]) {
      return idMap[data];
    }
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => reconcilePayload(item, idMap));
  }

  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(data)) {
    if (typeof val === "string" && idMap[val]) {
      result[key] = idMap[val];
    } else if (typeof val === "object" && val !== null) {
      result[key] = reconcilePayload(val, idMap);
    } else {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Execute synchronization for all pending outbox mutations.
 */
export async function syncPendingMutations(
  options: { forceRetry?: boolean } = {}
): Promise<void> {
  const store = useNetworkStore.getState();
  const currentVendorId = useAuthStore.getState().vendor?._id;

  if (store.isSyncing) return;
  if (!navigator.onLine) {
    store.setOnline(false);
    return;
  }

  store.setSyncing(true);
  store.setOnline(true);

  let syncedCount = 0;
  let failedCount = 0;

  try {
    // Recover any items left in "syncing" state from a previous tab close/crash
    await recoverStaleSyncingMutations();

    const pending = await getPendingMutations();
    if (pending.length === 0) {
      await store.refreshQueue();
      return;
    }

    const idMap = await getAllIdMappings();
    const failedTempIds = new Set<string>();

    for (const mutation of pending) {
      if (!navigator.onLine) {
        store.setOnline(false);
        break;
      }

      // Skip mutations belonging to another vendor workspace (cross-account safety guard)
      if (mutation.vendorId && currentVendorId && mutation.vendorId !== currentVendorId) {
        continue;
      }

      // Skip permanently failed items during automatic background loops unless explicitly forced
      if (!options.forceRetry && mutation.status === "failed" && (mutation.retryCount || 0) >= 3) {
        if (mutation.tempId) failedTempIds.add(mutation.tempId);
        continue;
      }

      // Dependency barrier: halt child mutations referencing a tempId whose parent create failed
      if (
        referencesFailedTempId(mutation.endpoint, failedTempIds) ||
        referencesFailedTempId(mutation.payload, failedTempIds)
      ) {
        continue;
      }

      await markMutationSyncing(mutation.id);
      await store.refreshQueue();

      try {
        // 1. Reconcile temporary IDs in BOTH endpoint URL and payload
        const preparedEndpoint = reconcileEndpoint(mutation.endpoint, idMap);
        const preparedPayload = reconcilePayload(mutation.payload, idMap);

        let response: any;

        // 2. Handle multipart file uploads if mutation includes offline blobs
        if (mutation.blobIds && mutation.blobIds.length > 0) {
          const formData = new FormData();

          for (const [key, value] of Object.entries(preparedPayload)) {
            if (typeof value === "object" && value !== null) {
              formData.append(key, JSON.stringify(value));
            } else if (value !== undefined && value !== null) {
              formData.append(key, String(value));
            }
          }

          for (const blobId of mutation.blobIds) {
            const blobRecord = await getBlob(blobId);
            if (blobRecord) {
              formData.append("images", blobRecord.blob, blobRecord.name);
            }
          }

          response = await api({
            url: preparedEndpoint,
            method: mutation.method,
            data: formData,
            headers: {
              "x-idempotency-key": mutation.id,
            },
          });
        } else {
          response = await api({
            url: preparedEndpoint,
            method: mutation.method,
            data: preparedPayload,
            headers: {
              "Content-Type": "application/json",
              "x-idempotency-key": mutation.id,
            },
          });
        }

        const createdId = response?._id || response?.data?._id;
        if (mutation.tempId && createdId) {
          await saveIdMapping(mutation.tempId, createdId);
          idMap[mutation.tempId] = createdId;
          await removeLocalRecord(mutation.tempId);
        }

        if (mutation.blobIds) {
          for (const blobId of mutation.blobIds) {
            await removeBlob(blobId);
          }
        }

        await removeMutation(mutation.id);
        syncedCount++;

        invalidateQueriesForEntity(mutation.entityType);
      } catch (err: any) {
        console.error(`[SyncEngine] Failed mutation ${mutation.id}:`, err);
        const errorMessage = err?.message || "Sync failed. Connection error.";

        if (mutation.tempId) failedTempIds.add(mutation.tempId);

        if (!navigator.onLine) {
          store.setOnline(false);
          await markMutationFailed(mutation.id, "Network connection lost during sync.");
          break;
        }

        if (err?.status === 401) {
          await markMutationFailed(mutation.id, "Session expired. Please log in to sync.");
          break;
        }

        await markMutationFailed(mutation.id, errorMessage);
        failedCount++;
      }
    }
  } finally {
    store.setSyncing(false);
    // Only record lastSyncAt when actual items synced (prevents false-positive "All synced" banner on every tab focus)
    if (syncedCount > 0) {
      store.setLastSyncAt(new Date());
    }
    await store.refreshQueue();

    if (syncedCount > 0) {
      toast.success(
        `Sync complete: ${syncedCount} offline change${syncedCount > 1 ? "s" : ""} saved to cloud!`,
        { id: "sync-complete", duration: 4000 }
      );
    }
    if (failedCount > 0) {
      toast.error(
        `${failedCount} item${failedCount > 1 ? "s" : ""} failed to sync. Review in Sync Center.`,
        { id: "sync-failed", duration: 5000 }
      );
    }
  }
}

function invalidateQueriesForEntity(entityType: string) {
  queryClient.invalidateQueries({ queryKey: ["vendor-badge-counts"] });
  switch (entityType) {
    case "demand":
      queryClient.invalidateQueries({ queryKey: ["custom-requests"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      break;
    case "order":
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      break;
    case "customer":
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      break;
    case "product":
      queryClient.invalidateQueries({ queryKey: ["products"] });
      break;
    case "invoice":
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["custom-requests"] });
      break;
    case "supplier":
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      break;
    default:
      queryClient.invalidateQueries();
  }
}

// Register trigger with the network store
registerSyncTrigger(syncPendingMutations);

/**
 * Initializes browser listeners for network transitions and page visibility.
 */
export function initOfflineSyncListeners(): () => void {
  if (typeof window === "undefined") return () => {};

  const handleOnline = () => {
    console.log("[SyncEngine] Network connection restored. Triggering sync...");
    useNetworkStore.getState().setOnline(true);
    syncPendingMutations();
  };

  const handleOffline = () => {
    console.log("[SyncEngine] Device went offline.");
    useNetworkStore.getState().setOnline(false);
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      syncPendingMutations();
    }
  };

  const handleFocus = () => {
    if (typeof navigator !== "undefined") {
      const isOnline = navigator.onLine;
      if (isOnline !== useNetworkStore.getState().isOnline) {
        useNetworkStore.getState().setOnline(isOnline);
        if (isOnline) {
          syncPendingMutations();
        }
      }
    }
  };

  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  window.addEventListener("focus", handleFocus);
  document.addEventListener("visibilitychange", handleVisibilityChange);

  // Poll navigator.onLine every 4 seconds to catch DevTools throttling changes
  const intervalId = setInterval(() => {
    if (typeof navigator !== "undefined") {
      const isOnline = navigator.onLine;
      if (isOnline !== useNetworkStore.getState().isOnline) {
        useNetworkStore.getState().setOnline(isOnline);
        if (isOnline) {
          syncPendingMutations();
        }
      }
    }
  }, 4000);

  // Initial check and queue refresh
  useNetworkStore.getState().setOnline(navigator.onLine);
  useNetworkStore.getState().refreshQueue();
  if (navigator.onLine) {
    syncPendingMutations();
  }

  return () => {
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
    window.removeEventListener("focus", handleFocus);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    clearInterval(intervalId);
  };
}
