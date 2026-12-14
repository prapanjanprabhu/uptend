"use client";

import type { ReactNode } from "react";
import { useHasPermission } from "@/components/CurrentUserProvider";

/** Renders its children only for users who hold `permission`, and `fallback`
 * (nothing by default) for everyone else. A courtesy so people are not shown
 * buttons or forms that would be refused; the Control Plane API enforces
 * every permission regardless. */
export function Can({
  permission,
  children,
  fallback = null,
}: {
  permission: string;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useHasPermission(permission) ? <>{children}</> : <>{fallback}</>;
}
