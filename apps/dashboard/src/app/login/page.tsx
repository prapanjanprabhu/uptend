import { redirect } from "next/navigation";
import { currentUsername } from "@/lib/siteAuth";
import { Suspense } from "react";
import { SiteFooter, SiteNav } from "@/components/SiteChrome";
import styles from "@/components/site.module.css";
import { LoginForm } from "./LoginForm";

export default async function LoginPage() {
  // Already signed in: the website's "Continue with Sentrix" card is the right place.
  if (await currentUsername()) redirect("/welcome");
  return (
    <div className={`${styles.page} ${styles.pageFlush}`}>
      <SiteNav />
      <Suspense>
        <LoginForm />
      </Suspense>
      <SiteFooter />
    </div>
  );
}
