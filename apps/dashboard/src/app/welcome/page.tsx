import Link from "next/link";
import type { Metadata } from "next";
import {
  ActivityLogIcon,
  ArrowRightIcon,
  CheckCircledIcon,
  CounterClockwiseClockIcon,
  LockClosedIcon,
  MixerHorizontalIcon,
  RocketIcon,
  StackIcon,
  UpdateIcon,
} from "@radix-ui/react-icons";
import { ContinueCard } from "@/components/ContinueCard";
import { SiteFooter, SiteNav } from "@/components/SiteChrome";
import s from "@/components/site.module.css";
import w from "@/components/welcome.module.css";
import { currentUsername } from "@/lib/siteAuth";

export const metadata: Metadata = {
  title: "Deploy, scale and heal your applications",
  description:
    "Healer is a self-hosted platform to deploy, scale, monitor and automatically heal applications on Windows and Linux servers.",
};

const FEATURES = [
  {
    icon: StackIcon,
    title: "Every server, one console",
    text: "Register Windows and Linux hosts, enroll a lightweight agent and manage them all from one dashboard.",
  },
  {
    icon: RocketIcon,
    title: "One-click deployments",
    text: "Connect a folder or Git repository, validate it, and deploy with blue-green release switching.",
  },
  {
    icon: MixerHorizontalIcon,
    title: "Scale on demand",
    text: "Set the instance count within your minimum and maximum, and Healer converges to it.",
  },
  {
    icon: CounterClockwiseClockIcon,
    title: "Instant rollbacks",
    text: "Return to the previous release in seconds, with every deploy and rollback on record.",
  },
  {
    icon: ActivityLogIcon,
    title: "Health, metrics and logs",
    text: "Live CPU, memory and disk, per-instance health, and recent logs in the browser.",
  },
  {
    icon: LockClosedIcon,
    title: "Secure by default",
    text: "Role-based access, two-step sign-in, encrypted secrets and a tamper-evident audit log.",
  },
];

const STEPS = [
  {
    title: "Enroll a server",
    text: "Register a host and run the one-time command. The agent connects outward, so no inbound ports.",
    code: "$ healer-agent enroll \\\n    --token ••••-••••",
  },
  {
    title: "Connect your app",
    text: "Describe it in a small healer.yaml. Healer validates it before anything ships.",
    code: "name: erp-web\nadapter: linux-docker\nhealth: { path: /health }",
  },
  {
    title: "Deploy and relax",
    text: "Pick how many instances to run. Healer routes traffic, watches health and heals failures.",
    code: "✓ release 2.4.1 live\n✓ 3/3 instances healthy",
  },
];

const FAQ = [
  {
    q: "Does Healer sit in my application's request path?",
    a: "No. Healer is the management system. Users reach your apps through one central Nginx gateway, so if the control plane is offline your deployed applications keep serving traffic.",
  },
  {
    q: "Which servers and apps does it support?",
    a: "Windows and Linux servers. Applications run as a Django/Waitress Windows Service, a Docker container on Linux, or a Django/Waitress systemd service.",
  },
  {
    q: "How do I get an account?",
    a: "Accounts are created by a Healer administrator. Use Sign up to send an access request, then log in once your account exists, with optional two-step sign-in.",
  },
  {
    q: "Is it secure?",
    a: "Servers connect outward only. Access is role-based (Administrator, Operator, Viewer), secrets are encrypted at rest, and every administrative action lands in a tamper-evident audit log.",
  },
];

function FleetRow({
  name,
  meta,
  loop,
}: {
  name: string;
  meta: string;
  loop: "steady" | "loopA" | "loopB";
}) {
  return (
    <div className={w.node}>
      <span className={w.nodeIcon}>
        <StackIcon width={18} height={18} />
      </span>
      <span>
        <span className={w.nodeName}>{name}</span>
        <span className={w.nodeMeta}>{meta}</span>
      </span>
      <span className={`${w.states} ${w[loop]}`}>
        <span className={w.sOk}>Healthy</span>
        {loop !== "steady" && (
          <>
            <span className={w.sFail}>Failed</span>
            <span className={w.sHeal}>Healing</span>
          </>
        )}
      </span>
    </div>
  );
}

export default async function WelcomePage() {
  const username = await currentUsername();

  return (
    <div className={`${s.page} ${w.root}`}>
      <SiteNav />

      {/* Hero */}
      <section className={w.hero}>
        <div className={`${s.wrap} ${w.heroGrid}`}>
          <div>
            <span className={w.badge}>Self-hosted · Windows &amp; Linux</span>
            <h1 className={w.title}>
              Deploy, scale and <em>heal</em> your applications from one place.
            </h1>
            <p className={w.lead}>
              Healer is the control room for your servers. Register hosts, release applications,
              control instance counts and recover from failures automatically, all outside your
              application&apos;s request path.
            </p>

            <ContinueCard initialUsername={username}>
              <div className={w.ctas}>
                <Link href="/signup" className={`${s.btn} ${s.btnPrimary} ${s.btnLg} ${w.btnFull}`}>
                  Get started <ArrowRightIcon aria-hidden="true" />
                </Link>
                <Link href="/login" className={`${s.btn} ${s.btnLg} ${w.btnFull}`}>
                  Log in
                </Link>
              </div>
            </ContinueCard>

            <ul className={w.proof}>
              <li>
                <CheckCircledIcon /> Self-hosted
              </li>
              <li>
                <CheckCircledIcon /> No inbound ports
              </li>
              <li>
                <CheckCircledIcon /> Full audit trail
              </li>
            </ul>
          </div>

          <div className={w.panel} aria-hidden="true">
            <div className={w.panelHead}>
              Fleet status <span className={w.live}>Live</span>
            </div>
            <div className={w.fleet}>
              <FleetRow name="billing-api" meta="linux-docker · 3 instances" loop="steady" />
              <FleetRow name="erp-web" meta="windows-service · 2 instances" loop="loopA" />
              <FleetRow name="reports-worker" meta="linux-systemd · 1 instance" loop="loopB" />
            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className={w.section}>
        <div className={s.wrap}>
          <div className={w.head}>
            <span className={w.kicker}>Features</span>
            <h2>Everything you need to run applications reliably</h2>
            <p>From the first deploy to automatic recovery, one console covers the lifecycle.</p>
          </div>
          <div className={w.cards}>
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <article key={title} className={w.card}>
                <span className={w.cardIcon}>
                  <Icon width={22} height={22} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Self-healing highlight */}
      <section className={`${w.section} ${w.alt}`}>
        <div className={`${s.wrap} ${w.highlight}`}>
          <div>
            <span className={w.kicker}>Self-healing</span>
            <h2>When an instance fails, Healer fixes it before you notice</h2>
            <p>
              Failed instances are restarted or replaced automatically. You are alerted only when
              recovery does not work.
            </p>
            <ul className={w.checks}>
              {[
                "Health checks run continuously on every instance",
                "Automatic restart or replacement on failure",
                "Alerts only when automatic recovery fails",
              ].map((t) => (
                <li key={t}>
                  <CheckCircledIcon /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className={w.terminal} aria-hidden="true">
            <div className={w.terminalBar}>
              <i />
              <i />
              <i />
            </div>
            <pre className={w.code}>
              <span className={w.dim}>09:41:02</span> erp-web#2 health check failed{"\n"}
              <span className={w.dim}>09:41:03</span> restarting instance…{"\n"}
              <span className={w.dim}>09:41:07</span>{" "}
              <span className={w.good}>erp-web#2 healthy ✓</span>
            </pre>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className={w.section}>
        <div className={s.wrap}>
          <div className={w.head}>
            <span className={w.kicker}>How it works</span>
            <h2>From a bare server to a running app in three steps</h2>
          </div>
          <div className={w.steps}>
            {STEPS.map((step, i) => (
              <article key={step.title} className={w.step}>
                <span className={w.stepNum}>{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                <pre className={w.snippet}>{step.code}</pre>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Architecture */}
      <section id="security" className={`${w.section} ${w.alt}`}>
        <div className={s.wrap}>
          <div className={w.head}>
            <span className={w.kicker}>Security &amp; reliability</span>
            <h2>Two separate paths, so your apps never wait on Healer</h2>
            <p>
              Management and user traffic never mix. If the control plane goes offline, deployed
              applications keep serving.
            </p>
          </div>
          <div className={w.lanes}>
            <div className={w.lane}>
              <h3 className={w.laneTitle}>
                <i style={{ background: "var(--healer-accent)" }} /> Management path
              </h3>
              <div className={w.flow}>
                <span>Administrator → Dashboard</span>
                <span className={w.arrow} />
                <span>Control plane</span>
                <span className={w.arrow} />
                <span>Agents on your servers</span>
              </div>
              <p className={w.laneNote}>
                Deploys, health checks, restarts and rollbacks are decided here. Agents connect
                outward over a secure WebSocket.
              </p>
            </div>
            <div className={w.lane}>
              <h3 className={w.laneTitle}>
                <i style={{ background: "var(--healer-success)" }} /> User-traffic path
              </h3>
              <div className={w.flow}>
                <span>End user</span>
                <span className={w.arrow} />
                <span>Central Nginx gateway</span>
                <span className={w.arrow} />
                <span>Your application</span>
              </div>
              <p className={w.laneNote}>
                Healer is never in this path, so an outage of the console never takes your apps
                down.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className={w.section} aria-label="At a glance">
        <div className={s.wrap}>
          <div className={w.stats}>
            <div className={w.stat}>
              <b>0</b>
              <span>inbound ports opened</span>
            </div>
            <div className={w.stat}>
              <b>5s</b>
              <span>health-check loop</span>
            </div>
            <div className={w.stat}>
              <b>2</b>
              <span>operating systems</span>
            </div>
            <div className={w.stat}>
              <b>100%</b>
              <span>actions audited</span>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className={`${w.section} ${w.alt}`}>
        <div className={s.wrap}>
          <div className={w.head}>
            <span className={w.kicker}>FAQ</span>
            <h2>Questions, answered</h2>
          </div>
          <div className={w.faq}>
            {FAQ.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className={w.ctaWrap}>
        <div className={`${s.wrap}`}>
          <div className={w.cta}>
            <h2>Take control of your deployments</h2>
            <p>Log in if you already have an account, or request access to get started.</p>
            <div className={w.ctaRow}>
              <Link href="/signup" className={`${s.btn} ${s.btnWhite} ${s.btnLg} ${w.btnFull}`}>
                Sign up
              </Link>
              <Link
                href="/login"
                className={`${s.btn} ${s.btnOutlineWhite} ${s.btnLg} ${w.btnFull}`}
              >
                Log in
              </Link>
            </div>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
