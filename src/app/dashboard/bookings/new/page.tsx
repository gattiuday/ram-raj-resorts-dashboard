import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { asInventory, getLocations } from "@/lib/data";
import { addDays, isDateOnly, todayInIndia } from "@/lib/dates";
import { hasFullAccess } from "@/lib/permissions";
import { Notice, PageHeader, Shell } from "@/components/Shell";
import { BookingForm } from "@/components/BookingForm";
import { MaintenanceForm } from "@/components/SmallForms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add booking", robots: { index: false, follow: false } };

export default async function NewBookingPage({ searchParams }: {
  searchParams: Promise<{ date?: string; roomTypeId?: string; location?: string; type?: string; error?: string }>;
}) {
  const user = await requireUser();
  const full = hasFullAccess(user.role);
  const q = await searchParams;
  const today = todayInIndia();
  const date = q.date && isDateOnly(q.date) ? q.date : today;
  const [locations, active] = await Promise.all([
    getLocations(),
    prisma.booking.findMany({ where: { status: { in: ["TENTATIVE", "CONFIRMED", "CHECKED_IN"] } } }),
  ]);
  const formLocations = locations.map((l) => ({ id: l.id, name: l.name, roomTypes: l.roomTypes.map((r) => ({ id: r.id, name: r.name, totalRooms: r.totalRooms })) }));
  const roomTypeId = formLocations.flatMap((l) => l.roomTypes).some((r) => r.id === q.roomTypeId)
    ? q.roomTypeId!
    : formLocations.find((l) => l.id === q.location)?.roomTypes[0]?.id ?? "";
  const maintenance = full && q.type === "maintenance";
  const keep = `${q.roomTypeId ? `&roomTypeId=${encodeURIComponent(q.roomTypeId)}` : q.location ? `&location=${encodeURIComponent(q.location)}` : ""}${q.date ? `&date=${encodeURIComponent(date)}` : ""}`;

  return (
    <Shell user={user} active="bookings">
      <PageHeader title={maintenance ? "Block rooms for maintenance" : "Add booking"} />
      <Notice error={q.error} />
      {full && (
        <div className="tabs">
          <Link href={`/dashboard/bookings/new${keep ? `?${keep.slice(1)}` : ""}`} className={maintenance ? "" : "active"}>Guest booking</Link>
          <Link href={`/dashboard/bookings/new?type=maintenance${keep}`} className={maintenance ? "active" : ""}>Maintenance block</Link>
        </div>
      )}
      {maintenance
        ? <section className="card"><MaintenanceForm locations={formLocations} today={today} roomTypeId={roomTypeId || undefined} date={date} /></section>
        : <BookingForm locations={formLocations} inventory={asInventory(active)} full={full} initial={{
            roomTypeId, checkIn: date, checkOut: addDays(date, 1), rooms: "1", guests: "2",
            status: "CONFIRMED", source: "Phone", paymentMethod: "UPI",
          }} />}
    </Shell>
  );
}
