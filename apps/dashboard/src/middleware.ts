import { NextRequest, NextResponse } from "next/server";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";

const PUBLIC_PATHS = ["/login"];

// Runs server-side, so this fetch to the Control Plane is server-to-server
// (no browser CORS involved) — it just forwards the incoming cookie header
// and asks "is this session valid?" before letting the request through.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))) {
    return NextResponse.next();
  }

  const cookieHeader = request.headers.get("cookie");
  const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/auth/me`, {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    cache: "no-store",
  });

  if (response.ok) {
    return NextResponse.next();
  }

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Anything with a file extension (icon.png, healer-logo-dark.png,
  // robots.txt, ...) is a static asset, not a page — exclude those, not
  // just the couple of names this list used to hard-code. That previous
  // list only excluded _next/static, _next/image and favicon.ico, so any
  // other public/ file (e.g. the actual logo images) got 307-redirected to
  // /login instead of served — breaking the logo even ON the login page
  // itself, since middleware runs before Next.js can tell "this is public/"
  // apart from "this is a page route".
  matcher: ["/((?!_next/static|_next/image|.*\\..*).*)"],
};
