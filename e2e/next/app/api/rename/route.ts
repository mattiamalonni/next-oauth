import { auth } from "@/lib/auth";

export async function POST(request: Request) {
  const session = await auth.getSession();
  if (!session) return new Response(null, { status: 401 });
  await auth.setSession({ userId: session.userId, name: await request.text() });
  return Response.json(await auth.getSession());
}
