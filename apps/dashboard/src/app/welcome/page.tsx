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

export const metadata: Metadata = {
  title: "Deploy, scale and heal your applications",
  description:
    "Healer is a self-hosted platform to deploy, scale, monitor and automatically heal applications on Windows and Linux servers.",
};

const TECH = [
  "Windows Server",
  "Linux",
  "Docker",
  "Nginx",
  "PostgreSQL",
  "Django",
  "Waitress",
  "systemd",
  "WebSocket",
  "Go agent",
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
    title: "Deploy & relax",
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

export default function WelcomePage() {
  return (
    <div className={`${s.page} ${w.root}`}>
      <SiteNav />
      <ContinueCard />

      {/* ---------------- Hero ---------------- */}
      <section className={w.hero}>
        <div className={`${s.wrap} ${w.heroGrid}`}>
          <div>
            <span className={w.badge}>
              <span className={w.badgeDot}>New</span> Self-healing deployments for Windows &amp;
              Linux
            </span>
            <h1 className={w.title}>
              Ship it. Scale it.
              <br />
              Let it{" "}
              <span className={w.rotator} aria-label="heal">
                <span>heal.</span>
                <span>scale.</span>
                <span>deploy.</span>
              </span>
            </h1>
            <p className={w.lead}>
              Healer is the control room for your servers. Register hosts, release applications,
              control instance counts and recover from failures automatically, all outside your
              application&apos;s request path.
            </p>
            <div className={w.ctas}>
              <Link href="/signup" className={`${s.btn} ${s.btnPrimary} ${s.btnLg} ${w.btnFull}`}>
                Get started <ArrowRightIcon aria-hidden="true" />
              </Link>
              <Link href="/login" className={`${s.btn} ${s.btnLg} ${w.btnFull}`}>
                Log in
              </Link>
            </div>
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

          <div className={w.stage} aria-hidden="true">
            <div className={w.chip}>CPU 38% · RAM 52%</div>
            <div className={w.panel}>
              <div className={w.panelHead}>
                Fleet status <span className={w.live}>Live</span>
              </div>
              <div className={w.fleet}>
                <div className={w.node}>
                  <span className={w.nodeIcon}>
                    <StackIcon width={18} height={18} />
                  </span>
                  <span>
                    <span className={w.nodeName}>billing-api</span>
                    <span className={w.nodeMeta}>linux-docker · 3 instances</span>
                  </span>
                  <span className={`${w.states} ${w.steady}`}>
                    <span className={w.sOk}>Healthy</span>
                  </span>
                </div>
                <div className={w.node}>
                  <span className={w.nodeIcon}>
                    <StackIcon width={18} height={18} />
                  </span>
                  <span>
                    <span className={w.nodeName}>erp-web</span>
                    <span className={w.nodeMeta}>windows-service · 2 instances</span>
                  </span>
                  <span className={`${w.states} ${w.loopA}`}>
                    <span className={w.sOk}>Healthy</span>
                    <span className={w.sFail}>Failed</span>
                    <span className={w.sHeal}>Healing</span>
                  </span>
                </div>
                <div className={w.node}>
                  <span className={w.nodeIcon}>
                    <StackIcon width={18} height={18} />
                  </span>
                  <span>
                    <span className={w.nodeName}>reports-worker</span>
                    <span className={w.nodeMeta}>linux-systemd · 1 instance</span>
                  </span>
                  <span className={`${w.states} ${w.loopB}`}>
                    <span className={w.sOk}>Healthy</span>
                    <span className={w.sFail}>Failed</span>
                    <span className={w.sHeal}>Healing</span>
                  </span>
                </div>
              </div>
            </div>
            <div className={w.toast}>
              <span className={w.toastIcon}>
                <UpdateIcon />
              </span>
              <span>
                <b>Auto-recovered</b>
                Instance restarted in 4s
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Marquee ---------------- */}
      <section className={w.marqueeSection} aria-label="Supported platforms">
        <p className={w.marqueeLabel}>Built for the stack you already run</p>
        <div className={w.marquee}>
          <div className={w.track}>
            {[...TECH, ...TECH].map((name, i) => (
              <span key={`${name}-${i}`} className={w.tech} aria-hidden={i >= TECH.length}>
                {name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Features (bento) ---------------- */}
      <section id="features" className={w.section}>
        <div className={s.wrap}>
          <div className={w.head}>
            <span className={w.kicker}>Features</span>
            <h2>Everything to run apps reliably, in one place</h2>
            <p>From the first deploy to automatic recovery, one console covers the lifecycle.</p>
          </div>

          <div className={w.bento}>
            <article className={`${w.tile} ${w.t1}`}>
              <span className={w.tileIcon}>
                <ActivityLogIcon width={22} height={22} />
              </span>
              <h3>Health, metrics and logs, live</h3>
              <p>
                Watch CPU, memory and disk for every instance, see per-instance health, and read
                recent logs right in the browser.
              </p>
              <div className={w.bars} aria-hidden="true">
                {[55, 80, 45, 90, 62, 74, 50, 86, 66, 78].map((h, i) => (
                  <i key={i} style={{ height: `${h}%`, animationDelay: `${(i % 5) * 0.35}s` }} />
                ))}
              </div>
            </article>

            <article className={`${w.tile} ${w.t2}`}>
              <span className={w.tileIcon}>
                <RocketIcon width={22} height={22} />
              </span>
              <h3>One-click deploys</h3>
              <p>Validate, then release with blue-green switching.</p>
            </article>

            <article className={`${w.tile} ${w.t3}`}>
              <span className={w.tileIcon}>
                <CounterClockwiseClockIcon width={22} height={22} />
              </span>
              <h3>Instant rollback</h3>
              <p>Return to the last good release in seconds.</p>
            </article>

            <article className={`${w.tile} ${w.t4}`}>
              <span className={w.tileIcon}>
                <MixerHorizontalIcon width={22} height={22} />
              </span>
              <h3>Scale on demand</h3>
              <p>Set the instance count within your min and max, and Healer converges to it.</p>
            </article>

            <article className={`${w.tile} ${w.t5}`}>
              <span className={w.tileIcon}>
                <LockClosedIcon width={22} height={22} />
              </span>
              <h3>Secure by default</h3>
              <p>Roles, two-step sign-in, encrypted secrets and a tamper-evident audit log.</p>
            </article>

            <article className={`${w.tile} ${w.t6}`}>
              <div>
                <span className={w.tileIcon}>
                  <UpdateIcon width={22} height={22} />
                </span>
                <h3>Self-healing, no pager needed</h3>
                <p>
                  Failed instances are restarted or replaced automatically. You&apos;re only alerted
                  when recovery doesn&apos;t work.
                </p>
              </div>
              <pre className={w.code}>
                <span className={w.dim}>09:41:02</span> erp-web#2 health check failed{"\n"}
                <span className={w.dim}>09:41:03</span> restarting instance…{"\n"}
                <span className={w.dim}>09:41:07</span> erp-web#2 healthy ✓
              </pre>
            </article>
          </div>
        </div>
      </section>

      {/* ---------------- How it works ---------------- */}
      <section id="how-it-works" className={`${w.section} ${w.tint}`}>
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

      {/* ---------------- Architecture ---------------- */}
      <section id="security" className={w.section}>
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
                <span>Administrator</span>
                <span className={w.arrow} />
                <span>Dashboard</span>
                <span className={w.arrow} />
                <span>Control plane</span>
                <span className={w.arrow} />
                <span>Agents on servers</span>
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
                <span>Central Nginx</span>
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

      {/* ---------------- Stats ---------------- */}
      <section className={s.wrap} aria-label="At a glance">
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
      </section>

      {/* ---------------- FAQ ---------------- */}
      <section className={w.section}>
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

      {/* ---------------- CTA ---------------- */}
      <section className={s.wrap}>
        <div className={w.cta}>
          <h2>Take control of your deployments</h2>
          <p>Log in if you already have an account, or request access to get started.</p>
          <div className={w.ctaRow}>
            <Link href="/signup" className={`${s.btn} ${s.btnWhite} ${s.btnLg} ${w.btnFull}`}>
              Sign up
            </Link>
            <Link href="/login" className={`${s.btn} ${s.btnOutlineWhite} ${s.btnLg} ${w.btnFull}`}>
              Log in
            </Link>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
