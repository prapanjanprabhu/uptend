import type { Metadata } from "next";
import Link from "next/link";
import { SiteArticle, type TocItem } from "@/components/SiteArticle";

export const metadata: Metadata = {
  title: { absolute: "Documentation · Uptend" },
  description: "How to install Uptend, connect servers, deploy applications and keep them healthy.",
};

const TOC: TocItem[] = [
  { id: "overview", label: "How Uptend works" },
  { id: "install", label: "Install the platform" },
  { id: "servers", label: "Connect a server" },
  { id: "deploy", label: "Deploy an application" },
  { id: "scale-heal", label: "Scale and self-healing" },
  { id: "rollback", label: "Roll back a release" },
  { id: "network", label: "Network and firewall" },
  { id: "access", label: "Roles and access" },
  { id: "operate", label: "Backups and operations" },
];

export default function DocsPage() {
  return (
    <SiteArticle
      eyebrow="Documentation"
      title="Run your applications with Uptend"
      lead="A short guide from a fresh install to a healthy, load-balanced application. The repository's docs folder has the full detail for every topic below."
      toc={TOC}
    >
      <section id="overview">
        <h2>How Uptend works</h2>
        <p>
          Uptend keeps two paths separate. The <b>management path</b> is you, the dashboard and the
          control plane: that is where deployments, health checks and rollbacks are decided. The{" "}
          <b>user-traffic path</b> is your visitors, one central Nginx gateway and your application
          instances. Uptend is never in the second path, so applications that are already deployed
          keep serving traffic even if the control plane is offline.
        </p>
        <p>
          A small <b>agent</b> runs on each server you manage. It connects <em>out</em> to the control
          plane, so a managed server never needs an inbound firewall rule. The control plane can only
          ask an agent to run a fixed set of built-in operations; there is no remote shell.
        </p>
      </section>

      <section id="install">
        <h2>Install the platform</h2>
        <p>
          With Docker, from the repository root:
        </p>
        <pre>
          <code>{`cp .env.example .env
make setup
make up
make bootstrap-admin`}</code>
        </pre>
        <p>
          The dashboard is then at <code>http://localhost:3000</code> and the control plane health
          check at <code>http://localhost:18081/health</code>. <code>make bootstrap-admin</code> creates
          the first administrator.
        </p>
        <p>
          No Docker? The <code>uptend-platform-setup</code> installer sets up the control plane, worker,
          dashboard and PostgreSQL as native Windows services or Linux systemd units, with an optional
          window for creating the first administrator.
        </p>
      </section>

      <section id="servers">
        <h2>Connect a server</h2>
        <ol>
          <li>Sign in and open <b>Servers</b>, then add the server.</li>
          <li>
            Copy the single-use <b>enrollment token</b>. It expires and can be revoked, and it is
            exchanged once for the agent&apos;s own long-lived credential.
          </li>
          <li>
            Install the agent on that server and enrol it with the token. Verify the downloaded
            binary against its published SHA-256 checksum first.
          </li>
          <li>The server shows as online as soon as its first heartbeat arrives.</li>
        </ol>
        <table>
          <thead>
            <tr>
              <th>Server type</th>
              <th>Needs</th>
              <th>Runs as</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Windows 10/11 or Windows Server</td>
              <td>Administrator access. Uptend installs Python for Django applications</td>
              <td>Windows Service</td>
            </tr>
            <tr>
              <td>Linux</td>
              <td>systemd, and a Docker daemon for the Docker adapter</td>
              <td>systemd unit</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section id="deploy">
        <h2>Deploy an application</h2>
        <p>
          Create an application and choose where its code comes from: a folder on the server, a
          Dockerfile, or a Docker image reference. Uptend then validates it (domain, secrets, ports,
          certificate pair, and that the folder, interpreter or Docker daemon really exist on the
          target) before anything is started.
        </p>
        <ul>
          <li>
            <b>Windows:</b> a Django application runs under Waitress as a low-privilege Windows
            Service, in a virtual environment built for that release.
          </li>
          <li>
            <b>Linux:</b> either a Docker container, or a Django application as an unprivileged systemd
            service.
          </li>
          <li>
            <b>Python:</b> pick a version from 3.9 to 3.15 and Uptend installs that Python on the
            server itself, checked against a pinned checksum and kept apart from the server&apos;s
            own Python. Applications on one server can use different versions. You can also point at
            a Python already installed on the server.
          </li>
        </ul>
        <p>
          Deployments are <b>blue-green</b>. The new release is built on separate ports and must pass
          its health checks before the gateway switches to it. If the build, a health check or the
          Nginx configuration test fails, traffic stays on the release that was already live.
        </p>
      </section>

      <section id="scale-heal">
        <h2>Scale and self-healing</h2>
        <p>
          Set a minimum and maximum replica count, then use <b>Scale</b> to choose how many instances
          run. Scaling up starts and health-checks each new instance before it receives traffic;
          scaling down drains an instance first so active requests are not dropped. You can spread an
          application across several servers.
        </p>
        <p>
          Health checks run continuously. After a run of consecutive failures an instance is taken out
          of the gateway and restarted; if that fails, a replacement is created. This is bounded by an
          attempt limit and a cooldown, and administrators are notified when the limit is reached.
        </p>
      </section>

      <section id="rollback">
        <h2>Roll back a release</h2>
        <p>
          Open the application and roll back to any earlier successful release. Uptend reuses that
          release&apos;s already-built code and goes through the same health-gated switch, so a bad
          rollback cannot take the application down either. Every deployment keeps a step-by-step
          timeline and a failure reason.
        </p>
      </section>

      <section id="network">
        <h2>Network and firewall</h2>
        <table>
          <thead>
            <tr>
              <th>Port</th>
              <th>Who connects</th>
              <th>Expose it?</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>3000 dashboard</td>
              <td>Administrators&apos; browsers</td>
              <td>To administrators</td>
            </tr>
            <tr>
              <td>8000 control plane</td>
              <td>Browsers and every agent (outbound from the agent)</td>
              <td>Yes, behind TLS in production</td>
            </tr>
            <tr>
              <td>8080 / 8443 gateway</td>
              <td>Your users</td>
              <td>Yes</td>
            </tr>
            <tr>
              <td>8100 gateway manager, 5432 PostgreSQL</td>
              <td>Internal services only</td>
              <td>Never</td>
            </tr>
          </tbody>
        </table>
        <p>
          Managed servers need only <em>outbound</em> access to the control plane&apos;s port.
        </p>
      </section>

      <section id="access">
        <h2>Roles and access</h2>
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Can</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Administrator</td>
              <td>Everything, including users, servers and the audit log</td>
            </tr>
            <tr>
              <td>Member</td>
              <td>
                Everything an Operator can do, plus add and manage servers and create and edit
                applications and their secrets. No users, audit log or database browser
              </td>
            </tr>
            <tr>
              <td>Operator</td>
              <td>
                View, deploy, scale, restart, stop and roll back existing applications. Cannot
                create or edit applications or their secrets
              </td>
            </tr>
            <tr>
              <td>Viewer</td>
              <td>View only</td>
            </tr>
          </tbody>
        </table>
        <p>
          Turn on two-step sign-in (any authenticator app) from your account settings. Administrators
          can make it compulsory for chosen roles. Every sign-in and permission-gated action is written
          to a tamper-evident audit log.
        </p>
      </section>

      <section id="operate">
        <h2>Backups and operations</h2>
        <p>
          <code>make backup</code> and <code>make restore</code> round-trip the database. Metrics are
          kept for seven days by default and logs are redacted for secrets before they leave the
          control plane. For upgrades, troubleshooting and the operations runbook, see the docs folder
          in the repository.
        </p>
        <p>
          Stuck on something? Check the <Link href="/welcome#faq">FAQ</Link> or{" "}
          <Link href="/contact">get in touch</Link>.
        </p>
      </section>
    </SiteArticle>
  );
}
