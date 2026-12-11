export type AppRole = "OWNER" | "MANAGER" | "ADMIN" | "EMPLOYEE";

export const FULL_ACCESS_ROLES: AppRole[] = ["OWNER", "MANAGER", "ADMIN"];

export function hasFullAccess(role: AppRole): boolean {
  return FULL_ACCESS_ROLES.includes(role);
}

export const permissions = {
  viewBothLocations: (role: AppRole) => Boolean(role),
  viewAvailability: (role: AppRole) => Boolean(role),
  createBooking: (role: AppRole) => Boolean(role),
  viewGuestHistory: hasFullAccess,
  // Unrestricted editing. Employees additionally get the narrow rights
  // below, enforced per booking on the server (never by role alone):
  // edit a tentative/confirmed booking they themselves created today
  // (Asia/Kolkata), view their own or today's bookings, check guests in/out.
  editBooking: hasFullAccess,
  editOwnBookingCreatedToday: (role: AppRole) => Boolean(role),
  viewOwnOrTodayBooking: (role: AppRole) => Boolean(role),
  checkInBooking: (role: AppRole) => Boolean(role),
  checkOutBooking: (role: AppRole) => Boolean(role),
  noShowBooking: hasFullAccess,
  recordPayment: hasFullAccess,
  maintenanceBlocks: hasFullAccess,
  cancelBooking: hasFullAccess,
  deleteBooking: hasFullAccess,
  viewReports: hasFullAccess,
  viewIncome: hasFullAccess,
  manageUsers: hasFullAccess,
  manageSettings: hasFullAccess,
  viewReminders: hasFullAccess,
  viewLedger: hasFullAccess,
  manageLedger: hasFullAccess,
} as const;

export function roleLabel(role: AppRole): string {
  return role.charAt(0) + role.slice(1).toLowerCase();
}
