import Image from "next/image";

// The infinity mark is its own asset with no text baked in (unlike
// healer-logo-dark.png, which flattens mark+wordmark+tagline into one
// image — fine for a fixed-size favicon, but the tagline reads as an
// illegible smudge at UI chrome sizes and can't be resized independently).
// Building the lockup as icon + real text instead keeps it crisp at any
// size and lets each usage size the wordmark on its own.
export function Logo({
  iconOnly = false,
  iconSize = 26,
  textClassName = "",
}: {
  iconOnly?: boolean;
  iconSize?: number;
  textClassName?: string;
}) {
  return (
    <span className="healer-logo">
      <Image
        src="/healer-infinity.png"
        alt={iconOnly ? "Healer" : ""}
        width={iconSize}
        height={Math.round(iconSize / 2)}
        priority
      />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}>Healer</span>}
    </span>
  );
}
