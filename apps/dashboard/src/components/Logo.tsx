/** The Gwings mark: a single green lowercase "g" (ring bowl, straight stem and a
 * descender hook), drawn with strokes so it stays crisp at any size. The same
 * shapes render the favicon and the PNG logos in /public. */
export function LogoMark({
  size = 26,
  title,
}: {
  /** Rendered width and height in px (the mark is square). */
  size?: number;
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      className="healer-logo-mark"
    >
      <defs>
        <linearGradient id="gw-green" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6ee7a0" />
          <stop offset="0.5" stopColor="#16a34a" />
          <stop offset="1" stopColor="#0f6b34" />
        </linearGradient>
        <linearGradient id="gw-feather" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#bbf7d0" />
          <stop offset="1" stopColor="#22c55e" />
        </linearGradient>
      </defs>
      {/* the bowl and stem */}
      <circle cx="28" cy="27" r="14.5" fill="none" stroke="url(#gw-green)" strokeWidth="9" />
      <path d="M45 11 V40" stroke="url(#gw-green)" strokeWidth="9" strokeLinecap="round" fill="none" />
      {/* the descender, swept into a wing */}
      <path
        d="M40.5 38 H49.5 C49.5 52 40 60 24 60 C17 60 11 58 6 53 C14 55 20 54 25 51 C36 46 40.5 46 40.5 38 Z"
        fill="url(#gw-green)"
      />
      {/* a feather */}
      <path d="M50 30 C57 26 60 20 60 12 C54 14 50 20 50 30Z" fill="url(#gw-feather)" opacity="0.9" />
    </svg>
  );
}

export function Logo({
  iconOnly = false,
  iconSize = 26,
  textClassName = "",
}: {
  iconOnly?: boolean;
  /** Overall size hint in px; the square mark is drawn slightly larger than it. */
  iconSize?: number;
  textClassName?: string;
}) {
  return (
    <span className="healer-logo">
      <LogoMark size={Math.round(iconSize * 1.1)} title={iconOnly ? "Gwings" : undefined} />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}><b>g</b>wings</span>}
    </span>
  );
}
