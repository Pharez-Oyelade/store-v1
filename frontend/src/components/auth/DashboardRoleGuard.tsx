"use client";

import React, { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ShieldAlert, ArrowRight, Lock } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { isPathAllowedForRole, getRoleHomePath, getFeatureNameForPath } from "@/lib/rbac";
import toast from "react-hot-toast";

interface DashboardRoleGuardProps {
  children: React.ReactNode;
}

export default function DashboardRoleGuard({ children }: DashboardRoleGuardProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const vendor = useAuthStore((s) => s.vendor);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  // Track which unauthorized pathname we already triggered a redirect for (resets naturally on pathname change)
  const redirectedPathRef = useRef<string | null>(null);

  const userRole = (vendor?.user?.role || vendor?.role || "") as string;
  const isAllowed = userRole ? isPathAllowedForRole(pathname, userRole) : false;
  const featureName = getFeatureNameForPath(pathname);
  const homePath = getRoleHomePath(userRole || "owner");
  const isRootDashboard = pathname === "/dashboard";

  useEffect(() => {
    const deniedRole = searchParams.get("unauthorized");
    const fromPath = searchParams.get("from");
    if (deniedRole && (!fromPath || fromPath !== "/dashboard")) {
      toast.error(
        `Access restricted: The '${deniedRole}' role cannot view that section.`,
        { id: "rbac-denied-toast", duration: 5000 }
      );
    }
  }, [searchParams]);

  useEffect(() => {
    if (!isAuthenticated || !userRole) return;
    if (isAllowed) {
      redirectedPathRef.current = null;
      return;
    }

    if (redirectedPathRef.current === pathname) return;
    redirectedPathRef.current = pathname;

    if (isRootDashboard) {
      router.replace(homePath);
    } else {
      toast.error(
        `Access restricted: '${userRole}' role cannot access ${featureName}.`,
        { id: "rbac-denied-route", duration: 4000 }
      );
      const timer = setTimeout(() => {
        router.replace(homePath);
      }, 1200);
      return () => clearTimeout(timer);
    }
  }, [
    isAuthenticated,
    userRole,
    isAllowed,
    pathname,
    router,
    homePath,
    featureName,
    isRootDashboard,
  ]);

  // Wait for auth hydration before mounting protected child pages & queries (prevents unauthorized flash/403s)
  if (!isInitialized && !vendor) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
      </div>
    );
  }

  if (isAuthenticated && !isAllowed && isRootDashboard) {
    return null;
  }

  if (isAuthenticated && !isAllowed) {
    return (
      <div className="mx-auto max-w-xl py-20 px-4 text-center space-y-6 animate-in fade-in duration-300">
        <div className="size-16 rounded-2xl bg-amber-50 text-amber-600 mx-auto flex items-center justify-center border border-amber-200/80 shadow-xs">
          <ShieldAlert size={32} />
        </div>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100/70 text-amber-900 border border-amber-200">
            <Lock size={12} />
            <span className="capitalize">{userRole || "Restricted"} Role</span>
          </div>
          <h2 className="text-xl font-bold text-gray-900">Access Restricted</h2>
          <p className="text-xs text-gray-600 max-w-md mx-auto leading-relaxed">
            Your team role (<strong>{(userRole || "restricted").toUpperCase()}</strong>) does not have
            permission to access <strong>{featureName}</strong> ({pathname}). Please contact
            your store owner or manager if you require access.
          </p>
        </div>

        <div className="pt-2 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => router.replace(homePath)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-700 text-white font-bold text-xs hover:bg-brand-800 transition-colors shadow-xs cursor-pointer"
          >
            <span>Go to Your Workspace</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
