// Attendance: "Today" is the reception desk (check in, inside now, checked
// out today); "History" is every visit in a date range. Checking in and out
// happens here and on members' phones only.
import { TabNav } from "@/components/app/tabs";
import { requireClinic } from "@/lib/auth/clinic-session";
import { AttendanceHistory } from "./history";
import { AttendanceToday } from "./today";

export const metadata = { title: "Attendance" };

export default async function AttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "attendance:read" });
  const params = await searchParams;
  // Older links (a member's "All visits") carry a date range or a member: those are History.
  const view = params.view === "history" || params.member || params.from || params.to ? "history" : "today";
  const tabs = (
    <TabNav
      label="Attendance views"
      active={view}
      tabs={[
        { key: "today", label: "Today", href: "/attendance" },
        { key: "history", label: "History", href: "/attendance?view=history" },
      ]}
    />
  );
  return view === "today" ? <AttendanceToday ctx={ctx} params={params} tabs={tabs} /> : <AttendanceHistory ctx={ctx} params={params} tabs={tabs} />;
}
