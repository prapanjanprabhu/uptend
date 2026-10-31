"use client";

import type { ReactNode } from "react";
import { useHasPermission } from "@/components/CurrentUserProvider";

/** Renders its children only for users who hold `permission`. A courtesy so
 * people are not shown buttons that would be refused; the Control Plane API
 * enforces every permission regardless. */
export function Can({ permission, children }: { permission: string; children: ReactNode }) {
  return useHasPermission(permission) ? <>{children}</> : null;
}
