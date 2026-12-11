import type { Metadata } from "next";

export const metadata: Metadata = { title: { default: "Staff dashboard", template: "%s · Ram Raj Resorts" }, description: "Private login-only Ram Raj Resorts staff dashboard.", robots: { index: false, follow: false } };

export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) { return children; }
