import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const locations = [
    {
      id: "lambasingi", name: "Lambasingi", address: "Kothaveedhi, Andhra Pradesh 531118",
      phones: "+91 93473 28773", checkInTime: "12 PM", sortOrder: 1,
      rooms: [{ id: "lambasingi-regular", name: "Regular rooms", totalRooms: 10, sortOrder: 1 }],
    },
    {
      id: "araku-valley", name: "Araku Valley",
      address: "Opp Suzuki Showroom, Ravvalaguda Village, Araku Valley, ASR District",
      phones: "+91 83282 70647 / +91 93482 66077", checkInTime: null, sortOrder: 2,
      rooms: [
        { id: "araku-suites", name: "Suites", totalRooms: 2, sortOrder: 1 },
        { id: "araku-regular", name: "Regular rooms", totalRooms: 8, sortOrder: 2 },
      ],
    },
  ];
  // Create-only: re-running the seed can never overwrite an address, phone,
  // rate, description or room count staff have since edited in Settings.
  for (const { rooms, ...location } of locations) {
    if (!(await prisma.location.findUnique({ where: { id: location.id } })))
      await prisma.location.create({ data: location });
    for (const room of rooms) {
      if (!(await prisma.roomType.findUnique({ where: { id: room.id } })))
        await prisma.roomType.create({ data: { ...room, locationId: location.id } });
    }
  }
  console.log("Ensured Lambasingi (10 regular) and Araku Valley (2 suites + 8 regular) exist; existing rows were left untouched. No users, bookings, rates or payment details were created.");
}

main().finally(() => prisma.$disconnect());
