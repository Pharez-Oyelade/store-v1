// HOOK FOR HANDLING SEAMLESS OFFLINE-FIRST MUTATIONS
import { useNetworkStore } from "@/store/networkStore";
import { useAuthStore } from "@/store/authStore";
import {
  enqueueMutation,
  saveBlob,
  saveLocalRecord,
  generateLocalId,
  EntityType,
} from "@/lib/offline/outbox";
import { queryClient } from "@/lib/react-query";
import api from "@/lib/api";
import toast from "react-hot-toast";

interface OfflineMutationOptions<TData, TPayload> {
  entityType: EntityType;
  endpoint: string;
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  description?: string;
  queryKeyToUpdate?: unknown[];
  getOptimisticRecord?: (tempId: string, payload: TPayload) => Record<string, any>;
  onSuccess?: (data: TData | Record<string, any>, isOffline: boolean) => void;
  onError?: (error: Error) => void;
}

export function useOfflineMutation<TPayload extends Record<string, any>, TData = any>(
  options: OfflineMutationOptions<TData, TPayload>
) {
  const isOnline = useNetworkStore((s) => s.isOnline);
  const refreshQueue = useNetworkStore((s) => s.refreshQueue);

  const mutate = async (payload: TPayload, files?: { file: Blob; name: string }[]) => {
    const tempId = generateLocalId(`temp_${options.entityType}`);
    const idempotencyKey = generateLocalId("outbox");

    // If currently offline, queue immediately without attempting network
    if (!navigator.onLine || !isOnline) {
      return handleOfflineSave(tempId, payload, files, idempotencyKey);
    }

    // Try online execution first with the SAME idempotency key so dropped-response fallback never duplicates
    try {
      let response: any;
      if (files && files.length > 0) {
        const formData = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          if (typeof value === "object" && value !== null) {
            formData.append(key, JSON.stringify(value));
          } else if (value !== undefined && value !== null) {
            formData.append(key, String(value));
          }
        }
        for (const item of files) {
          formData.append("images", item.file, item.name);
        }
        response = await api({
          url: options.endpoint,
          method: options.method || "POST",
          data: formData,
          headers: { "x-idempotency-key": idempotencyKey },
        });
      } else {
        response = await api({
          url: options.endpoint,
          method: options.method || "POST",
          data: payload,
          headers: { "x-idempotency-key": idempotencyKey },
        });
      }

      if (options.queryKeyToUpdate) {
        queryClient.invalidateQueries({ queryKey: options.queryKeyToUpdate });
      }

      if (options.onSuccess) {
        options.onSuccess(response, false);
      }

      return { isOffline: false, data: response, tempId };
    } catch (err: any) {
      if (!navigator.onLine) {
        console.warn("[OfflineMutation] Network dropped. Falling back to offline save:", err);
        return handleOfflineSave(tempId, payload, files, idempotencyKey);
      }
      if (options.onError) {
        options.onError(err);
      }
      throw err;
    }
  };

  const handleOfflineSave = async (
    tempId: string,
    payload: TPayload,
    files?: { file: Blob; name: string }[],
    idempotencyKey?: string
  ) => {
    try {
      const blobIds: string[] = [];
      const method = options.method || "POST";
      const isUpdate = method === "PUT" || method === "PATCH";
      const vendorId = useAuthStore.getState().vendor?._id;

      // 1. Save any binary files to IndexedDB blobs store
      if (files && files.length > 0) {
        for (const item of files) {
          const blobId = generateLocalId("blob");
          await saveBlob(blobId, item.file, item.name);
          blobIds.push(blobId);
        }
      }

      // 2. Enqueue the mutation in the outbox (scoped to vendorId, reusing idempotencyKey)
      const queued = await enqueueMutation({
        id: idempotencyKey,
        vendorId,
        tempId: isUpdate ? undefined : tempId,
        endpoint: options.endpoint,
        method,
        payload,
        entityType: options.entityType,
        blobIds: blobIds.length > 0 ? blobIds : undefined,
        description: options.description || `${isUpdate ? "Update" : "Create"} ${options.entityType}`,
      });

      // 3. Build optimistic record for TanStack Query
      const optimisticData = options.getOptimisticRecord
        ? options.getOptimisticRecord(tempId, payload)
        : {
            ...payload,
            _id: isUpdate ? (payload._id || options.endpoint.split("/").pop() || tempId) : tempId,
            id: isUpdate ? (payload._id || options.endpoint.split("/").pop() || tempId) : tempId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            isPendingSync: true,
          };

      if (!isUpdate) {
        await saveLocalRecord({
          id: tempId,
          entityType: options.entityType,
          data: optimisticData,
          createdAt: Date.now(),
          isPendingSync: true,
        });
      }

      // 4. Update TanStack Query cache optimistically (replace in-place for PUT/PATCH, prepend for POST)
      if (options.queryKeyToUpdate) {
        const targetId = optimisticData._id;
        queryClient.setQueriesData({ queryKey: options.queryKeyToUpdate }, (oldData: any) => {
          if (!oldData) return oldData;

          if (isUpdate && !Array.isArray(oldData) && oldData._id === targetId) {
            return { ...oldData, ...optimisticData };
          }

          for (const key of ["requests", "customRequests", "orders", "products", "invoices", "customers", "suppliers"]) {
            if (Array.isArray(oldData[key])) {
              if (isUpdate) {
                return {
                  ...oldData,
                  [key]: oldData[key].map((row: any) =>
                    row?._id === targetId ? { ...row, ...optimisticData } : row
                  ),
                };
              }
              return {
                ...oldData,
                [key]: [optimisticData, ...oldData[key]],
                pagination: oldData.pagination
                  ? { ...oldData.pagination, total: (oldData.pagination.total || 0) + 1 }
                  : undefined,
              };
            }
          }

          if (Array.isArray(oldData)) {
            if (isUpdate) {
              return oldData.map((row: any) =>
                row?._id === targetId ? { ...row, ...optimisticData } : row
              );
            }
            return [optimisticData, ...oldData];
          }

          return oldData;
        });
      }

      await refreshQueue();

      toast.success(
        `Saved offline! Your ${options.entityType} will sync when connection returns.`,
        { id: `offline-${tempId}`, duration: 4500, icon: "💾" }
      );

      if (options.onSuccess) {
        options.onSuccess(optimisticData, true);
      }

      return { isOffline: true, tempId, data: optimisticData, queued };
    } catch (err: any) {
      console.error("[OfflineMutation] Error saving offline:", err);
      toast.error("Failed to save offline: " + (err.message || "Storage error"));
      if (options.onError) {
        options.onError(err);
      }
      throw err;
    }
  };

  return { mutate, handleOfflineSave, isOnline };
}
