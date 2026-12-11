import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "./db";
import { hasFullAccess, type AppRole } from "./permissions";

export const SESSION_COOKIE = "rr_session";
const SESSION_DAYS = 14;

export type CurrentUser = { id: string; username: string; role: AppRole; mustChangePassword: boolean };

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await prisma.session.deleteMany({ where: { expiresAt: { lte: now } } });
  await prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

export async function currentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt <= new Date() || !session.user.isActive) return null;
  return {
    id: session.user.id,
    username: session.user.username,
    role: session.user.role,
    // True when an admin set/reset this password; the dashboard must send
    // the user to change it (changeOwnPasswordAction) before anything else.
    mustChangePassword: session.user.mustChangePassword,
  };
}

export async function requireUser(options: { allowTempPassword?: boolean } = {}): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect("/dashboard/login");
  if (user.mustChangePassword && !options.allowTempPassword) redirect("/dashboard/settings");
  return user;
}

export async function requireFullAccess(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!hasFullAccess(user.role)) redirect("/dashboard?notice=restricted");
  return user;
}
