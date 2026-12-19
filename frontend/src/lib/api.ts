// AXIOS CONFIG
import axios, { AxiosError } from "axios";
import type { ApiError } from "@/types";
import { useAuthStore } from "@/store/authStore";
import { useNetworkStore } from "@/store/networkStore";
import { queryClient } from "@/lib/react-query";
import { clearAllOfflineData } from "@/lib/offline/db";
import { cancelPendingPersisterWrites } from "@/lib/offline/queryPersister";

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api",
  withCredentials: true,

  headers: {
    "Content-Type": "application/json",
    "X-Requested-With": "XMLHttpRequest",
  },

  timeout: 20000, // 20 seconds base timeout
});

// Request Interceptor
api.interceptors.request.use(
  (config) => {
    if (config.data instanceof FormData) {
      if (typeof config.headers?.delete === "function") {
        config.headers.delete("Content-Type");
        config.headers.delete("content-type");
      } else if (config.headers) {
        delete (config.headers as Record<string, unknown>)["Content-Type"];
        delete (config.headers as Record<string, unknown>)["content-type"];
      }

      // Generous timeout for multipart/file uploads (2 minutes)
      if (!config.timeout || config.timeout < 120000) {
        config.timeout = 120000;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let isRedirectingToLogin = false;

function extractFieldErrorMessages(fieldErrors: unknown): string[] {
  if (!fieldErrors || typeof fieldErrors !== "object") return [];
  return Object.values(fieldErrors as Record<string, unknown>)
    .map((val) => {
      if (typeof val === "string") return val;
      if (val && typeof val === "object" && "msg" in val) {
        return String((val as { msg: unknown }).msg || "");
      }
      return "";
    })
    .filter(Boolean);
}

// Response Interceptor
api.interceptors.response.use(
  (response) => {
    return response.data?.data !== undefined ? response.data.data : response.data;
  },
  async (error: AxiosError<ApiError>) => {
    const status = error.response?.status;
    let serverMessage = error.response?.data?.message;

    // When responseType is "blob", Axios packages error JSON into a Blob.
    if (!serverMessage && error.response?.data instanceof Blob) {
      try {
        const text = await error.response.data.text();
        const parsed = JSON.parse(text);
        if (parsed.message) {
          serverMessage = parsed.message;
        }
      } catch {}
    }

    // Track offline state when browser is genuinely offline
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      try {
        useNetworkStore.getState().setOnline(false);
      } catch {}
    }

    // Handle 401 unauthorized - auth cookie expired or missing.
    if (status === 401 && typeof window !== "undefined") {
      const { pathname, search } = window.location;
      const isProtectedRoute =
        pathname.startsWith("/dashboard") || pathname.startsWith("/admin");
      const isAuthRoute =
        pathname.startsWith("/login") ||
        pathname.startsWith("/register") ||
        pathname.startsWith("/forgot-password") ||
        pathname.startsWith("/reset-password");

      if (isProtectedRoute && !isAuthRoute && !isRedirectingToLogin) {
        isRedirectingToLogin = true;

        cancelPendingPersisterWrites();
        useAuthStore.getState().clearVendor();
        queryClient.clear();
        clearAllOfflineData().catch(() => {});

        if ("serviceWorker" in navigator) {
          navigator.serviceWorker
            .getRegistration()
            .then((reg) => {
              const target = navigator.serviceWorker.controller || reg?.active;
              target?.postMessage({ type: "CLEAR_USER_CACHES" });
            })
            .catch(() => {});
        }

        const returnPath = encodeURIComponent(pathname + (search || ""));
        window.location.href = `/login?from=${returnPath}&expired=1`;
        setTimeout(() => {
          isRedirectingToLogin = false;
        }, 3000);
      }
    }

    const fieldErrors = error.response?.data?.errors;
    let formattedMessage = serverMessage;

    const errorList = extractFieldErrorMessages(fieldErrors);
    if (errorList.length > 0) {
      formattedMessage =
        serverMessage && serverMessage !== "Validation failed"
          ? `${serverMessage}: ${errorList.join(", ")}`
          : errorList.join(", ");
    }

    const message =
      formattedMessage ||
      (status === 404
        ? "Resource not found"
        : status === 403
          ? "You don't have permission to do that"
          : status === 429
            ? "Too many requests. Please slow down."
            : status === 500
              ? "Server error. Please try again later."
              : error.message ||
                "Something went wrong. Please check your connection.");

    const customError = new Error(message) as Error & {
      status?: number;
      errors?: unknown;
    };
    customError.status = status;
    customError.errors = fieldErrors;
    return Promise.reject(customError);
  }
);

export async function apiGet<T>(url: string, config?: object): Promise<T> {
  return api.get(url, config) as unknown as Promise<T>;
}
export async function apiPost<T>(
  url: string,
  data?: unknown,
  config?: object
): Promise<T> {
  return api.post(url, data, config) as unknown as Promise<T>;
}
export async function apiPut<T>(
  url: string,
  data?: unknown,
  config?: object
): Promise<T> {
  return api.put(url, data, config) as unknown as Promise<T>;
}
export async function apiPatch<T>(
  url: string,
  data?: unknown,
  config?: object
): Promise<T> {
  return api.patch(url, data, config) as unknown as Promise<T>;
}
export async function apiDelete<T>(url: string, config?: object): Promise<T> {
  return api.delete(url, config) as unknown as Promise<T>;
}

/**
 * Resolves the backend API URL for Server Components (RSC), Middleware, and Server-Side requests.
 */
export function getServerApiUrl(): string {
  const rawUrl =
    process.env.BACKEND_INTERNAL_URL ||
    (process.env.NEXT_PUBLIC_API_URL && !process.env.NEXT_PUBLIC_API_URL.startsWith("/")
      ? process.env.NEXT_PUBLIC_API_URL
      : "") ||
    "http://127.0.0.1:5000/api";

  const baseUrl = rawUrl.replace(/\/api\/?$/, "").replace(/\/$/, "");
  return `${baseUrl}/api`;
}

export default api;
