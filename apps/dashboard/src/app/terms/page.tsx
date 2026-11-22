import type { Metadata } from "next";
import Link from "next/link";
import { SiteArticle, type TocItem } from "@/components/SiteArticle";

export const metadata: Metadata = {
  title: { absolute: "Terms · Sentrix" },
  description: "The rules for using a Sentrix installation.",
};

const TOC: TocItem[] = [
  { id: "using", label: "Using Sentrix" },
  { id: "accounts", label: "Accounts" },
  { id: "acceptable", label: "Acceptable use" },
  { id: "your-systems", label: "Your systems and data" },
  { id: "availability", label: "Availability" },
  { id: "warranty", label: "No warranty" },
  { id: "changes", label: "Changes to these terms" },
];

export default function TermsPage() {
  return (
    <SiteArticle
      eyebrow="Terms"
      title="Terms of use"
      lead="The ground rules for using this Sentrix installation. By creating an account or signing in you agree to them."
      updated="22 November 2026"
      toc={TOC}
    >
      <section id="using">
        <h2>Using Sentrix</h2>
        <p>
          Sentrix is a tool for deploying and managing applications on servers. This installation is
          run by your organisation, which decides who may use it. Use it only for the servers and
          applications you are authorised to manage.
        </p>
      </section>

      <section id="accounts">
        <h2>Accounts</h2>
        <ul>
          <li>Keep your password and any two-step recovery codes private. You are responsible for what is done with your account.</li>
          <li>Tell your administrator straight away if you think someone else has used your account.</li>
          <li>Your administrator can change your role and reset your two-step sign-in.</li>
        </ul>
      </section>

      <section id="acceptable">
        <h2>Acceptable use</h2>
        <p>Do not:</p>
        <ul>
          <li>use Sentrix to access, change or disrupt systems you are not authorised to manage;</li>
          <li>try to bypass sign-in limits, roles, the audit log or any other safeguard;</li>
          <li>deploy software that is unlawful or that you do not have the right to run;</li>
          <li>interfere with the installation or with other people&apos;s use of it.</li>
        </ul>
      </section>

      <section id="your-systems">
        <h2>Your systems and data</h2>
        <p>
          Sentrix can start, stop, restart, scale and roll back the applications it manages, so what you
          do with it has real effects. You remain responsible for your applications, their data and your
          backups. Actions taken through Sentrix are recorded in the audit log, and your organisation
          can review them.
        </p>
      </section>

      <section id="availability">
        <h2>Availability</h2>
        <p>
          Your organisation runs this installation and decides when it is available, upgraded or
          switched off. Sentrix is designed so that applications that are already deployed keep serving
          traffic when the control plane is unavailable, but no particular uptime is promised.
        </p>
      </section>

      <section id="warranty">
        <h2>No warranty</h2>
        <p>
          Sentrix is provided &quot;as is&quot;, without warranties of any kind, to the extent the law
          allows. Test releases, scaling changes and rollbacks in a safe environment before relying on
          them for anything important.
        </p>
      </section>

      <section id="changes">
        <h2>Changes to these terms</h2>
        <p>
          These terms may be updated from time to time. The date at the top shows the latest version.
          Questions? See our <Link href="/privacy">privacy page</Link> or <Link href="/contact">contact us</Link>.
        </p>
      </section>
    </SiteArticle>
  );
}
