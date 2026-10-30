import {
  ActivityLogIcon,
  CheckCircledIcon,
  ExclamationTriangleIcon,
  UpdateIcon,
} from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

const STAGES = [
  {
    label: "Monitor",
    icon: ActivityLogIcon,
    text: "Health checks run continuously on every instance of every application.",
  },
  {
    label: "Detect",
    icon: ExclamationTriangleIcon,
    text: "A failed check marks the instance as unhealthy within seconds.",
  },
  {
    label: "Restart",
    icon: UpdateIcon,
    text: "Healer restarts the instance, or replaces it with a fresh one.",
  },
  {
    label: "Verify",
    icon: CheckCircledIcon,
    text: "The instance must pass its checks before it takes traffic again. If recovery fails, you are alerted.",
  },
];

/** The self-healing loop as a ring. A dot travels clockwise and each stage
 * lights up as it arrives; the list on the right highlights in step. Pure CSS:
 * every stage uses the same 12 second animation, offset by 3 seconds. */
export function HealLoop() {
  return (
    <div className={w.loop}>
      <div className={w.loopRingWrap} aria-hidden="true">
        <div className={w.loopRing}>
          <span className={w.loopDotOrbit}>
            <i />
          </span>

          {STAGES.map(({ label, icon: Icon }, i) => (
            <span key={label} className={w.loopNode} data-pos={i} style={{ ["--i" as string]: i }}>
              <span className={w.loopIcon}>
                <Icon width={22} height={22} />
              </span>
              <b>{label}</b>
            </span>
          ))}

          <div className={w.loopCenter}>
            <strong>Self-healing</strong>
            <small>around the clock</small>
          </div>
        </div>
      </div>

      <ol className={w.loopList}>
        {STAGES.map(({ label, text }, i) => (
          <li key={label} style={{ ["--i" as string]: i }}>
            <span className={w.loopNum}>{i + 1}</span>
            <div>
              <h3>{label}</h3>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
