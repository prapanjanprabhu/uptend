import { CONTROL_PLANE_URL } from "@/lib/config";
import { readCsrfToken } from "@/lib/csrf";

// The access-token cookie is deliberately short-lived (15 minutes — see
// access_token_ttl_minutes in the Control Plane's app/core/config.py) and
// nothing previously refreshed it, so any form left open longer than that
// got a bare 401 "not authenticated" on submit, silently, with whatever was
// typed lost. A single in-flight refresh (via the 14-day refresh cookie,
// scoped to /auth) shared across concurrent requests avoids a refresh storm
// if several calls 401 at once.
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const csrfToken = readCsrfToken();
      const response = await fetch(`${CONTROL_PLANE_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: csrfToken ? { "X-CSRF-Token": csrfToken } : {},
      });
      return response.ok;
    })();
    refreshInFlight.finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/** Client-side fetch to the Control Plane: sends cookies, and — for
 * mutating methods — the CSRF header the cookie-based session requires.
 * Server components should fetch the Control Plane directly instead (see
 * src/app/(dashboard)/layout.tsx) so they can use CONTROL_PLANE_INTERNAL_URL.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);

  if (method !== "GET" && method !== "HEAD") {
    const csrfToken = readCsrfToken();
    if (csrfToken) {
      headers.set("X-CSRF-Token", csrfToken);
    }
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
  }

  const requestInit: RequestInit = { ...init, method, headers, credentials: "include" };
  const response = await fetch(`${CONTROL_PLANE_URL}${path}`, requestInit);

  // Only the expired-access-token case (a bare 401 with no cookie at all —
  // see get_current_user in the Control Plane's app/api/deps.py) is worth
  // retrying. Skip /auth/* so a real login failure or an already-failed
  // refresh can't recurse into itself.
  if (response.status === 401 && !path.startsWith("/auth/")) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return fetch(`${CONTROL_PLANE_URL}${path}`, requestInit);
    }
  }

  return response;
}
