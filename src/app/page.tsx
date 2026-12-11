import Image from "next/image";
import Link from "next/link";
import { Wordmark } from "@/components/Shell";

const PLACES = [
  { name: "Lambasingi", src: "/lambasingi.jpg", alt: "Ram Raj Resorts, Lambasingi" },
  { name: "Araku Valley", src: "/araku-valley.jpg", alt: "Ram Raj Resorts, Araku Valley" },
];

export default function EntryPage() {
  const year = new Intl.DateTimeFormat("en-IN", { year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date());
  return (
    <main className="entry">
      <header className="entry-nav">
        <Link href="/" className="entry-brand" aria-label="Ram Raj Resorts home"><Wordmark /></Link>
        <Link href="/dashboard/login" className="button primary">Login</Link>
      </header>
      <section className="entry-places" aria-label="Our resorts">
        {PLACES.map((p, i) => (
          <Link key={p.name} href="/dashboard/login" className="place" aria-label={`${p.name} — staff login`}>
            <Image src={p.src} alt={p.alt} fill priority={i === 0} sizes="(max-width: 820px) 100vw, 50vw" />
            <span className="place-label"><h2>{p.name}</h2><span>Staff login</span></span>
          </Link>
        ))}
      </section>
      <footer className="entry-foot"><span>© {year} Ram Raj Resorts</span><span>Lambasingi · Araku Valley</span></footer>
    </main>
  );
}
