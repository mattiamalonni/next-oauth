import { SessionProvider } from "nica-next/client";
import { auth } from "@/lib/auth";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionProvider initialSession={await auth.getClientSession()}>{children}</SessionProvider>
      </body>
    </html>
  );
}
