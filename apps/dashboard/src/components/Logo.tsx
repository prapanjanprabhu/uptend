/** The Gwings mark: a flat, solid-green geometric "g" (ring bowl, straight stem and
 * a descender hook). Drawn as a vector so it stays crisp at any size. */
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
      {/* the bowl */}
      <circle cx="29" cy="28" r="14" fill="none" stroke="#16a34a" strokeWidth="8" />
      {/* the stem and descender hook */}
      <path
        d="M43 14 V44 C43 52 37 57 29 57 C23 57 18 55 14 51"
        fill="none"
        stroke="#16a34a"
        strokeWidth="8"
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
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
