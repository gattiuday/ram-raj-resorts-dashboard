import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { loginAction } from "@/lib/actions";
import { Notice, Wordmark } from "@/components/Shell";
import { SubmitButton } from "@/components/Client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Login", robots: { index: false, follow: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  if (await currentUser()) redirect("/dashboard");
  const { error, notice } = await searchParams;
  return (
    <main className="login-page">
      <section className="login-photo">
        <Image src="/lambasingi.jpg" alt="Ram Raj Resorts, Lambasingi" fill priority sizes="(max-width: 820px) 0px, 55vw" />
        <Link href="/" className="login-brand" aria-label="Ram Raj Resorts home"><Wordmark /></Link>
        <span className="place-label"><h2>Lambasingi</h2><span>Araku Valley</span></span>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <p className="eyebrow">Ram Raj Resorts</p>
          <h1>Staff login</h1>
          <Notice error={error} notice={notice} />
          <form action={loginAction}>
            <label>Username<input name="username" required autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus /></label>
            <label>Password<input name="password" required type="password" autoComplete="current-password" /></label>
            <SubmitButton pendingLabel="Signing in…">Login</SubmitButton>
          </form>
        </div>
      </section>
    </main>
  );
}
