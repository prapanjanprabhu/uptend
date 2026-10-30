/** The Healer infinity mark: a glossy silver-lavender ribbon with a violet-blue
 * glow through the centre, drawn as a vector so it stays crisp at any size and
 * uses the brand colours. The same shapes are used to render the favicon and
 * the PNG logo files in /public. */
export function InfinityMark({
  size = 26,
  title,
}: {
  /** Rendered height in px; the mark is twice as wide as it is tall. */
  size?: number;
  title?: string;
}) {
  return (
    <svg
      viewBox="16 8 88 44"
      width={size * 2}
      height={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      className="healer-logo-mark"
    >
      <defs>
        <linearGradient id="hm-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f3effd" />
          <stop offset="0.35" stopColor="#b9a4ee" />
          <stop offset="0.7" stopColor="#6633cc" />
          <stop offset="1" stopColor="#3b1a82" />
        </linearGradient>
        <linearGradient id="hm-glow" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#3b82f6" />
        </linearGradient>
        <filter id="hm-blur" x="-20%" y="-40%" width="140%" height="180%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>
      <path
        d="M60 30C72 14 94 14 94 30C94 46 72 46 60 30C48 14 26 14 26 30C26 46 48 46 60 30Z"
        fill="none"
        stroke="url(#hm-body)"
        strokeWidth="8.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M60 30C72 14 94 14 94 30C94 46 72 46 60 30C48 14 26 14 26 30C26 46 48 46 60 30Z"
        fill="none"
        stroke="url(#hm-glow)"
        strokeWidth="3"
        strokeLinejoin="round"
        opacity="0.95"
        filter="url(#hm-blur)"
      />
      <path
        d="M60 30C72 14 94 14 94 30C94 46 72 46 60 30C48 14 26 14 26 30C26 46 48 46 60 30Z"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.2"
        strokeLinejoin="round"
        opacity="0.55"
        transform="translate(0 -2.4)"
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
  /** Width of the mark in px (it is drawn twice as wide as tall). */
  iconSize?: number;
  textClassName?: string;
}) {
  return (
    <span className="healer-logo">
      <InfinityMark size={Math.round(iconSize / 2)} title={iconOnly ? "Healer" : undefined} />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}>Healer</span>}
    </span>
  );
}
