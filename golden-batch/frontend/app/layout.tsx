import type { Metadata, Viewport } from "next";
import "./globals.css";
import Sidebar from "@/components/ui/Sidebar";

export const metadata: Metadata = {
  title: "Golden Batch — Paracetamol 500 mg",
  description:
    "Golden batch analysis, ML quality prediction, recipe advisor and live digital-twin control room for a two-stage tablet process.",
};

export const viewport: Viewport = {
  themeColor: "#0a0e17",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <div className="flex min-h-screen">
          <Sidebar />
          <main className="min-w-0 flex-1 px-4 pb-10 pt-4 lg:px-6">{children}</main>
        </div>
      </body>
    </html>
  );
}
