import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AppSidebar } from "@/components/app-sidebar";
import {
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "MyHernes",
  description: "Your personal AI workspace.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: `try { document.documentElement.classList.toggle("dark", localStorage.getItem("myhernes.theme") !== "light"); } catch {}` }} />
      </head>
      <body className="m-0 h-svh overflow-hidden">
        <SidebarProvider className="h-full min-h-0">
          <AppSidebar />
          <SidebarInset className="h-svh min-h-0 overflow-hidden">
            <div className="min-h-0 flex-1">{children}</div>
          </SidebarInset>
        </SidebarProvider>
      </body>
    </html>
  );
}
