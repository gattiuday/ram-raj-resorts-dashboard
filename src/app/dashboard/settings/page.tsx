import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { changeOwnPasswordAction, updateSettingsAction } from "@/lib/actions";
import { getLocations } from "@/lib/data";
import { hasFullAccess, roleLabel } from "@/lib/permissions";
import { Notice, PageHeader, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/Client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const user = await requireUser({ allowTempPassword: true });
  const full = hasFullAccess(user.role);
  const q = await searchParams;
  const locations = full && !user.mustChangePassword ? await getLocations() : [];
  return (
    <Shell user={user} active="settings">
      <PageHeader title="Settings" />
      <Notice {...q} />
      {user.mustChangePassword && <div className="alert warn" role="alert">You are using a temporary password. Set your own below before accessing the dashboard.</div>}

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>Your password</h2>
        <p className="small muted" style={{ margin: "6px 0 16px" }}>{user.username} · {roleLabel(user.role)}</p>
        <form action={changeOwnPasswordAction} className="field-grid">
          <label>Current password<input name="currentPassword" type="password" required autoComplete="current-password" /></label>
          <label>New password<input name="newPassword" type="password" required minLength={10} autoComplete="new-password" /><span className="hint">At least 10 characters.</span></label>
          <div><SubmitButton>Change password</SubmitButton></div>
        </form>
      </section>

      {full && !user.mustChangePassword && (
        <form action={updateSettingsAction} className="form-card">
          {locations.map((location) => (
            <section className="form-section" key={location.id}>
              <h2>{location.name}</h2>
              <div className="field-grid">
                <label className="wide">Address<input name={`address:${location.id}`} defaultValue={location.address} /></label>
                <label>Phone numbers<input name={`phones:${location.id}`} defaultValue={location.phones} /></label>
                <label>Check-in / check-out time<input name={`checkInTime:${location.id}`} defaultValue={location.checkInTime ?? ""} placeholder="12 PM" /></label>
                <label className="wide">Description (optional)<textarea name={`description:${location.id}`} rows={2} defaultValue={location.description ?? ""} placeholder="Leave blank if not needed" /></label>
                <label className="wide">Policy notes (optional)<textarea name={`policy:${location.id}`} rows={2} defaultValue={location.policyNote ?? ""} placeholder="Check-in ID requirements, cancellation policy…" /></label>
                <label>UPI ID (optional)<input name={`upi:${location.id}`} defaultValue={location.upiId ?? ""} placeholder="Leave blank if none" /></label>
                <label>Payment note (optional)<input name={`paymentNote:${location.id}`} defaultValue={location.paymentNote ?? ""} placeholder="Advance or bank details" /></label>
                {location.roomTypes.map((room) => (
                  <div className="wide field-grid" key={room.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
                    <label>{room.name} — total rooms
                      <input name={`rooms:${room.id}`} type="number" min="0" max="500" required defaultValue={room.totalRooms} />
                    </label>
                    <label>{room.name} — nightly rate (₹, optional)
                      <input name={`rate:${room.id}`} inputMode="decimal" defaultValue={room.nightlyRate?.toString() ?? ""} placeholder="Leave blank if not set" />
                    </label>
                    <label className="wide">{room.name} — description (optional)
                      <input name={`roomDescription:${room.id}`} defaultValue={room.description ?? ""} placeholder="Leave blank if not set" />
                    </label>
                  </div>
                ))}
              </div>
            </section>
          ))}
          <div className="form-actions">
            <span className="hint">A room total cannot go below rooms already booked.</span>
            <SubmitButton>Save settings</SubmitButton>
          </div>
        </form>
      )}
    </Shell>
  );
}
