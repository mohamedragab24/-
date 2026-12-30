import type { Metadata } from "next";
import MaintenanceView from "./maintenance-view";

export const metadata: Metadata = {
  title: "فهمت تحت الصيانة",
  description: "فهمت بيطوّر المنصة دلوقتي — هنرجع خلال وقت قصير.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function MaintenancePage() {
  return <MaintenanceView />;
}
