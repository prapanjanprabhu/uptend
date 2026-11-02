import { CheckIcon, CubeIcon, GlobeIcon, LayersIcon, LockClosedIcon } from "@radix-ui/react-icons";
import { Reveal } from "@/components/Reveal";
import styles from "@/components/usecases.module.css";

const APPS = [
  { name: "erp-web", status: "Healthy", tone: "ok" },
  { name: "hr-portal", status: "Healthy", tone: "ok" },
  { name: "billing-reports", status: "Releasing", tone: "info" },
] as const;

const LOGS = [
  { time: "09:41:02", text: "email-worker started", ok: false },
  { time: "09:41:05", text: "queue-consumer healthy", ok: true },
  { time: "09:41:09", text: "report-builder recovered", ok: true },
] as const;

/** Use cases as three equal cards. Each has an illustrated top that shows what that
 * kind of workload looks like on Sentrix, then the title, a line of description and
 * the three things it gets. */
export function UseCases() {
  return (
    <div className={styles.grid}>
      <Reveal>
        <article className={styles.card}>
          <div className={`${styles.art} ${styles.artViolet}`}>
            <div className={styles.apps}>
              {APPS.map((app) => (
                <div key={app.name} className={styles.app}>
                  <span className={styles.appDot} data-tone={app.tone} />
                  <b>{app.name}</b>
                  <span className={`${styles.pill} ${styles[app.tone]}`}>{app.status}</span>
                </div>
              ))}
            </div>
          </div>
          <div className={styles.body}>
            <span className={styles.eyebrow}>
              <span className={styles.icon}>
                <LayersIcon width={16} height={16} />
              </span>
              For internal teams
            </span>
            <h3>Internal business apps</h3>
            <p>ERP, HR, billing and reporting tools that must stay up during working hours.</p>
            <ul className={styles.list}>
              <li>
                <CheckIcon /> Zero-downtime releases
              </li>
              <li>
                <CheckIcon /> Instant rollback
              </li>
              <li>
                <CheckIcon /> Full audit trail
              </li>
            </ul>
          </div>
        </article>
      </Reveal>

      <Reveal delay={80}>
        <article className={styles.card}>
          <div className={`${styles.art} ${styles.artGreen}`}>
            <div className={styles.route}>
              <span className={styles.domain}>
                <LockClosedIcon width={13} height={13} /> app.example.com
              </span>
              <span className={styles.line} />
              <span className={styles.instances}>
                <i />
                <i />
                <i />
              </span>
            </div>
          </div>
          <div className={styles.body}>
            <span className={styles.eyebrow}>
              <span className={styles.icon}>
                <GlobeIcon width={16} height={16} />
              </span>
              For your customers
            </span>
            <h3>Web apps and APIs</h3>
            <p>Customer-facing services behind one central gateway with HTTPS.</p>
            <ul className={styles.list}>
              <li>
                <CheckIcon /> Domain and certificate routing
              </li>
              <li>
                <CheckIcon /> Scale to demand
              </li>
              <li>
                <CheckIcon /> Self-healing instances
              </li>
            </ul>
          </div>
        </article>
      </Reveal>

      <Reveal delay={160}>
        <article className={styles.card}>
          <div className={`${styles.art} ${styles.artDark}`}>
            <div className={styles.log}>
              {LOGS.map((line) => (
                <div key={line.time}>
                  <span>{line.time}</span> {line.text}
                  {line.ok ? <b> ✓</b> : null}
                </div>
              ))}
            </div>
          </div>
          <div className={styles.body}>
            <span className={styles.eyebrow}>
              <span className={styles.icon}>
                <CubeIcon width={16} height={16} />
              </span>
              For background work
            </span>
            <h3>Workers and services</h3>
            <p>Background workers and long-running services on Windows or Linux.</p>
            <ul className={styles.list}>
              <li>
                <CheckIcon /> Windows Service or systemd
              </li>
              <li>
                <CheckIcon /> Docker on Linux
              </li>
              <li>
                <CheckIcon /> Logs in the browser
              </li>
            </ul>
          </div>
        </article>
      </Reveal>
    </div>
  );
}
