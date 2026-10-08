"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Avatar,
  Badge,
  Box,
  Dialog,
  Flex,
  IconButton,
  ScrollArea,
  Text,
  Tooltip,
} from "@radix-ui/themes";
import {
  ActivityLogIcon,
  ArchiveIcon,
  Component1Icon,
  CounterClockwiseClockIcon,
  Cross1Icon,
  DashboardIcon,
  DoubleArrowLeftIcon,
  DoubleArrowRightIcon,
  GearIcon,
  HamburgerMenuIcon,
  LockClosedIcon,
  PersonIcon,
  RocketIcon,
  StackIcon,
} from "@radix-ui/react-icons";
import { Logo } from "@/components/Logo";
import { LogoutButton } from "@/components/LogoutButton";
import { PendingApprovalsBadge } from "@/components/PendingApprovalsBadge";
import { NAV_ITEMS } from "@/lib/nav";
import { hasPermission } from "@/lib/permissions";
import type { CurrentUser } from "@/lib/types";

const OVERVIEW_ITEM = { href: "/", label: "Overview", description: "At-a-glance system status." };

// One icon per nav destination — keyed by href rather than baked into
// lib/nav.ts's data shape, so that module stays plain data usable outside
// a React/JSX context.
const NAV_ICONS: Record<
  string,
  React.ComponentType<{ width?: number | string; height?: number | string }>
> = {
  "/": DashboardIcon,
  "/servers": StackIcon,
  "/applications": Component1Icon,
  "/deployments": RocketIcon,
  "/health": ActivityLogIcon,
  "/certificates": LockClosedIcon,
  "/audit-log": CounterClockwiseClockIcon,
  "/users": PersonIcon,
  "/db": ArchiveIcon,
  "/settings": GearIcon,
};

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavList({
  user,
  onNavigate,
  collapsed,
}: {
  user: CurrentUser;
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const pathname = usePathname();
  const items = [
    OVERVIEW_ITEM,
    ...NAV_ITEMS.filter((item) => !item.permission || hasPermission(user.roles, item.permission)),
  ];

  return (
    <Flex direction="column" gap="1" aria-label="Main navigation" asChild>
      <nav>
        {items.map((item) => {
          const active = isActive(pathname ?? "", item.href);
          const Icon = NAV_ICONS[item.href] ?? DashboardIcon;
          // Collapsed: the tooltip carries the name itself, since the label
          // text is hidden. Expanded: the label is already visible, so the
          // tooltip instead adds the longer description on hover.
          const tooltipContent = collapsed ? item.label : item.description;
          return (
            <Tooltip key={item.href} content={tooltipContent} side="right" delayDuration={400}>
              <Link
                href={item.href}
                onClick={onNavigate}
                className="healer-rail-link"
                data-active={active || undefined}
                aria-current={active ? "page" : undefined}
              >
                <Icon width={16} height={16} />
                {!collapsed && (
                  <Text
                    size="2"
                    weight={active ? "bold" : "medium"}
                    className="healer-rail-link-label"
                  >
                    {item.label}
                  </Text>
                )}
                {item.href === "/approvals" && <PendingApprovalsBadge />}
              </Link>
            </Tooltip>
          );
        })}
      </nav>
    </Flex>
  );
}

function UserCard({ user, collapsed }: { user: CurrentUser; collapsed?: boolean }) {
  const initial = user.username.charAt(0).toUpperCase();
  if (collapsed) {
    return (
      <Box className="healer-user-card healer-user-card-collapsed">
        <Flex direction="column" align="center" gap="2">
          <Tooltip content={user.username} side="right">
            <Avatar size="2" radius="full" fallback={initial} variant="solid" />
          </Tooltip>
          <LogoutButton iconOnly />
        </Flex>
      </Box>
    );
  }
  return (
    <Box className="healer-user-card">
      <Flex align="center" gap="2" mb="2">
        <Avatar size="2" radius="full" fallback={initial} variant="solid" />
        <Box style={{ minWidth: 0, flex: 1 }}>
          <Text
            as="div"
            size="2"
            weight="medium"
            style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {user.username}
          </Text>
          <Flex gap="1" wrap="wrap" mt="1">
            {user.roles.map((role) => (
              <Badge key={role} variant="soft" size="1">
                {role}
              </Badge>
            ))}
          </Flex>
        </Box>
      </Flex>
      <LogoutButton />
    </Box>
  );
}

/** The Healer app shell: a persistent icon-accented rail on md+ viewports,
 * collapsing to a sticky top bar with a slide-in Radix Dialog drawer below
 * that — one structure, two responsive presentations, rather than the same
 * nav simply reflowing horizontally at the old single breakpoint.
 */
const RAIL_COLLAPSE_KEY = "healer.rail.collapsed";

export function AppShell({ user, children }: { user: CurrentUser; children: React.ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(RAIL_COLLAPSE_KEY) === "1");
    } catch {
      // Private browsing / blocked storage — default to expanded.
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(RAIL_COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // Best-effort only — per-viewer convenience, not shared state.
      }
      return next;
    });
  }

  return (
    <div className="healer-shell">
      <Box className="healer-rail" data-collapsed={collapsed || undefined} asChild>
        <aside aria-label="Sidebar">
          <Flex direction="column" style={{ height: "100%" }}>
            <Flex align="center" justify="between" className="healer-brand-block">
              {!collapsed ? (
                <Box>
                  <Logo iconSize={24} />
                  <Text as="div" size="1" color="gray" mt="1">
                    V1 — deployment &amp; app management
                  </Text>
                </Box>
              ) : (
                <Logo iconOnly iconSize={24} />
              )}
              <Tooltip content={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="right">
                <IconButton
                  variant="ghost"
                  color="gray"
                  size="1"
                  onClick={toggleCollapsed}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                >
                  {collapsed ? (
                    <DoubleArrowRightIcon width={14} height={14} />
                  ) : (
                    <DoubleArrowLeftIcon width={14} height={14} />
                  )}
                </IconButton>
              </Tooltip>
            </Flex>
            <ScrollArea type="auto" scrollbars="vertical" style={{ flex: 1 }}>
              <Box px="2" py="2">
                <NavList user={user} collapsed={collapsed} />
              </Box>
            </ScrollArea>
            <Box className="healer-rail-footer">
              <UserCard user={user} collapsed={collapsed} />
            </Box>
          </Flex>
        </aside>
      </Box>

      <Flex direction="column" className="healer-content-column">
        <Flex asChild align="center" justify="between" className="healer-topbar">
          <header>
            <Flex align="center" gap="2">
              <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
                <Dialog.Trigger>
                  <IconButton
                    variant="soft"
                    color="gray"
                    className="healer-hamburger"
                    aria-label="Open navigation menu"
                  >
                    <HamburgerMenuIcon width="18" height="18" />
                  </IconButton>
                </Dialog.Trigger>
                <Dialog.Content className="healer-drawer" aria-describedby={undefined}>
                  <Flex justify="between" align="center" mb="4">
                    <Dialog.Title size="4" mb="0">
                      <Logo iconSize={22} />
                    </Dialog.Title>
                    <Dialog.Close>
                      <IconButton variant="soft" color="gray" aria-label="Close navigation menu">
                        <Cross1Icon />
                      </IconButton>
                    </Dialog.Close>
                  </Flex>
                  <NavList user={user} onNavigate={() => setDrawerOpen(false)} />
                  <Box mt="5">
                    <UserCard user={user} />
                  </Box>
                </Dialog.Content>
              </Dialog.Root>
              <Logo iconSize={22} />
            </Flex>
          </header>
        </Flex>

        <main id="main-content" className="healer-main">
          {children}
        </main>
      </Flex>
    </div>
  );
}
