import { CubeIcon } from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

const STAGES = [
  {
    label: "Monitor",
    text: "Health checks run continuously on every instance of every application.",
  },
  {
    label: "Detect",
    text: "A failed check marks the instance as unhealthy within seconds.",
  },
  {
    label: "Restart",
    text: "Healer restarts the instance, or replaces it with a fresh one.",
  },
  {
    label: "Verify",
    text: "The instance must pass its checks before it takes traffic again. If recovery fails, you are alerted.",
  },
];

const LOG = [
  { time: "09:41:00", text: "Health check passed", tone: "ok" },
  { time: "09:41:03", text: "Health check failed", tone: "fail" },
  { time: "09:41:04", text: "Restarting instance", tone: "heal" },
  { time: "09:41:09", text: "Checks passed, back in service", tone: "ok" },
];

const BEAT =
  "M0 40H40L46 40L52 18L60 62L68 6L76 40H130L136 40L142 20L150 60L158 10L166 40H220L226 40L232 18L240 62L248 8L256 40H300";
const FLAT = "M0 40H300";

/** A live instance monitor. Every 12 seconds it replays one recovery: the
 * status, heartbeat, event log and progress bar all change in step with the
 * four stages listed beside it. Pure CSS: each stage owns a 3 second window. */
export function HealLoop() {
  return (
    <div className={w.loop}>
      <div className={w.mon} aria-hidden="true">
        <div className={w.monHead}>
          <span className={w.monIcon}>
            <CubeIcon width={20} height={20} />
          </span>
          <span className={w.monTitle}>
            <b>erp-web#2</b>
            <small>windows-service · release 3.0.0</small>
          </span>
          <span className={w.monStates}>
            <span className={w.monOk} style={{ ["--i" as string]: 0 }}>
              Healthy
            </span>
            <span className={w.monFail} style={{ ["--i" as string]: 1 }}>
              Failed
            </span>
            <span className={w.monHeal} style={{ ["--i" as string]: 2 }}>
              Restarting
            </span>
            <span className={w.monOk} style={{ ["--i" as string]: 3 }}>
              Healthy
            </span>
          </span>
        </div>

        <div className={w.monChart}>
          {[
            { d: BEAT, kind: "ok", i: 0 },
            { d: FLAT, kind: "fail", i: 1 },
            { d: FLAT, kind: "heal", i: 2 },
            { d: BEAT, kind: "ok", i: 3 },
          ].map(({ d, kind, i }) => (
            <svg
              key={i}
              viewBox="0 0 300 80"
              preserveAspectRatio="none"
              className={w.monLine}
              data-kind={kind}
              style={{ ["--i" as string]: i }}
            >
              <path d={d} pathLength={300} />
            </svg>
          ))}
        </div>

        <ul className={w.monLog}>
          {LOG.map((line, i) => (
            <li key={line.time} data-tone={line.tone} data-n={i}>
              <i />
              <time>{line.time}</time>
              <span>{line.text}</span>
            </li>
          ))}
        </ul>

        <div className={w.monSteps}>
          {STAGES.map((stage, i) => (
            <span key={stage.label} data-n={i}>
              <i />
              <small>{stage.label}</small>
            </span>
          ))}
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
