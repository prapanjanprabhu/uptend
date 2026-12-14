import Link from "next/link";
import type { Metadata } from "next";
import {
  ActivityLogIcon,
  ArrowRightIcon,
  CheckCircledIcon,
  CounterClockwiseClockIcon,
  CubeIcon,
  GlobeIcon,
  LayersIcon,
  LockClosedIcon,
  MixerHorizontalIcon,
  RocketIcon,
  StackIcon,
} from "@radix-ui/react-icons";
import { ContinueCard } from "@/components/ContinueCard";
import { PathsDiagram } from "@/components/PathsDiagram";
import { Reveal } from "@/components/Reveal";
import { UseCases } from "@/components/UseCases";
import { WorkflowStack } from "@/components/WorkflowStack";
import { SiteFooter, SiteNav } from "@/components/SiteChrome";
import s from "@/components/site.module.css";
import w from "@/components/welcome.module.css";
import { currentUsername } from "@/lib/siteAuth";

export const metadata: Metadata = {
  title: "Deploy, scale and heal your applications",
  description:
    "Uptend is a self-hosted platform to deploy, scale, monitor and automatically heal applications on Windows and Linux servers.",
};

const TECH = [
  "Windows Server",
  "Linux",
  "Docker",
  "Nginx",
  "PostgreSQL",
  "Django",
  "Node.js",
  "systemd",
];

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
    text: "Set the instance count within your minimum and maximum, and Uptend converges to it.",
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

const FAQ = [
  {
    q: "Does Uptend sit in my application's request path?",
    a: "No. Uptend is the management system. Users reach your apps through one central Nginx gateway, so if the control plane is offline your deployed applications keep serving traffic.",
  },
  {
    q: "Which servers and apps does it support?",
    a: "Windows and Linux servers. Applications run as a Windows service or a systemd service on Linux (Django, Node.js servers such as Next.js, Express or NestJS, and static sites such as Vite, React or Angular builds), or as a Docker container on Linux.",
  },
  {
    q: "How do I get an account?",
    a: "Accounts are created by an Uptend administrator. Use Sign up to send an access request, then log in once your account exists, with optional two-step sign-in.",
  },
  {
    q: "Can I roll back a bad release?",
    a: "Yes. Every release is kept, so you can switch back to the previous one in seconds from the dashboard. Each deploy and rollback is recorded in the audit log.",
  },
  {
    q: "Is it secure?",
    a: "Servers connect outward only. Access is role-based (Administrator, Member, Operator, Viewer), secrets are encrypted at rest, and every administrative action lands in a tamper-evident audit log.",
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
    <div className={`${s.page} ${w.root} uptend-welcome`}>
      <SiteNav />

      {/* Hero */}
      <section className={w.hero}>
        <div className={s.wrap}>
          <div className={w.heroGrid}>
            <div>
              <span className={w.badge}>Self-hosted · Windows &amp; Linux</span>
              <h1 className={w.title}>
                Deploy, scale and <em>heal</em> your applications from one place.
              </h1>
              <p className={w.lead}>
                Uptend is the control room for your servers. Register hosts, release applications,
                control instance counts and recover from failures automatically, all outside your
                application&apos;s request path.
              </p>

              <ContinueCard initialUsername={username}>
                <div className={w.ctas}>
                  <Link
                    href="/signup"
                    className={`${s.btn} ${s.btnPrimary} ${s.btnLg} ${w.btnFull}`}
                  >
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

            <div className={w.stage} aria-hidden="true">
              <div className={`${w.float} ${w.floatTop}`}>
                <span className={w.floatIcon}>
                  <RocketIcon />
                </span>
                <span>
                  <b>Deploy succeeded</b>
                  <small>release 2.4.1 · just now</small>
                </span>
              </div>
              <div className={w.panel}>
                <div className={w.panelHead}>
                  Fleet status <span className={w.live}>Live</span>
                </div>
                <div className={w.fleet}>
                  <FleetRow name="billing-api" meta="linux-docker · 3 instances" loop="steady" />
                  <FleetRow name="erp-web" meta="windows-service · 2 instances" loop="loopA" />
                  <FleetRow name="reports-worker" meta="linux-systemd · 1 instance" loop="loopB" />
                </div>
              </div>
              <div className={`${w.float} ${w.floatBottom}`}>
                <span className={w.spark}>
                  {[40, 70, 50, 85, 60, 75, 55].map((h, i) => (
                    <i key={i} style={{ height: `${h}%` }} />
                  ))}
                </span>
                <span>
                  <b>CPU 38%</b>
                  <small>across 6 instances</small>
                </span>
              </div>
            </div>
          </div>

          <div className={w.trust}>
            <span className={w.trustLabel}>Runs on</span>
            {TECH.map((name) => (
              <span key={name} className={w.tech}>
                {name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className={`${w.section} ${w.alt} ${w.screen} uptend-snap`}>
        <div className={s.wrap}>
          <Reveal>
            <div className={w.head}>
              <span className={w.kicker}>Features</span>
              <h2>Everything you need to run applications reliably</h2>
              <p>From the first deploy to automatic recovery, one console covers the lifecycle.</p>
            </div>
          </Reveal>
          <div className={w.cards}>
            {FEATURES.map(({ icon: Icon, title, text }, i) => (
              <Reveal key={title} delay={(i % 3) * 80}>
                <article className={w.card}>
                  <span className={w.cardIcon}>
                    <Icon width={22} height={22} />
                  </span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className={w.section}>
        <div className={s.wrap}>
          <Reveal>
            <div className={w.head}>
              <span className={w.kicker}>How it works</span>
              <h2>From a bare server to a live app in four steps</h2>
              <p>Three steps are one-time setup. After that, releasing again is just step three.</p>
            </div>
          </Reveal>
          <WorkflowStack />
        </div>
      </section>

      {/* Use cases */}
      <section id="use-cases" className={`${w.section} ${w.alt} ${w.screen} uptend-snap`}>
        <div className={s.wrap}>
          <Reveal>
            <div className={w.head}>
              <span className={w.kicker}>Use cases</span>
              <h2>Built for the applications your business depends on</h2>
            </div>
          </Reveal>
          <UseCases />
        </div>
      </section>

      {/* Architecture */}
      <section id="security" className={`${w.section} ${w.screen} uptend-snap`}>
        <div className={s.wrap}>
          <Reveal>
            <div className={w.head}>
              <span className={w.kicker}>Security &amp; reliability</span>
              <h2>Two separate paths, so your apps never wait on Uptend</h2>
              <p>
                Management and user traffic never mix. If the control plane goes offline, deployed
                applications keep serving.
              </p>
            </div>
          </Reveal>
          <Reveal delay={80}>
            <PathsDiagram />
          </Reveal>
        </div>
      </section>

      {/* Stats */}
      <section className={`${w.section} ${w.statsBand}`} aria-label="At a glance">
        <div className={s.wrap}>
          <Reveal>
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
          </Reveal>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className={`${w.section} ${w.alt} ${w.screen} uptend-snap`}>
        <div className={s.wrap}>
          <Reveal>
            <div className={w.head}>
              <span className={w.kicker}>FAQ</span>
              <h2>Questions, answered</h2>
            </div>
          </Reveal>
          <Reveal delay={80}>
            <div className={w.faq}>
              {FAQ.map((item) => (
                <details key={item.q}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* CTA */}
      <section className={w.ctaWrap}>
        <div className={s.wrap}>
          <Reveal>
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
          </Reveal>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
