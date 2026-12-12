import { NextRequest, NextResponse } from "next/server";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";

// Pages anyone can open without signing in: the public website (landing, documentation,
// privacy, terms, contact) and the two account entry points.
const PUBLIC_PATHS = ["/login", "/signup", "/welcome", "/docs", "/privacy", "/terms", "/contact"];

async function isSignedIn(request: NextRequest): Promise<boolean> {
  const cookieHeader = request.headers.get("cookie");
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/auth/me`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    return response.ok;
  } catch {
    // Control Plane unreachable: treat the visitor as signed out rather than
    // failing the whole request.
    return false;
  }
}

// Runs server-side, so the session check is server-to-server (no browser CORS
// involved): it forwards the incoming cookie and asks "is this session valid?".
//
//  - Public pages pass straight through.
//  - "/" is the dashboard Overview for a signed-in user and the public website
//    for everyone else (served by rewrite, so the address stays "/").
//  - Every other page redirects a signed-out visitor to /login.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))) {
    return NextResponse.next();
  }

  if (await isSignedIn(request)) {
    return NextResponse.next();
  }

  if (pathname === "/") {
    return NextResponse.rewrite(new URL("/welcome", request.url));
  }

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Anything with a file extension (icon.png, uptend-logo-dark.png,
  // robots.txt, ...) is a static asset, not a page — exclude those, not
  // just the couple of names this list used to hard-code. That previous
  // list only excluded _next/static, _next/image and favicon.ico, so any
  // other public/ file (e.g. the actual logo images) got 307-redirected to
  // /login instead of served — breaking the logo even ON the login page
  // itself, since middleware runs before Next.js can tell "this is public/"
  // apart from "this is a page route".
  matcher: ["/((?!_next/static|_next/image|.*\\..*).*)"],
};
