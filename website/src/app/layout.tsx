import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Astra OS | Private Cross-App Automation",
  description: "A consent-first desktop assistant for approved browser tabs and local application windows.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
