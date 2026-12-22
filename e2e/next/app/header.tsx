"use client";

import { useSession } from "nica-next/client";
import type { auth } from "@/lib/auth";

export function Header() {
  const { session, logout } = useSession<typeof auth>();
  if (!session) return <a href="/api/auth/login/idp">Log in</a>;
  return <button onClick={logout}>{`Log out ${session.name}`}</button>;
}
