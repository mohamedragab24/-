import { redirect } from "next/navigation";

/** #8: عرض الاستفهامات بقى واحد — الصفحة دي اتحولت لعرض «كافة الاستفهامات». */
export default function AdminSessionsRedirect() {
  redirect("/admin/all-requests");
}
