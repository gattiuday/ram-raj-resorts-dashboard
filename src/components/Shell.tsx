import Link from "next/link";
import type { ReactNode } from "react";
import type { CurrentUser } from "@/lib/auth";
import { logoutAction } from "@/lib/actions";
import { hasFullAccess, roleLabel } from "@/lib/permissions";
import { statusClass, statusText } from "./shared";

const icons: Record<string, ReactNode> = {
  home: <><path d="M4 11.5 12 4l8 7.5" /><path d="M6.5 10v9h11v-9" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="15" rx="3" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
  bookings: <><path d="M6 4h12v16H6z" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
  ledger: <><path d="M6 3.5h12A1.5 1.5 0 0 1 19.5 5v15.5H7A2.5 2.5 0 0 1 4.5 18V5A1.5 1.5 0 0 1 6 3.5z" /><path d="M4.5 18A2.5 2.5 0 0 1 7 15.5h12.5M8.5 8h7M8.5 11.5h5" /></>,
  reports: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
  reminders: <><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12.5h5" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M3.5 20c.7-3.5 2.8-5 5.5-5s4.8 1.5 5.5 5M16 5.5a3.5 3.5 0 0 1 0 6.5M17.5 15.5c1.7.7 2.7 2.2 3 4.5" /></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2" /></>,
};

function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

export function Wordmark() {
  return <span><strong className="wordmark">RAM RAJ</strong><small>RESORTS</small></span>;
}

export function Shell({ user, active, children }: { user: CurrentUser; active: string; children: ReactNode }) {
  const full = hasFullAccess(user.role);
  const links: Array<[string, string, string]> = user.mustChangePassword
    ? [["settings", "/dashboard/settings", "Settings"]]
    : [
        ["home", "/dashboard", "Overview"],
        ["calendar", "/dashboard/calendar", "Calendar"],
        ["bookings", "/dashboard/bookings", "Bookings"],
        ...(full ? [
          ["ledger", "/dashboard/ledger", "Ledger"],
          ["reports", "/dashboard/reports", "Reports"],
          ["reminders", "/dashboard/reminders", "WhatsApp messages"],
          ["users", "/dashboard/users", "Team access"],
        ] as Array<[string, string, string]> : []),
        ["settings", "/dashboard/settings", "Settings"],
      ];
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link href="/dashboard" className="brand" aria-label="Ram Raj Resorts dashboard"><Wordmark /></Link>
        <nav aria-label="Dashboard">
          {links.map(([icon, href, label]) => (
            <Link key={href} href={href} className={active === icon ? "active" : ""} aria-current={active === icon ? "page" : undefined}>
              <Icon name={icon} /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="account"><span className="avatar">{roleLabel(user.role).slice(0, 1)}</span><span><strong>{user.username}</strong><small>{roleLabel(user.role)}</small></span></div>
          <form action={logoutAction}><button className="signout" type="submit">Sign out</button></form>
        </div>
      </aside>
      <main className="main">
        {user.mustChangePassword && active !== "settings" && (
          <div className="alert warn" role="alert">
            You are using a temporary password. <Link href="/dashboard/settings"><strong>Set your own password</strong></Link> in Settings.
          </div>
        )}
        {children}
      </main>
      <nav className="mobile-nav" aria-label="Dashboard">
        {user.mustChangePassword ? (
          <Link href="/dashboard/settings" className={active === "settings" ? "active" : ""}><Icon name="settings" /><span>Settings</span></Link>
        ) : (
          <>
            {links.slice(0, 2).map(([icon, href, label]) => (
              <Link key={href} href={href} className={active === icon ? "active" : ""}><Icon name={icon} /><span>{label}</span></Link>
            ))}
            <Link href="/dashboard/bookings/new" className="mobile-add" aria-label="Add booking"><span className="plus" aria-hidden="true">+</span><span>Add</span></Link>
            <Link href="/dashboard/bookings" className={active === "bookings" ? "active" : ""}><Icon name="bookings" /><span>Bookings</span></Link>
          </>
        )}
        <details className="mobile-menu">
          <summary aria-label="All sections"><Icon name="menu" /><span>Menu</span></summary>
          <div className="mobile-menu-panel">
            {links.map(([icon, href, label]) => (
              <Link key={href} href={href} className={active === icon ? "active" : ""}><Icon name={icon} /><span>{label}</span></Link>
            ))}
            <div className="mobile-menu-account"><strong>{user.username}</strong><small>{roleLabel(user.role)}</small></div>
            <form action={logoutAction}><button className="button" type="submit">Sign out</button></form>
          </div>
        </details>
      </nav>
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return <header className="page-header"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1>{description && <p className="lede">{description}</p>}</div>{action}</header>;
}

const NOTICES: Record<string, string> = {
  created: "Booking added. Rooms are held for these dates.",
  "booking-added": "Booking added. Rooms are held for these dates.",
  "booking-updated": "Booking saved.",
  saved: "Changes saved.",
  cancelled: "Booking cancelled. The rooms are free again.",
  confirmed: "Booking confirmed.",
  "checked-in": "Guest checked in.",
  "checked-out": "Guest checked out.",
  "no-show": "Marked as a no-show. The rooms are free again.",
  "payment-recorded": "Payment recorded.",
  "maintenance-added": "Rooms blocked for maintenance.",
  "message-sent": "WhatsApp message sent.",
  "password-changed": "Your password has been changed.",
  "signed-out": "Signed out.",
  deleted: "Booking deleted.",
  restricted: "That area is for Owner, Manager and Admin accounts.",
  "user-added": "Account created.",
  "ledger-added": "Entry saved to the book.",
  "ledger-deleted": "Entry deleted.",
};

export function Notice({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <div className="alert error" role="alert">{error}</div>;
  if (notice && NOTICES[notice]) return <div className="alert success" role="status">{NOTICES[notice]}</div>;
  return null;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}

export function StatusPill({ status, maintenance }: { status: string; maintenance?: boolean }) {
  if (maintenance) return <span className="pill">Maintenance</span>;
  return <span className={statusClass(status)}>{statusText(status)}</span>;
}

export function PhoneLink({ phone }: { phone: string }) {
  const trimmed = phone.trim();
  if (!trimmed) return null;
  return <a className="contact-link" href={`tel:${trimmed.replace(/[^\d+]/g, "")}`}>{trimmed}</a>;
}

export function PhoneLinks({ phones }: { phones: string }) {
  const parts = phones.split(/\s*[/;]\s*/).filter(Boolean);
  return <>{parts.map((phone, i) => <span key={phone}>{i > 0 ? " / " : ""}<PhoneLink phone={phone} /></span>)}</>;
}
