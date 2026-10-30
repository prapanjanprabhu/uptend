import { CheckIcon, Cross2Icon } from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

const ROWS = [
  {
    task: "Deploy a release",
    manual: "Copy files, restart services and hope nothing breaks.",
    healer: "Validate, release and switch traffic only when the new version is healthy.",
  },
  {
    task: "Scale up or down",
    manual: "Edit configuration and start processes on each server.",
    healer: "Set the instance count once and Healer converges to it.",
  },
  {
    task: "Recover from a crash",
    manual: "Wait for someone to notice, then log in and restart it.",
    healer: "Failed instances are restarted or replaced automatically.",
  },
  {
    task: "Roll back a bad release",
    manual: "Rebuild or restore the old version under pressure.",
    healer: "Switch back to the previous release in seconds.",
  },
  {
    task: "Know what changed",
    manual: "Dig through chat history and server logs.",
    healer: "Every deploy, scale and rollback is in one audit log.",
  },
];

/** Plain side-by-side comparison: the same five jobs done by hand and with
 * Healer. Server-rendered, no scripting. */
export function Comparison() {
  return (
    <div className={w.cmp}>
      <div className={w.cmpHead} aria-hidden="true">
        <span />
        <span>Doing it by hand</span>
        <span>With Healer</span>
      </div>

      {ROWS.map((row) => (
        <div key={row.task} className={w.cmpRow}>
          <h3 className={w.cmpTask}>{row.task}</h3>
          <p className={w.cmpManual} data-label="By hand">
            <Cross2Icon aria-hidden="true" />
            <span>{row.manual}</span>
          </p>
          <p className={w.cmpHealer} data-label="With Healer">
            <CheckIcon aria-hidden="true" />
            <span>{row.healer}</span>
          </p>
        </div>
      ))}
    </div>
  );
}
