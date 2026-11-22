import { GitHubLogoIcon, LinkedInLogoIcon, TwitterLogoIcon } from "@radix-ui/react-icons";
import type { SocialKind } from "@/lib/siteConfig";

/** Decorative icon for a social link; the link itself always carries a text label. */
export function SocialIcon({ kind, size = 18 }: { kind: SocialKind; size?: number }) {
  const props = { width: size, height: size, "aria-hidden": true } as const;
  if (kind === "github") return <GitHubLogoIcon {...props} />;
  if (kind === "linkedin") return <LinkedInLogoIcon {...props} />;
  return <TwitterLogoIcon {...props} />;
}
