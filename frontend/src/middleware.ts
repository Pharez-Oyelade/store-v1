import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { isPathAllowedForRole, getRoleHomePath } from "@/lib/rbac";

const AUTH_COOKIE = "access_token";
const PROTECTED_PATHS = ["/dashboard", "/admin"];
const AUTH_PATHS = ["/login", "/register"];
const ADMIN_PATHS = ["/admin"];

const STATIC_EXT_REGEX =
  /\.(?:ico|png|jpg|jpeg|gif|webp|svg|css|js|mjs|map|woff2?|ttf|eot|mp4|webm|json|xml|txt|webmanifest)$/i;

const RESERVED_SUBDOMAINS = new Set([
  "www",
  "api",
  "admin",
  "app",
  "dashboard",
  "mail",
  "cdn",
  "assets",
  "static",
  "dev",
  "staging",
  "auth",
]);

const MAIN_DOMAINS = new Set([
  "tryvendra.ng",
  "vendra.ng",
  "localhost",
  "127.0.0.1",
]);

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function resolveMiddlewareApiUrl(): string {
  const raw =
    process.env.BACKEND_INTERNAL_URL ||
    (process.env.NEXT_PUBLIC_API_URL &&
    !process.env.NEXT_PUBLIC_API_URL.startsWith("/")
      ? process.env.NEXT_PUBLIC_API_URL
      : "") ||
    "http://127.0.0.1:5000/api";
  return `${raw.replace(/\/api\/?$/, "").replace(/\/$/, "")}/api`;
}

function getMainPlatformOrigin(hostname: string, requestUrl: string): string {
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    const u = new URL(requestUrl);
    return `${u.protocol}//localhost${u.port ? `:${u.port}` : ""}`;
  }
  return (process.env.NEXT_PUBLIC_FRONTEND_URL || "https://tryvendra.ng").replace(
    /\/$/,
    ""
  );
}

function clearAuthCookie(response: NextResponse) {
  response.cookies.set(AUTH_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 0,
    path: "/",
  });
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const isProtectedPath = PROTECTED_PATHS.some((p) => matchesPrefix(pathname, p));

  // 1. Bypass internal Next.js assets, API routes, public static files (NEVER bypass protected paths just for containing a dot)
  if (
    pathname.startsWith("/api") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/static") ||
    pathname === "/custom-domain-inactive" ||
    (!isProtectedPath && STATIC_EXT_REGEX.test(pathname))
  ) {
    return NextResponse.next();
  }

  // 2. Extract and analyze host header
  const host = (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    ""
  ).toLowerCase();
  const hostname = host.split(":")[0];

  let subdomain: string | null = null;
  let isCustomDomain = false;

  if (hostname.endsWith(".localhost")) {
    const sub = hostname.replace(/\.localhost$/, "");
    if (!RESERVED_SUBDOMAINS.has(sub)) {
      subdomain = sub;
    }
  } else if (hostname.endsWith(".tryvendra.ng") || hostname.endsWith(".vendra.ng")) {
    const parts = hostname.split(".");
    if (parts.length >= 3) {
      const sub = parts[0];
      if (!RESERVED_SUBDOMAINS.has(sub)) {
        subdomain = sub;
      }
    }
  } else if (
    !MAIN_DOMAINS.has(hostname) &&
    !hostname.endsWith(".vercel.app") &&
    hostname !== "vercel.app"
  ) {
    isCustomDomain = true;
  }

  // 3. Handle Vendor Subdomain Rewrites
  if (subdomain) {
    if (isProtectedPath || matchesPrefix(pathname, "/login")) {
      const origin = getMainPlatformOrigin(hostname, request.url);
      return NextResponse.redirect(new URL(`${origin}${pathname}${search}`));
    }

    if (matchesPrefix(pathname, `/store/${subdomain}`)) {
      return NextResponse.next();
    }

    const url = request.nextUrl.clone();
    url.pathname = `/store/${subdomain}${pathname === "/" ? "" : pathname}`;
    return NextResponse.rewrite(url);
  }

  // 4. Handle Custom Domain Rewrites
  if (isCustomDomain) {
    if (isProtectedPath || matchesPrefix(pathname, "/login")) {
      const origin = getMainPlatformOrigin(hostname, request.url);
      return NextResponse.redirect(new URL(`${origin}${pathname}${search}`));
    }

    try {
      const apiUrl = resolveMiddlewareApiUrl();
      const resolveRes = await fetch(
        `${apiUrl}/storefront/resolve-domain?domain=${encodeURIComponent(hostname)}`,
        {
          next: { revalidate: 60 },
          signal: AbortSignal.timeout(4000),
        }
      );

      if (resolveRes.ok) {
        const body = await resolveRes.json();
        const vendorData = body?.data;
        if (vendorData?.handle && vendorData?.canBeLive) {
          const url = request.nextUrl.clone();
          url.pathname = `/store/${vendorData.handle}${pathname === "/" ? "" : pathname}`;
          return NextResponse.rewrite(url);
        }
      }
    } catch (e) {
      console.error("[Middleware] Custom domain resolution failed:", e);
    }

    const splashUrl = request.nextUrl.clone();
    splashUrl.pathname = "/custom-domain-inactive";
    splashUrl.searchParams.set("domain", hostname);
    return NextResponse.rewrite(splashUrl);
  }

  // 5. Standard Platform Auth & RBAC Guards (Runs on main domains)
  const token = request.cookies.get(AUTH_COOKIE);
  const isAuthenticated = Boolean(token?.value);

  const isAuthRoute = AUTH_PATHS.some((p) => matchesPrefix(pathname, p));
  const isAdminRoute = ADMIN_PATHS.some((p) => matchesPrefix(pathname, p));
  const fullReturnPath = pathname + (search || "");

  if (isProtectedPath && !isAuthenticated) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", fullReturnPath);
    return NextResponse.redirect(loginUrl);
  }

  if (isAuthRoute && isAuthenticated) {
    const jwtSecret = process.env.JWT_SECRET;
    if (jwtSecret && token?.value) {
      try {
        const secret = new TextEncoder().encode(jwtSecret);
        const { payload } = await jwtVerify(token.value, secret);
        if (payload.role === "admin" && !payload.isTeamMember) {
          return NextResponse.redirect(new URL("/admin", request.url));
        }
        const userRole =
          (payload.role as string) ||
          (payload.isTeamMember ? "tailor" : "owner");
        return NextResponse.redirect(
          new URL(getRoleHomePath(userRole), request.url)
        );
      } catch {
        const response = NextResponse.next();
        clearAuthCookie(response);
        return response;
      }
    }
    return NextResponse.next();
  }

  if (isAdminRoute && isAuthenticated && token?.value) {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      console.error("[Middleware] JWT_SECRET is missing; cannot verify admin token.");
      return NextResponse.next();
    }

    try {
      const secret = new TextEncoder().encode(jwtSecret);
      const { payload } = await jwtVerify(token.value, secret);

      if (payload.role !== "admin" || payload.isTeamMember) {
        const dashboardUrl = new URL("/dashboard", request.url);
        dashboardUrl.searchParams.set("unauthorized", "admin");
        return NextResponse.redirect(dashboardUrl);
      }
    } catch {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", fullReturnPath);
      loginUrl.searchParams.set("expired", "1");
      const response = NextResponse.redirect(loginUrl);
      clearAuthCookie(response);
      return response;
    }
  }

  if (matchesPrefix(pathname, "/dashboard") && isAuthenticated && token?.value) {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      console.error("[Middleware] JWT_SECRET is missing; delegating auth check to backend.");
      return NextResponse.next();
    }

    try {
      const secret = new TextEncoder().encode(jwtSecret);
      const { payload } = await jwtVerify(token.value, secret);
      const userRole =
        (payload.role as string) ||
        (payload.isTeamMember ? "tailor" : "owner");

      if (!isPathAllowedForRole(pathname, userRole)) {
        const homePath = getRoleHomePath(userRole);
        const redirectUrl = new URL(homePath, request.url);
        if (pathname !== "/dashboard") {
          redirectUrl.searchParams.set("unauthorized", userRole);
          redirectUrl.searchParams.set("from", pathname);
        }
        return NextResponse.redirect(redirectUrl);
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error(`[Middleware] Dashboard JWT verification failed for ${pathname}:`, errMsg);
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", fullReturnPath);
      loginUrl.searchParams.set("expired", "1");
      const response = NextResponse.redirect(loginUrl);
      clearAuthCookie(response);
      return response;
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|icon.svg).*)",
  ],
};
