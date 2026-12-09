"use client";

import { useCallback } from "react";
import { usePathname } from "next/navigation";

/**
 * Builds storefront links that work seamlessly on both:
 * - Path-based routing (`/store/<handle>/...`)
 * - Subdomain / custom-domain routing (where middleware rewrites `/...` internally to `/store/<handle>/...`)
 */
export function useStorefrontHref(handle: string) {
  const pathname = usePathname() || "";
  const isPathRouted = pathname.startsWith(`/store/${handle}`);

  return useCallback(
    (subPath: string = "") => {
      const normalized = subPath
        ? subPath.startsWith("/")
          ? subPath
          : `/${subPath}`
        : "";
      if (isPathRouted) {
        return `/store/${handle}${normalized}`;
      }
      return normalized || "/";
    },
    [handle, isPathRouted]
  );
}
