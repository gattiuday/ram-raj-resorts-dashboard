import Link from "next/link";

export default function NotFound() {
  return (
    <main className="simple-page"><div className="inner">
      <h1>Page not found</h1>
      <p>This page does not exist, or the booking or entry was deleted.</p>
      <Link className="button primary" href="/dashboard">Go to the dashboard</Link>
    </div></main>
  );
}
