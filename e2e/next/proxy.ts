import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  if (!(await auth.getSession(request))) return NextResponse.redirect(new URL("/login", request.url));

  const response = NextResponse.next();
  const cookie = await auth.renewSessionCookie(request);
  if (cookie) response.cookies.set(cookie);
  return response;
}

export const config = { matcher: "/dashboard/:path*" };
