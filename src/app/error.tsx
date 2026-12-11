"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="simple-page"><div className="inner">
      <h1>Something went wrong</h1>
      <p>Nothing was saved. Please try again, and check the booking before entering it a second time.</p>
      <div className="toolbar" style={{ justifyContent: "center" }}>
        <button className="button primary" type="button" onClick={reset}>Try again</button>
        <Link className="button" href="/dashboard">Dashboard</Link>
      </div>
    </div></main>
  );
}
