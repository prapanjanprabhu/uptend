/** The Gwings mark: four green leaves in a 2x2 cluster, each in its own shade.
 * Drawn as a vector so it stays crisp at any size. */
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
      {/* four leaves */}
      <path d="M5 5 H18 A13 13 0 0 1 31 18 V31 H18 A13 13 0 0 1 5 18 Z" fill="#22c55e" />
      <path d="M59 5 V18 A13 13 0 0 1 46 31 H33 V18 A13 13 0 0 1 46 5 Z" fill="#4ade80" />
      <path d="M31 33 V46 A13 13 0 0 1 18 59 H5 V46 A13 13 0 0 1 18 33 Z" fill="#15803d" />
      <path d="M33 33 H46 A13 13 0 0 1 59 46 V59 H46 A13 13 0 0 1 33 46 Z" fill="#16a34a" />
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
