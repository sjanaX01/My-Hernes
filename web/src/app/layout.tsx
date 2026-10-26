import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AppSidebar } from "@/components/app-sidebar";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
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
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
    >
      <body className="m-0 h-svh overflow-hidden">
        <SidebarProvider className="h-full min-h-0">
          <AppSidebar />
          <SidebarInset className="h-svh min-h-0 overflow-hidden">
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border/70 px-4">
              <SidebarTrigger className="-ml-1" />
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold tracking-tight">MyHernes</span>
                <span className="text-muted-foreground">/</span>
                <span className="text-muted-foreground">Workspace</span>
              </div>
            </header>
            <div className="min-h-0 flex-1">{children}</div>
          </SidebarInset>
        </SidebarProvider>
      </body>
    </html>
  );
}
