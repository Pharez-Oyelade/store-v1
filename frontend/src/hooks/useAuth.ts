import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { apiGet, apiPost } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { getRoleHomePath, sanitizeReturnUrl } from "@/lib/rbac";
import { clearSessionState } from "@/lib/offline/sessionCleanup";
import type { AuthUser, LoginCredentials, RegisterPayload } from "@/types";

export const AUTH_QUERY_KEYS = {
  me: ["me"] as const,
} as const;

export function useMe() {
  return useQuery({
    queryKey: AUTH_QUERY_KEYS.me,
    queryFn: async () => apiGet<AuthUser>("/auth/me"),
    retry: false,
    staleTime: Infinity,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  const { setVendor, setInitialized } = useAuthStore();
  const router = useRouter();
  const searchParams = useSearchParams();

  return useMutation({
    mutationFn: (credentials: LoginCredentials) => {
      const payload = {
        credential: credentials.credential,
        password: credentials.password,
      };
      return apiPost<AuthUser>("/auth/login", payload);
    },

    onSuccess: async (vendor) => {
      // If switching accounts on a shared device, purge the previous account's offline stores first
      const prevVendorId = useAuthStore.getState().vendor?._id;
      if (prevVendorId && prevVendorId !== vendor._id) {
        await clearSessionState();
      }

      setVendor(vendor);
      setInitialized(true);

      queryClient.setQueryData(AUTH_QUERY_KEYS.me, vendor);
      const displayName = vendor.user?.name || vendor.businessName;
      toast.success(`Welcome back, ${displayName}!`);

      const userRole = vendor.user?.role || vendor.role || "owner";
      const safeFrom = sanitizeReturnUrl(searchParams.get("from"), userRole);

      if (vendor.role === "admin" && !vendor.user?.isTeamMember) {
        router.push(safeFrom || "/admin");
      } else if (safeFrom) {
        router.push(safeFrom);
      } else {
        router.push(getRoleHomePath(userRole));
      }
    },

    onError: (error: Error) => {
      toast.error(error.message || "Login failed. Check your credentials.");
    },
  });
}

export function useRegister() {
  const queryClient = useQueryClient();
  const { setVendor, setInitialized } = useAuthStore();
  const router = useRouter();

  return useMutation({
    mutationFn: (payload: RegisterPayload) =>
      apiPost<AuthUser>("/auth/register", payload),

    onSuccess: async (vendor) => {
      await clearSessionState();
      setVendor(vendor);
      setInitialized(true);
      queryClient.setQueryData(AUTH_QUERY_KEYS.me, vendor);
      toast.success("Account created! Welcome to Vendra");
      router.push("/dashboard");
    },

    onError: (error: Error) => {
      toast.error(error.message || "Registration failed. Please try again.");
    },
  });
}

export function useLogout() {
  const router = useRouter();

  return useMutation({
    mutationFn: async () => {
      // Wait for backend cookie clear (bounded to 3s) BEFORE redirecting so middleware doesn't bounce back
      try {
        await apiPost("/auth/logout", undefined, { timeout: 3000 });
      } catch {
        // Proceed with local teardown even if offline
      }
      await clearSessionState();
    },

    onSettled: () => {
      toast.success("Signed out successfully.");
      router.replace("/login");
    },
  });
}
