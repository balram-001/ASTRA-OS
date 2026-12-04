import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Astra OS | Private Cross-App Automation",
  description: "A consent-first desktop assistant for approved browser tabs and local application windows.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        <script src="https://tailwindcss.com"></script>
      </head>
      <body className="min-h-full flex flex-col bg-[#090d16] text-white">{children}</body>
    </html>
  );
}
