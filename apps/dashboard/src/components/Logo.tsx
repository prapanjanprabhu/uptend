/** The Gwings mark: a capital "G" built from four green petals (the ring is split
 * into quarters, the top-right petal stops short to open the G and the lower-right
 * one carries the crossbar). Drawn as a vector so it stays crisp at any size. */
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
      {/* a capital G built from four petals: the opening is on the right and the lower-right petal carries the crossbar */}
      <path d="M4.09 29.8 A28 28 0 0 1 29.8 4.09 L29.8 19.19 A13 13 0 0 0 19.19 29.8 Z" fill="#22c55e" stroke="#22c55e" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M34.2 4.09 A28 28 0 0 1 54.06 14.76 L42.24 24 A13 13 0 0 0 34.2 19.19 Z" fill="#4ade80" stroke="#4ade80" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M29.8 59.91 A28 28 0 0 1 4.09 34.2 L19.19 34.2 A13 13 0 0 0 29.8 44.81 Z" fill="#15803d" stroke="#15803d" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M34.2 34.2 H60 V44.2 H60 A28 28 0 0 1 34.2 59.91 L34.2 44.81 A13 13 0 0 0 44.81 44.2 H34.2 Z" fill="#16a34a" stroke="#16a34a" strokeWidth="2.4" strokeLinejoin="round" />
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
