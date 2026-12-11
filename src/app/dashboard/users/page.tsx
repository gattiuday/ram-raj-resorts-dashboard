import type { Metadata } from "next";
import { requireFullAccess } from "@/lib/auth";
import { createUserAction, updateUserAction } from "@/lib/actions";
import { prisma } from "@/lib/db";
import { roleLabel } from "@/lib/permissions";
import { Notice, PageHeader, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/Client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Team access", robots: { index: false, follow: false } };
const roles = ["OWNER", "MANAGER", "ADMIN", "EMPLOYEE"] as const;
const ROLE_HELP: Record<string, string> = {
  OWNER: "Everything", MANAGER: "Everything", ADMIN: "Everything",
  EMPLOYEE: "Rooms, today and upcoming bookings, add bookings",
};

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const user = await requireFullAccess();
  const q = await searchParams;
  const users = await prisma.user.findMany({ orderBy: [{ role: "asc" }, { username: "asc" }] });
  return (
    <Shell user={user} active="users">
      <PageHeader title="Team access" description="Owner, Manager and Admin see everything. Employees see rooms and upcoming bookings, and can add bookings — never the books, and never delete." />
      <Notice {...q} />
      <section className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ marginBottom: 16 }}>Add account</h2>
        <form action={createUserAction} className="field-grid three">
          <label>Username<input name="username" required autoCapitalize="none" spellCheck={false} /></label>
          <label>Role<select name="role" defaultValue="EMPLOYEE">{roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>
          <label>Temporary password<input name="password" type="password" required minLength={10} autoComplete="new-password" /><span className="hint">They will be asked to set their own.</span></label>
          <div><SubmitButton>Create account</SubmitButton></div>
        </form>
      </section>

      <div className="stack">
        {users.map((account) => (
          <section className="card" key={account.id}>
            <div className="resort-top">
              <h2>{account.username}{account.id === user.id ? " (you)" : ""}</h2>
              <span className={account.isActive ? "pill green" : "pill red"}>{account.isActive ? "Active" : "Deactivated"}</span>
            </div>
            <p className="small muted" style={{ margin: "6px 0 16px" }}>{roleLabel(account.role)} · {ROLE_HELP[account.role]}{account.mustChangePassword ? " · still on a temporary password" : ""}</p>
            <form action={updateUserAction.bind(null, account.id)} className="field-grid three">
              <label>Role<select name="role" defaultValue={account.role}>{roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>
              <label>Reset password<input name="password" type="password" placeholder="Leave blank to keep" minLength={10} autoComplete="new-password" /></label>
              <label className="check" style={{ alignSelf: "center" }}><input type="checkbox" name="isActive" defaultChecked={account.isActive} /> Account active</label>
              <div><SubmitButton className="button">Save {account.username}</SubmitButton></div>
            </form>
          </section>
        ))}
      </div>
    </Shell>
  );
}
