import Link from "next/link";

export default function NotFound() {
  return (
    <main className="healer-state">
      <span className="healer-state-code">404</span>
      <h1>We can&apos;t find that page</h1>
      <p>The link may be broken, or the page may have moved.</p>
      <Link className="healer-primary-button" href="/">
        Back to home
      </Link>
    </main>
  );
}
