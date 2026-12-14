import { cache } from "react";
import { cookies } from "next/headers";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";

/** Username of the signed-in visitor, or null. Server-side only. Never throws:
 * an unreachable Control Plane simply means "not signed in" for the public
 * website. Cached per request, so the navbar and footer share one lookup. */
export const currentUsername = cache(async function currentUsername(): Promise<string | null> {
  const cookieHeader = cookies().toString();
  if (!cookieHeader) return null;
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/auth/me`, {
      headers: { cookie: cookieHeader },
      cache: "no-store",
    });
    if (!response.ok) return null;
    return (await response.json()).username ?? null;
  } catch {
    return null;
  }
});
