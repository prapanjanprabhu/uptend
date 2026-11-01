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
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CommandPalette } from "@/components/CommandPalette";
import { Logo } from "@/components/Logo";
import { LogoutButton } from "@/components/LogoutButton";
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

// The navigation is grouped the way an admin console is: what you run, how it
// is doing, and who may do what. A group with no visible items is dropped, so a
// Viewer never sees an empty "Administration" heading.
const NAV_GROUPS: { label: string; hrefs: string[] }[] = [
  { label: "Manage", hrefs: ["/", "/servers", "/applications", "/deployments"] },
  { label: "Operate", hrefs: ["/health", "/reports", "/certificates"] },
  { label: "Administration", hrefs: ["/audit-log", "/users", "/db", "/settings"] },
];

function visibleItems(user: CurrentUser) {
  return [
    OVERVIEW_ITEM,
    ...NAV_ITEMS.filter(
      (item) =>
        !item.permission || hasPermission(user.roles, item.permission, user.is_platform ?? true),
    ),
  ];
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
  const items = visibleItems(user);
  const groups = NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.hrefs
      .map((href) => items.find((item) => item.href === href))
      .filter((item): item is (typeof items)[number] => item !== undefined),
  })).filter((group) => group.items.length > 0);

  return (
    <nav aria-label="Main navigation">
      {groups.map((group, index) => (
        <div key={group.label} className="healer-nav-group">
          {collapsed ? (
            index > 0 && <div className="healer-nav-group-divider" role="presentation" />
          ) : (
            <p className="healer-nav-group-label">{group.label}</p>
          )}
          <Flex direction="column" gap="1">
            {group.items.map((item) => {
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
                        weight={active ? "bold" : "regular"}
                        className="healer-rail-link-label"
                      >
                        {item.label}
                      </Text>
                    )}
                  </Link>
                </Tooltip>
              );
            })}
          </Flex>
        </div>
      ))}
    </nav>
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

/** The Gwings app shell: a command bar across the top (brand, page search,
 * theme, account), a grouped navigation rail on md+ viewports, and the page
 * canvas. Below 1024px the rail becomes a slide-in Radix Dialog drawer opened
 * from the command bar — one structure, two responsive presentations.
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

  const initial = user.username.charAt(0).toUpperCase();

  return (
    <div className="healer-shell">
      <Flex asChild align="center" className="healer-commandbar">
        <header>
          <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
            <Dialog.Trigger>
              <button
                type="button"
                className="healer-commandbar-icon healer-hamburger"
                aria-label="Open navigation menu"
              >
                <HamburgerMenuIcon width="18" height="18" />
              </button>
            </Dialog.Trigger>
            <Dialog.Content className="healer-drawer" aria-describedby={undefined}>
              <Flex justify="between" align="center" mb="4">
                <Dialog.Title size="4" mb="0">
                  <Logo iconSize={34} />
                </Dialog.Title>
                <Dialog.Close>
                  <IconButton variant="soft" color="gray" aria-label="Close navigation menu">
                    <Cross1Icon />
                  </IconButton>
                </Dialog.Close>
              </Flex>
              <ScrollArea type="auto" scrollbars="vertical" style={{ flex: 1 }}>
                <NavList user={user} onNavigate={() => setDrawerOpen(false)} />
              </ScrollArea>
              <Box mt="4">
                <UserCard user={user} />
              </Box>
            </Dialog.Content>
          </Dialog.Root>

          <Link href="/" className="healer-commandbar-brand" aria-label="Gwings home">
            <Logo iconSize={40} />
            <span className="healer-commandbar-divider" aria-hidden="true" />
            <span className="healer-commandbar-product">Console</span>
          </Link>

          <CommandPalette
            items={visibleItems(user).map(({ href, label, description }) => ({
              href,
              label,
              description,
            }))}
          />

          <div className="healer-commandbar-actions">
            <Link href="/welcome" className="healer-commandbar-link">
              Home
            </Link>
            <Tooltip content={user.username}>
              <span className="healer-commandbar-avatar" aria-hidden="true">
                {initial}
              </span>
            </Tooltip>
          </div>
        </header>
      </Flex>

      <div className="healer-body">
        <Box className="healer-rail" data-collapsed={collapsed || undefined} asChild>
          <aside aria-label="Sidebar">
            <Flex direction="column" style={{ height: "100%" }}>
              <Flex align="center" justify="between" className="healer-brand-block">
                {!collapsed && (
                  <span className="healer-rail-caption">V1 — deployment &amp; app management</span>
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
                <Box px="2" pb="2">
                  <NavList user={user} collapsed={collapsed} />
                </Box>
              </ScrollArea>
              <Box className="healer-rail-footer">
                <UserCard user={user} collapsed={collapsed} />
              </Box>
            </Flex>
          </aside>
        </Box>

        <div className="healer-content-column">
          <main id="main-content" className="healer-main">
            <Breadcrumbs />
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
