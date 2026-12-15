"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRightIcon } from "@radix-ui/react-icons";
import { NAV_ITEMS } from "@/lib/nav";

const SEGMENT_LABELS: Record<string, string> = {
  new: "New",
  edit: "Edit",
  security: "Security",
  license: "Licence",
  ...Object.fromEntries(NAV_ITEMS.map((item) => [item.href.slice(1), item.label])),
};

// UUIDs and numeric ids read as noise in a trail; show "Details" instead.
const ID_LIKE = /^([0-9a-f]{8}-[0-9a-f-]{27}|\d+)$/i;

function labelFor(segment: string): string {
  const known = SEGMENT_LABELS[segment];
  if (known) return known;
  if (ID_LIKE.test(segment)) return "Details";
  return decodeURIComponent(segment);
}

/** Trail above the page title on nested pages (Servers › Details). Top-level
 * pages already say where you are in the title and the navigation rail, so
 * they get none. */
export function Breadcrumbs() {
  const pathname = usePathname() ?? "/";
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;

  return (
    <nav aria-label="Breadcrumb">
      <ol className="uptend-breadcrumbs">
        {segments.map((segment, index) => {
          const href = `/${segments.slice(0, index + 1).join("/")}`;
          const last = index === segments.length - 1;
          return (
            <Fragment key={href}>
              {index > 0 && (
                <li className="uptend-breadcrumbs-separator" aria-hidden="true">
                  <ChevronRightIcon width={12} height={12} />
                </li>
              )}
              <li>
                {last ? (
                  <span aria-current="page">{labelFor(segment)}</span>
                ) : (
                  <Link href={href}>{labelFor(segment)}</Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
