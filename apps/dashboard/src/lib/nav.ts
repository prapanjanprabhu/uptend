export interface NavItem {
  href: string;
  label: string;
  description: string;
  // Omitted means every authenticated user sees this item. Mirrors
  // src/lib/permissions.ts's permission names.
  permission?: string;
}

export const NAV_ITEMS: NavItem[] = [
  {
    href: "/servers",
    label: "Servers",
    description: "Register and manage Windows and Linux application servers.",
  },
  {
    href: "/applications",
    label: "Applications",
    description: "Connect an application folder or Git repository.",
  },
  {
    href: "/deployments",
    label: "Deployments",
    description: "Deploy releases, choose instance counts, roll back.",
  },
  {
    href: "/incidents",
    label: "Incidents",
    description: "Service problems, what the platform tried, and how each ended.",
  },
  {
    href: "/approvals",
    label: "Approvals",
    description: "Risky actions waiting for a second person to approve them.",
  },
  {
    href: "/automation",
    label: "Automation",
    description: "Scheduled jobs, notification channels and alert rules.",
  },
  {
    href: "/health",
    label: "Health",
    description: "Instance health, CPU/RAM/disk, and live/recent logs.",
  },
  {
    href: "/reports",
    label: "Reports",
    description: "Uptime, incidents, deployments, capacity and cost.",
  },
  {
    href: "/certificates",
    label: "Certificates",
    description: "Reference existing HTTPS certificate and key paths.",
  },
  {
    href: "/audit-log",
    label: "Audit Log",
    description: "History of administrative actions.",
    permission: "view_audit",
  },
  {
    href: "/users",
    label: "Users",
    description: "Manage administrator accounts and roles.",
    permission: "manage_users",
  },
  {
    href: "/db",
    label: "Database",
    description: "Browse every table; edit or delete rows on operational tables.",
    permission: "manage_db",
  },
  {
    href: "/settings",
    label: "Settings",
    description: "Your account and operational settings.",
  },
];
