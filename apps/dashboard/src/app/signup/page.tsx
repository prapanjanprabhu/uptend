import { redirect } from "next/navigation";
import { currentUsername } from "@/lib/siteAuth";
import { SignupForm } from "@/components/SignupForm";
import { SiteFooter, SiteNav } from "@/components/SiteChrome";
import styles from "@/components/site.module.css";

export default async function SignupPage() {
  // Already signed in: the website's "Continue with Uptend" card is the right place.
  if (await currentUsername()) redirect("/welcome");
  return (
    <div className={`${styles.page} ${styles.pageFlush}`}>
      <SiteNav />
      <SignupForm />
      <SiteFooter />
    </div>
  );
}
