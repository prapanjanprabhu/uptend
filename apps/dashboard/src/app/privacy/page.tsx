import type { Metadata } from "next";
import Link from "next/link";
import { SiteArticle, type TocItem } from "@/components/SiteArticle";

export const metadata: Metadata = {
  title: { absolute: "Privacy · Sentrix" },
  description: "What a Sentrix installation stores, which cookies it sets and who can see your data.",
};

const TOC: TocItem[] = [
  { id: "who", label: "Who holds your data" },
  { id: "stored", label: "What is stored" },
  { id: "cookies", label: "Cookies" },
  { id: "sharing", label: "Sharing and third parties" },
  { id: "retention", label: "How long it is kept" },
  { id: "security", label: "How it is protected" },
  { id: "choices", label: "Your choices" },
];

export default function PrivacyPage() {
  return (
    <SiteArticle
      eyebrow="Privacy"
      title="Privacy"
      lead="Sentrix is self-hosted software. This page explains what it stores and how it behaves, so you know what your organisation is asking of you."
      updated="22 November 2026"
      toc={TOC}
    >
      <section id="who">
        <h2>Who holds your data</h2>
        <p>
          Sentrix runs on servers that your organisation owns and operates. The organisation that
          installed it decides who gets an account, what is recorded and how long it is kept, and is
          responsible for that data. The people who write Sentrix do not host your installation and
          cannot see what is in it.
        </p>
      </section>

      <section id="stored">
        <h2>What is stored</h2>
        <ul>
          <li>
            <b>Your account:</b> username, email address, role, and your password as a salted bcrypt
            hash. The password itself is never stored.
          </li>
          <li>
            <b>Two-step sign-in, if you turn it on:</b> the shared secret, encrypted, and recovery codes,
            stored only as hashes.
          </li>
          <li>
            <b>Sessions:</b> a hash of each refresh token, so a session can be revoked. The token itself
            is not kept.
          </li>
          <li>
            <b>An audit log:</b> sign-in attempts, sign-outs and every action that changes something,
            with who did it and when. It never records passwords, tokens or secret values, and it is
            chained with hashes so tampering shows.
          </li>
          <li>
            <b>Operational data:</b> the servers, applications, releases and deployments you manage,
            application secrets (encrypted), CPU, memory and disk snapshots, health results and
            application log lines (with secrets redacted).
          </li>
        </ul>
      </section>

      <section id="cookies">
        <h2>Cookies</h2>
        <p>
          Sentrix sets only the cookies it needs to keep you signed in and to protect you from
          cross-site requests: a short-lived access cookie, a refresh cookie and a CSRF token. They are
          removed when you sign out. There are no advertising or analytics cookies, and so no cookie
          banner.
        </p>
      </section>

      <section id="sharing">
        <h2>Sharing and third parties</h2>
        <p>
          Sentrix does not include third-party analytics, advertising or tracking code, and it does not
          send your data to its authors. Your data leaves your installation only if your organisation
          sends it elsewhere, for example by deploying an application that does.
        </p>
        <p>
          Administrators in your organisation can see the audit log, user list and operational data for
          the installation. Operators and viewers see what their role permits.
        </p>
      </section>

      <section id="retention">
        <h2>How long it is kept</h2>
        <p>
          Metric snapshots are kept for seven days by default and then cleaned up automatically.
          Account, audit and deployment records are kept until your organisation removes them. Your
          administrator can tell you the exact settings in use.
        </p>
      </section>

      <section id="security">
        <h2>How it is protected</h2>
        <p>
          Sign-in is rate limited, sessions are short-lived and revocable, two-step sign-in is
          available, application secrets are encrypted at rest and every action is audited. Servers
          connect to the control plane outbound only, and there is no remote shell. For production use,
          put TLS in front of the dashboard and the control plane.
        </p>
      </section>

      <section id="choices">
        <h2>Your choices</h2>
        <p>
          To see, correct or remove your account data, ask the administrator of your Sentrix
          installation. You can turn on two-step sign-in yourself from your account settings. For questions about this page, <Link href="/contact">contact us</Link>.
        </p>
      </section>
    </SiteArticle>
  );
}
