import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { AuthUser, SubscriptionPlan } from "@/types";

interface AuthState {
  vendor: AuthUser | null;
  isAuthenticated: boolean;
  isInitialized: boolean;
  hasHydrated: boolean;

  setVendor: (vendor: AuthUser) => void;
  clearVendor: () => void;
  setInitialized: (value: boolean) => void;
  setHasHydrated: (value: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      vendor: null,
      isAuthenticated: false,
      isInitialized: false,
      hasHydrated: false,

      setVendor: (vendor: AuthUser) =>
        set({
          vendor,
          isAuthenticated: true,
        }),

      clearVendor: () =>
        set({
          vendor: null,
          isAuthenticated: false,
        }),

      setInitialized: (value: boolean) => set({ isInitialized: value }),
      setHasHydrated: (value: boolean) => set({ hasHydrated: value }),
    }),
    {
      name: "vendra-auth",
      // Persist non-sensitive workspace metadata in localStorage so installed offline PWAs
      // retain workspace identity across restarts (actual credential stays in httpOnly cookie,
      // and clearSessionState() explicitly purges this on logout/401).
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        vendor: state.vendor,
        isAuthenticated: state.isAuthenticated,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);

export const useCurrentVendor = () => useAuthStore((state) => state.vendor);
export const useIsAuthenticated = () =>
  useAuthStore((state) => state.isAuthenticated);
export const useHasHydrated = () => useAuthStore((state) => state.hasHydrated);
export const useIsInitialized = () =>
  useAuthStore((state) => state.isInitialized);
// Deprecated typo alias retained for backward compatibility
export const useIsIitialized = useIsInitialized;

export const useSubscriptionPlan = (): SubscriptionPlan | null =>
  useAuthStore(
    (state) =>
      state.vendor?.subscriptionPlan ?? state.vendor?.subscription?.plan ?? null
  );
