// CENTRALIZED SESSION & OFFLINE CACHE TEARDOWN
import { queryClient } from "@/lib/react-query";
import { clearAllOfflineData } from "./db";
import { cancelPendingPersisterWrites } from "./queryPersister";
import { useAuthStore } from "@/store/authStore";
import { useNetworkStore } from "@/store/networkStore";

/**
 * Atomically clears all client-side user data across Zustand, TanStack Query,
 * pending IndexedDB debounce queues, all 5 IndexedDB stores, and Service Worker caches.
 * Prevents cross-account data leaks and offline ghost re-login on shared devices.
 */
export async function clearSessionState(): Promise<void> {
  // 1. Cancel any buffered 300ms query persister writes BEFORE clearing stores
  cancelPendingPersisterWrites();

  // 2. Clear Zustand auth state
  useAuthStore.getState().clearVendor();

  // 3. Clear TanStack Query in-memory cache
  queryClient.clear();

  // 4. Wipe all 5 IndexedDB stores (outbox, blobs, local_records, id_map, query_cache)
  await clearAllOfflineData();

  // 5. Reset network outbox UI counters
  try {
    await useNetworkStore.getState().refreshQueue();
  } catch {
    // ignore
  }

  // 6. Instruct Service Worker to purge any cached dashboard/admin HTML & RSC pages
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const target = navigator.serviceWorker.controller || registration?.active;
      target?.postMessage({ type: "CLEAR_USER_CACHES" });
    } catch {
      // ignore if SW not active
    }
  }
}
