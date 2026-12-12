import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const username = (process.env.FIRST_OWNER_USERNAME ?? "").trim().toLowerCase();
  const password = process.env.FIRST_OWNER_PASSWORD ?? "";
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error("Set FIRST_OWNER_USERNAME to 3–40 letters, numbers, dots, dashes or underscores.");
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72)
    throw new Error("Set FIRST_OWNER_PASSWORD to at least 12 characters (at most 72 bytes; bcrypt ignores the rest).");
  const passwordHash = await bcrypt.hash(password, 12);
  // Locked and re-counted inside one transaction, so two copies of this
  // script racing each other still create exactly one first Owner.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('users:last-owner'))`;
    if (await tx.user.count()) throw new Error("Users already exist. Create further accounts inside Team access.");
    const user = await tx.user.create({ data: { username, role: "OWNER", passwordHash } });
    await tx.auditLog.create({ data: { actorId: user.id, action: "FIRST_OWNER_CREATED", entity: "User", entityId: user.id } });
  }, { maxWait: 10_000, timeout: 20_000 });
  console.log(`Created Owner account: ${username}. Remove FIRST_OWNER_PASSWORD from the environment now.`);
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
