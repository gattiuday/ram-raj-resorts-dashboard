import { prisma } from "../src/lib/db";
import { runReminderJob } from "../src/lib/reminders";

runReminderJob()
  .then((result) => console.log(result))
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
