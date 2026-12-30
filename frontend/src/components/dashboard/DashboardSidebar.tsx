"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Package,
  ShoppingCart,
  Users,
  Handshake,
  BarChart3,
  Store,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Scissors,
  ArrowRight,
  Download,
  FileText,
  Cloud,
  WifiOff,
  RefreshCw,
  ChevronsUpDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import { useNetworkStore } from "@/store/networkStore";
import { getInitials } from "@/lib/utils";
import { useLogout } from "@/hooks/useAuth";
import { usePWAInstall } from "@/hooks/usePWAInstall";
import { useBadgeCounts } from "@/hooks/useBadgeCounts";
import Logo from "../brand/Logo";

export const NAV_ITEMS = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "Products", href: "/dashboard/products", icon: Package },
  { label: "Orders", href: "/dashboard/orders", icon: ShoppingCart },
  { label: "Invoices", href: "/dashboard/invoices", icon: FileText },
  { label: "Demands", href: "/dashboard/demands", icon: Scissors },
  { label: "Customers", href: "/dashboard/customers", icon: Users },
  { label: "Suppliers", href: "/dashboard/suppliers", icon: Handshake },
  { label: "Analytics", href: "/dashboard/analytics", icon: BarChart3 },
  {
    label: "Storefront",
    href: "/dashboard/storefront",
    icon: Store,
  },
  { label: "Settings", href: "/dashboard/settings", icon: Settings },
];

import { isPathAllowedForRole, getRoleHomePath } from "@/lib/rbac";

export default function DashboardSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const vendor = useAuthStore((s) => s.vendor);
  const { mutate: logout } = useLogout();
  const { isInstallable, isInstalled, promptInstall } = usePWAInstall();
  const [collapsed, setCollapsed] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Close account menu on Escape key
  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [accountMenuOpen]);

  // Close account menu on route changes
  useEffect(() => {
    setAccountMenuOpen(false);
  }, [pathname]);

  // Pre-warm dashboard workstations, creation forms, and RSC streams when online
  useEffect(() => {
    if (!mounted) return;
    if (typeof window !== "undefined" && navigator.onLine) {
      const coreRoutes = [
        "/dashboard",
        "/dashboard/products",
        "/dashboard/products/new",
        "/dashboard/orders",
        "/dashboard/orders/new",
        "/dashboard/demands",
        "/dashboard/demands/new",
        "/dashboard/customers",
        "/dashboard/invoices",
        "/dashboard/invoices/new",
        "/dashboard/suppliers",
      ];

      // Defer caching until browser is idle to avoid blocking the main thread
      const idleCallback = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000));

      idleCallback(async () => {
        try {
          const pageCache =
            "caches" in window
              ? await caches.open("vendra-user-pages-v6")
              : null;
          const staticCache =
            "caches" in window
              ? await caches.open("vendra-static-v6")
              : null;

          // Process sequentially to prevent network connection starvation
          for (const route of coreRoutes) {
            // Stop background caching if user goes offline
            if (!navigator.onLine) break;

            // 1. Next.js App Router prefetch (downloads client JS chunks and RSC payloads)
            try {
              router.prefetch(route);
            } catch {}

            // 2. Pre-cache HTML documents and canonical RSC streams in user page cache (v6)
            if (pageCache) {
              try {
                // Pre-cache full HTML document for reload (F5)
                const res = await fetch(route, {
                  credentials: "same-origin",
                  cache: "no-cache",
                });
                
                if (res.ok && !res.redirected) {
                  const htmlText = await res.text();
                  const htmlHeaders = {
                    "Content-Type":
                      res.headers.get("Content-Type") ||
                      "text/html; charset=utf-8",
                  };
                  await pageCache.put(
                    route,
                    new Response(htmlText, { headers: htmlHeaders }),
                  );
                  await pageCache.put(
                    window.location.origin + route,
                    new Response(htmlText, { headers: htmlHeaders }),
                  );

                  // Discover and pre-cache static script chunks referenced in the page HTML
                  const chunkMatches = htmlText.match(
                    /\/_next\/static\/chunks\/[a-zA-Z0-9_\-\.\/]+\.js/g,
                  );
                  
                  if (chunkMatches && staticCache) {
                    await Promise.allSettled(
                      chunkMatches.map(async (chunkPath) => {
                        try {
                          const chunkRes = await fetch(chunkPath, {
                            cache: "no-cache",
                          });
                          if (chunkRes.ok) {
                            await staticCache.put(chunkPath, chunkRes.clone());
                            await staticCache.put(
                              window.location.origin + chunkPath,
                              chunkRes,
                            );
                          }
                        } catch {}
                      })
                    );
                  }
                }

                // Pre-cache RSC payload for seamless offline client-side link transitions
                const rscRes = await fetch(`${route}?_rsc=prewarm`, {
                  headers: { RSC: "1" },
                  credentials: "same-origin",
                });
                
                if (rscRes.ok && !rscRes.redirected) {
                  const rscText = await rscRes.text();
                  const rscHeaders = {
                    "Content-Type":
                      rscRes.headers.get("Content-Type") || "text/x-component",
                  };
                  await pageCache.put(
                    window.location.origin + route + "__rsc__",
                    new Response(rscText, { headers: rscHeaders }),
                  );

                  // Also discover any chunk URLs listed inside the RSC text stream
                  const rscChunks = rscText.match(
                    /static\/chunks\/[a-zA-Z0-9_\-\.\/]+\.js/g,
                  );
                  
                  if (rscChunks && staticCache) {
                    await Promise.allSettled(
                      rscChunks.map(async (relPath) => {
                        try {
                          const chunkUrl = `/_next/${relPath}`;
                          const cRes = await fetch(chunkUrl, {
                            cache: "no-cache",
                          });
                          if (cRes.ok) {
                            await staticCache.put(chunkUrl, cRes.clone());
                            await staticCache.put(
                              window.location.origin + chunkUrl,
                              cRes,
                            );
                          }
                        } catch {}
                      })
                    );
                  }
                }
              } catch {}
            }

            // Yield to main thread and network for 500ms before processing the next route
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        } catch (err) {
          console.warn("[DashboardSidebar] Cache pre-warming failed:", err);
        }
      });
    }
  }, [mounted, router]);

  const isOnline = useNetworkStore((s) => s.isOnline);
  const isSyncing = useNetworkStore((s) => s.isSyncing);
  const pendingCount = useNetworkStore((s) => s.pendingCount);
  const setDrawerOpen = useNetworkStore((s) => s.setDrawerOpen);

  const isOnlineEffective = mounted ? isOnline : true;
  const isSyncingEffective = mounted ? isSyncing : false;
  const pendingCountEffective = mounted ? pendingCount : 0;

  const userRole = (vendor?.user?.role || vendor?.role || "owner") as string;
  const roleHomePath = getRoleHomePath(userRole);

  const isBespoke = vendor?.businessType === "demand";
  const isHybrid = vendor?.businessType === "hybrid";

  // Desktop sidebar order customization
  // Bespoke: Overview → Demands → Invoices → Orders → Customers → Suppliers → Products → Analytics → Storefront → Settings
  // Hybrid: Overview → Orders → Demands → Products → Invoices → Customers → Suppliers → Analytics → Storefront → Settings
  // Default/RTW: standard NAV_ITEMS order
  const bespokeOrder = [
    "/dashboard",
    "/dashboard/demands",
    "/dashboard/invoices",
    "/dashboard/orders",
    "/dashboard/customers",
    "/dashboard/suppliers",
    "/dashboard/products",
    "/dashboard/analytics",
    "/dashboard/storefront",
    "/dashboard/settings",
  ];

  const hybridOrder = [
    "/dashboard",
    "/dashboard/orders",
    "/dashboard/demands",
    "/dashboard/products",
    "/dashboard/invoices",
    "/dashboard/customers",
    "/dashboard/suppliers",
    "/dashboard/analytics",
    "/dashboard/storefront",
    "/dashboard/settings",
  ];

  const preferredOrder = isBespoke ? bespokeOrder : isHybrid ? hybridOrder : null;

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    isPathAllowedForRole(item.href, userRole),
  ).sort((a, b) => {
    if (!preferredOrder) return 0;
    const indexA = preferredOrder.indexOf(a.href);
    const indexB = preferredOrder.indexOf(b.href);
    return (indexA === -1 ? 99 : indexA) - (indexB === -1 ? 99 : indexB);
  });

  const { badgeCounts } = useBadgeCounts();

  const getBadgeForItem = (href: string) => {
    if (href === "/dashboard/orders" && badgeCounts.orders > 0) {
      return { count: badgeCounts.orders, variant: "warning" as const };
    }
    if (href === "/dashboard/invoices" && badgeCounts.invoices > 0) {
      return { count: badgeCounts.invoices, variant: "warning" as const };
    }
    if (href === "/dashboard/demands" && badgeCounts.demands > 0) {
      return { count: badgeCounts.demands, variant: "urgent" as const };
    }
    return null;
  };

  const isActive = (href: string) => {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname.startsWith(href);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Logo Area */}
      <div
        className={cn(
          "flex items-center h-16 border-b border-white/10 shrink-0 px-4",
          collapsed && "justify-center px-0",
        )}
      >
        <Link href={roleHomePath} className="flex items-center">
          {collapsed ? (
            <Logo variant="icon" size={32} theme="dark" />
          ) : (
            <Logo size="md" theme="dark" />
          )}
        </Link>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          const actionBadge = getBadgeForItem(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={true}
              className={cn(
                "group flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150",
                active
                  ? "bg-brand-500/25 text-white ring-1 ring-brand-400/30"
                  : "text-gray-300 hover:text-white hover:bg-white/5",
                collapsed && "justify-center px-0",
              )}
            >
              <div className="flex items-center gap-3">
                <div className="relative shrink-0 flex items-center justify-center">
                  <Icon
                    className={cn(
                      "w-5 h-5 shrink-0 transition-colors",
                      active
                        ? "text-white"
                        : "text-gray-400 group-hover:text-white",
                    )}
                  />
                  {collapsed && actionBadge && (
                    <span
                      className={cn(
                        "absolute -top-1.5 -right-2 flex h-4 min-w-4 px-1 items-center justify-center rounded-full text-[10px] font-bold text-white shadow-sm ring-2 ring-[#0f1117]",
                        actionBadge.variant === "urgent" ? "bg-rose-600" : "bg-amber-500",
                      )}
                      title={`${actionBadge.count} actionable item${actionBadge.count > 1 ? "s" : ""}`}
                    >
                      {actionBadge.count > 9 ? "9+" : actionBadge.count}
                    </span>
                  )}
                </div>
                {!collapsed && (
                  <span
                    className={cn(
                      "transition-colors",
                      active
                        ? "text-white font-semibold"
                        : "text-gray-300 group-hover:text-white",
                    )}
                  >
                    {item.label}
                  </span>
                )}
              </div>
              {!collapsed &&
                (actionBadge ? (
                  <span
                    className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded-full text-white shadow-xs min-w-[20px] text-center",
                      actionBadge.variant === "urgent" ? "bg-rose-600" : "bg-amber-500",
                    )}
                  >
                    {actionBadge.count > 99 ? "99+" : actionBadge.count}
                  </span>
                ) : null)}
            </Link>
          );
        })}
      </nav>

      {/* Vendor Info + Account Dropup Menu */}
      <div className="px-3 py-3 border-t border-white/10 shrink-0 relative z-50">
        {!vendor?.user?.isTeamMember &&
          (!vendor?.subscriptionPlan || vendor.subscriptionPlan === "free") &&
          vendor?.role !== "admin" &&
          !collapsed && (
            <div className="mb-2 px-3 py-2.5 bg-brand-500/10 border border-brand-500/20 rounded-xl">
              <p className="text-xs text-brand-200 font-medium mb-1.5">
                Free plan. Upgrade for unlimited orders.
              </p>
              <Link
                href="/dashboard/settings?tab=billing"
                className="block text-center text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 py-1.5 px-3 rounded-lg transition-colors"
              >
                <div className="text-white text-center justify-center flex gap-1.5 items-center">
                  Upgrade Now <ArrowRight className="w-3.5 h-3.5" />
                </div>
              </Link>
            </div>
          )}

        {/* Interactive Account Trigger */}
        <div className="relative">
          {/* Transparent Backdrop to cleanly dismiss popover on outside taps without touch listener race conditions */}
          {accountMenuOpen && (
            <div
              className="fixed inset-0 z-40 bg-transparent cursor-default"
              onClick={() => setAccountMenuOpen(false)}
              aria-hidden="true"
            />
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAccountMenuOpen((prev) => !prev);
            }}
            className={cn(
              "flex items-center w-full gap-3 p-2 rounded-xl text-left transition-all duration-150 cursor-pointer group relative z-50",
              accountMenuOpen
                ? "bg-white/10 ring-1 ring-white/15"
                : "hover:bg-white/5",
              collapsed && "justify-center p-1.5",
            )}
            aria-expanded={accountMenuOpen}
            aria-haspopup="true"
            title={
              collapsed
                ? vendor?.user?.name || vendor?.businessName || "Account Menu"
                : undefined
            }
          >
            {/* Avatar with Ambient Status Badge */}
            <div className="relative shrink-0">
              <div className="w-8 h-8 rounded-full bg-brand-600 border border-white/15 flex items-center justify-center text-white text-xs font-bold shrink-0 shadow-xs">
                {vendor
                  ? getInitials(vendor.user?.name || vendor.businessName)
                  : "V"}
              </div>

              {/* Ambient network indicator dot */}
              {!isOnlineEffective ? (
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-[#0f172a]"
                  title="Working offline"
                />
              ) : isSyncingEffective ? (
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-blue-500 ring-2 ring-[#0f172a] animate-pulse"
                  title="Syncing mutations"
                />
              ) : pendingCountEffective > 0 ? (
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-orange-500 ring-2 ring-[#0f172a]"
                  title={`${pendingCountEffective} pending updates`}
                />
              ) : null}
            </div>

            {/* Name & Role/Plan Details */}
            {!collapsed && (
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate group-hover:text-brand-200 transition-colors">
                  {vendor?.user?.name || vendor?.businessName || "Vendor"}
                </p>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-xs text-gray-400 truncate capitalize">
                    {vendor?.user?.isTeamMember
                      ? `${vendor.user.role}`
                      : `${vendor?.subscriptionPlan || vendor?.subscription?.plan || "free"} plan`}
                  </span>
                  {!isOnlineEffective ? (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      Offline
                    </span>
                  ) : isSyncingEffective ? (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                      Syncing
                    </span>
                  ) : pendingCountEffective > 0 ? (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-500/20 text-orange-300 border border-orange-500/30">
                      {pendingCountEffective}
                    </span>
                  ) : null}
                </div>
              </div>
            )}

            {/* Chevrons Up/Down indicator */}
            {!collapsed && (
              <ChevronsUpDown
                className={cn(
                  "w-4 h-4 text-gray-400 shrink-0 transition-transform duration-150",
                  accountMenuOpen && "text-white rotate-180",
                )}
              />
            )}
          </button>

          {/* Dropup / Popover Menu */}
          {accountMenuOpen && (
            <div
              className={cn(
                "absolute z-50 border border-white/15 rounded-2xl shadow-2xl p-1.5 transition-all opacity-100",
                collapsed
                  ? "bottom-0 left-full ml-3 w-64"
                  : "bottom-full left-0 right-0 mb-2 w-full min-w-[240px]",
              )}
              style={{ backgroundColor: "#141829" }}
              role="menu"
            >
              {/* Account Identity Header */}
              <div className="px-3 py-2.5 bg-white/5 rounded-xl mb-1">
                <p className="text-xs font-semibold text-white truncate">
                  {vendor?.user?.name || vendor?.businessName}
                </p>
                <p className="text-[11px] text-gray-400 truncate mt-0.5">
                  {vendor?.user?.email || vendor?.email || vendor?.phone}
                </p>
                <div className="flex items-center justify-between mt-2 pt-2 border-t border-white/5">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-brand-500/20 text-brand-300 border border-brand-500/30">
                    {vendor?.subscriptionPlan ||
                      vendor?.subscription?.plan ||
                      "Free"}{" "}
                    Plan
                  </span>
                  <Link
                    href="/dashboard/settings?tab=billing"
                    onClick={() => {
                      setAccountMenuOpen(false);
                    }}
                    className="text-[11px] text-brand-400 hover:text-brand-300 font-medium transition-colors"
                  >
                    <span className="text-white hover:text-brand-300 transition-colors">
                      Billing
                    </span>
                  </Link>
                </div>
              </div>

              {/* Sync Center Option */}
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setDrawerOpen(true);
                }}
                className={cn(
                  "flex items-center justify-between w-full px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer text-left",
                  !isOnlineEffective
                    ? "text-amber-300 hover:bg-amber-500/15"
                    : pendingCountEffective > 0
                      ? "text-orange-300 hover:bg-orange-500/15"
                      : "text-gray-300 hover:text-white hover:bg-white/5",
                )}
                role="menuitem"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {!isOnlineEffective ? (
                    <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
                  ) : isSyncingEffective ? (
                    <RefreshCw className="w-4 h-4 shrink-0 animate-spin text-blue-400" />
                  ) : (
                    <Cloud className="w-4 h-4 shrink-0 text-gray-400" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium truncate">Sync Center</p>
                    <p className="text-[10px] text-gray-400 truncate">
                      {!isOnlineEffective
                        ? "Working offline"
                        : isSyncingEffective
                          ? "Syncing changes..."
                          : pendingCountEffective > 0
                            ? `${pendingCountEffective} pending updates`
                            : "All data up to date"}
                    </p>
                  </div>
                </div>

                {pendingCountEffective > 0 ? (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 ml-2 shrink-0">
                    {pendingCountEffective}
                  </span>
                ) : isOnlineEffective ? (
                  <span
                    className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 ml-2"
                    title="Online"
                  />
                ) : null}
              </button>

              {/* Install App Option (if installable) */}
              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    promptInstall();
                  }}
                  className="flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-xs font-medium text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer text-left"
                  role="menuitem"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-medium truncate">Install Vendra App</p>
                    <p className="text-[10px] text-emerald-400/80 truncate">
                      Use offline on desktop/mobile
                    </p>
                  </div>
                </button>
              )}

              {/* Settings Option */}
              <Link
                href="/dashboard/settings"
                onClick={() => {
                  setAccountMenuOpen(false);
                }}
                className="flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-xs font-medium text-gray-300 hover:text-white hover:bg-white/5 transition-colors text-left group"
                role="menuitem"
              >
                <Settings className="w-4 h-4 shrink-0 text-gray-400" />
                <span className="text-gray-300 group-hover:text-white">
                  Account Settings
                </span>
              </Link>

              {/* Admin Mode (if admin) */}
              {vendor?.role === "admin" && (
                <Link
                  href="/admin"
                  onClick={() => {
                    setAccountMenuOpen(false);
                  }}
                  className="flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-xs font-medium text-indigo-300 hover:text-indigo-200 hover:bg-indigo-500/15 transition-colors text-left"
                  role="menuitem"
                >
                  <span className="w-4 h-4 rounded bg-indigo-500/30 flex items-center justify-center text-[10px] font-bold text-indigo-200">
                    A
                  </span>
                  <span>Open Admin Panel</span>
                </Link>
              )}

              {/* Separator */}
              <div className="h-px bg-white/10 my-1" />

              {/* Sign Out */}
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  logout();
                }}
                className="flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-xs font-medium text-red-400 hover:text-red-300 hover:bg-red-500/15 transition-colors cursor-pointer text-left"
                role="menuitem"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Collapse Toggle (desktop only) */}
      <button
        onClick={() => setCollapsed(!collapsed)}
        className="hidden lg:flex items-center justify-center h-10 border-t border-white/10 text-gray-500 hover:text-white transition-colors"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        {collapsed ? (
          <ChevronRight className="w-4 h-4" />
        ) : (
          <ChevronLeft className="w-4 h-4" />
        )}
      </button>
    </div>
  );

  return (
    <aside
      className={cn(
        "hidden lg:block h-screen bg-surface-sidebar shrink-0 transition-all duration-300 sticky top-0 z-40",
        collapsed ? "w-[72px]" : "w-64",
      )}
    >
      {sidebarContent}
    </aside>
  );
}
