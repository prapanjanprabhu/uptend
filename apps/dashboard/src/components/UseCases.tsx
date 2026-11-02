import { CheckCircledIcon, CubeIcon, GlobeIcon, LayersIcon, LockClosedIcon } from "@radix-ui/react-icons";
import { Reveal } from "@/components/Reveal";
import styles from "@/components/usecases.module.css";

const APPS = [
  { name: "erp-web", meta: "windows-service · 2 instances", status: "Healthy", tone: "ok" },
  { name: "hr-portal", meta: "windows-service · 1 instance", status: "Healthy", tone: "ok" },
  { name: "billing-reports", meta: "windows-service · 2 instances", status: "Releasing", tone: "info" },
] as const;

const LOGS = [
  { time: "09:41:02", text: "email-worker started", ok: false },
  { time: "09:41:05", text: "queue-consumer healthy", ok: true },
  { time: "09:41:09", text: "report-builder recovered", ok: true },
] as const;

/** Use cases as a bento grid: one large featured card and two smaller ones, each
 * with a small preview of what that kind of workload looks like on Sentrix. */
export function UseCases() {
  return (
    <div className={styles.bento}>
      <Reveal className={styles.featured}>
        <article className={`${styles.card} ${styles.cardFeatured}`}>
          <header className={styles.cardHead}>
            <span className={styles.icon}>
              <LayersIcon width={20} height={20} />
            </span>
            <span className={styles.tag}>01</span>
          </header>
          <h3>Internal business apps</h3>
          <p>ERP, HR, billing and reporting tools that must stay up during working hours.</p>

          <div className={styles.window}>
            <div className={styles.windowBar}>
              <span />
              <span />
              <span />
              <em>applications</em>
            </div>
            <div className={styles.windowBody}>
              {APPS.map((app) => (
                <div key={app.name} className={styles.row}>
                  <span className={styles.rowIcon}>
                    <LayersIcon width={14} height={14} />
                  </span>
                  <span className={styles.rowText}>
                    <strong>{app.name}</strong>
                    <span>{app.meta}</span>
                  </span>
                  <span className={`${styles.pill} ${styles[app.tone]}`}>{app.status}</span>
                </div>
              ))}
            </div>
          </div>

          <ul className={styles.points}>
            <li>
              <CheckCircledIcon /> Zero-downtime releases
            </li>
            <li>
              <CheckCircledIcon /> Instant rollback
            </li>
            <li>
              <CheckCircledIcon /> Full audit trail
            </li>
          </ul>
        </article>
      </Reveal>

      <Reveal className={styles.sideTop} delay={80}>
        <article className={styles.card}>
          <header className={styles.cardHead}>
            <span className={styles.icon}>
              <GlobeIcon width={20} height={20} />
            </span>
            <span className={styles.tag}>02</span>
          </header>
          <h3>Web apps and APIs</h3>
          <p>Customer-facing services behind one central gateway with HTTPS.</p>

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

          <ul className={styles.points}>
            <li>
              <CheckCircledIcon /> Domain and certificate routing
            </li>
            <li>
              <CheckCircledIcon /> Scale to demand
            </li>
            <li>
              <CheckCircledIcon /> Self-healing instances
            </li>
          </ul>
        </article>
      </Reveal>

      <Reveal className={styles.sideBottom} delay={160}>
        <article className={styles.card}>
          <header className={styles.cardHead}>
            <span className={styles.icon}>
              <CubeIcon width={20} height={20} />
            </span>
            <span className={styles.tag}>03</span>
          </header>
          <h3>Workers and services</h3>
          <p>Background workers and long-running services on Windows or Linux.</p>

          <div className={styles.log}>
            {LOGS.map((line) => (
              <div key={line.time}>
                <span>{line.time}</span> {line.text}
                {line.ok ? <b> ✓</b> : null}
              </div>
            ))}
          </div>

          <ul className={styles.points}>
            <li>
              <CheckCircledIcon /> Windows Service or systemd
            </li>
            <li>
              <CheckCircledIcon /> Docker on Linux
            </li>
            <li>
              <CheckCircledIcon /> Logs in the browser
            </li>
          </ul>
        </article>
      </Reveal>
    </div>
  );
}
