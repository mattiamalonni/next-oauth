import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

export default async function Dashboard() {
  const session = await auth.getSession();
  if (!session) redirect("/login");
  return <p>{`Welcome ${session.name}`}</p>;
}
