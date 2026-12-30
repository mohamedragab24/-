import { redirect } from "next/navigation";

/** #4: الأقسام والتخصصات في صفحة واحدة — دي اتحولت لـ/admin/categories. */
export default function AdminTeacherCategoriesRedirect() {
  redirect("/admin/categories");
}
