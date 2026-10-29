import {
  ActivityLogIcon,
  CounterClockwiseClockIcon,
  MixerHorizontalIcon,
  RocketIcon,
} from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

const POINTS = [
  {
    icon: RocketIcon,
    title: "Deploy with confidence",
    text: "Validate, release and switch traffic only when the new version is healthy.",
  },
  {
    icon: MixerHorizontalIcon,
    title: "Scale in one step",
    text: "Set the number of instances and Healer converges to it.",
  },
  {
    icon: ActivityLogIcon,
    title: "Heal automatically",
    text: "Failed instances are restarted or replaced before users notice.",
  },
  {
    icon: CounterClockwiseClockIcon,
    title: "Roll back instantly",
    text: "Return to the previous release in seconds, with every change recorded.",
  },
];

const STATS = [
  { value: "6 / 6", label: "Servers online" },
  { value: "14", label: "Applications" },
  { value: "0", label: "Deploying" },
  { value: "0", label: "Failed today" },
];

const ROWS = [
  { app: "billing-api", release: "2.4.1", status: "Succeeded", tone: "ok", when: "2 min ago" },
  { app: "erp-web", release: "3.0.0", status: "In progress", tone: "busy", when: "Just now" },
  { app: "reports-worker", release: "1.9.0", status: "Succeeded", tone: "ok", when: "1 h ago" },
  { app: "hr-portal", release: "5.2.3", status: "Rolled back", tone: "warn", when: "3 h ago" },
];

/** A static, clean preview of the console next to a short capability list.
 * Server-rendered, no scripting. */
export function ProductShowcase() {
  return (
    <div className={w.showcase}>
      <ul className={w.showList}>
        {POINTS.map(({ icon: Icon, title, text }) => (
          <li key={title}>
            <Icon width={20} height={20} aria-hidden="true" />
            <div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ul>

      <div className={w.pvFrame} aria-hidden="true">
        <div className={w.pvChrome}>
          <i />
          <i />
          <i />
          <span>healer.yourcompany.com</span>
        </div>
        <div className={w.pvBody}>
          <div className={w.pvHeader}>
            <h4>Overview</h4>
            <span className={w.pvOk}>All systems operational</span>
          </div>

          <div className={w.pvStats}>
            {STATS.map((stat) => (
              <div key={stat.label}>
                <b>{stat.value}</b>
                <span>{stat.label}</span>
              </div>
            ))}
          </div>

          <table className={w.pvTable}>
            <thead>
              <tr>
                <th>Application</th>
                <th>Release</th>
                <th>Status</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.app}>
                  <td>{row.app}</td>
                  <td>{row.release}</td>
                  <td>
                    <span className={w.pvStatus} data-tone={row.tone}>
                      {row.status}
                    </span>
                  </td>
                  <td>{row.when}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
