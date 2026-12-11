import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/cron/reminders/route";
import { hashPassword, verifyPassword } from "@/lib/auth";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

describe("authentication boundaries", () => {
  it("denies the reminder API without the cron secret", async () => {
    process.env.CRON_SECRET = "test-only-secret-value";
    const response = await GET(new Request("http://localhost/api/cron/reminders"));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  it("has no unauthenticated data routes", () => {
    const app = path.join(process.cwd(), "src/app");
    const pages = files(app).filter((f) => f.endsWith("page.tsx"));
    for (const page of pages) {
      const relative = path.relative(app, page);
      if (relative === "page.tsx" || relative === path.join("dashboard", "login", "page.tsx")) continue;
      const source = readFileSync(page, "utf8");
      expect(source, relative).toMatch(/requireUser\([^)]*\)|requireFullAccess\(\)/);
    }
    const apiRoutes = files(path.join(app, "api")).filter((f) => f.endsWith("route.ts"));
    expect(apiRoutes).toHaveLength(1);
    expect(readFileSync(apiRoutes[0], "utf8")).toContain("CRON_SECRET");
    // Any other route handler (for example the ledger CSV) must require a session.
    for (const route of files(app).filter((f) => f.endsWith("route.ts") && !apiRoutes.includes(f))) {
      expect(readFileSync(route, "utf8"), path.relative(app, route)).toMatch(/requireUser\(\)|requireFullAccess\(\)/);
    }
  });

  it("keeps the entry page free of database and booking data", () => {
    const entry = readFileSync(path.join(process.cwd(), "src/app/page.tsx"), "utf8");
    expect(entry).not.toMatch(/prisma|getLocations|booking|availability/i);
    expect(entry).toContain("/dashboard/login");
    expect(entry).toContain("Lambasingi");
    expect(entry).toContain("Araku Valley");
  });

  it("enforces mustChangePassword and employee privacy boundaries", () => {
    const root = process.cwd();
    const read = (file: string) => readFileSync(path.join(root, file), "utf8");
    expect(read("src/lib/auth.ts")).toContain("if (user.mustChangePassword && !options.allowTempPassword)");
    expect(read("src/app/dashboard/calendar/[date]/page.tsx")).toContain("const pastRestricted = !full && date < today;");
    expect(read("src/app/dashboard/bookings/[id]/page.tsx")).toContain("{full && !b.isMaintenance && (");
    expect(read("src/components/BookingRow.tsx")).toContain("const money = full ? bookingMoney(b.totalAmount, b.ledgerEntries) : null;");
    expect(read("src/components/LedgerForm.tsx")).toContain('name="idempotencyKey"');
    expect(read("src/components/LedgerForm.tsx")).toContain('name="updatedAt"');
  });
});

describe("real credential checks", () => {
  it("bcrypt hash verifies only the right password and is salted", async () => {
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");
    expect(a).not.toBe(b);
    expect(a).not.toContain("correct");
    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("wrong password", a)).toBe(false);
    expect(await verifyPassword("", a)).toBe(false);
  });
  it("denies the reminder API with a wrong or malformed bearer token", async () => {
    for (const auth of ["Bearer wrong", "Bearer", "Basic abc", "bearer x"]) {
      const r = await GET(new Request("http://localhost/api/cron/reminders", { headers: { authorization: auth } }));
      expect(r.status, auth).toBe(401);
    }
  });
  it("denies the reminder API when no secret is configured at all", async () => {
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    try {
      const r = await GET(new Request("http://localhost/api/cron/reminders", { headers: { authorization: "Bearer anything" } }));
      expect(r.status).toBe(401);
    } finally { if (saved !== undefined) process.env.CRON_SECRET = saved; }
  });
});
