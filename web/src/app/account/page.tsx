import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  Bell,
  Bot,
  Cloud,
  Command,
  Download,
  FlaskConical,
  FolderKanban,
  Keyboard,
  KeyRound,
  Laptop,
  Link2,
  MonitorCog,
  Plug,
  Search,
  Settings2,
  SlidersHorizontal,
  UserRound,
  UsersRound,
  WandSparkles,
} from "lucide-react";

const settingsNavigation = [
  { label: "General", icon: Settings2, active: true },
  { label: "Appearance", icon: SlidersHorizontal },
  { label: "Profile", icon: UserRound },
  { label: "Referrals", icon: UsersRound },
  { label: "Experiments", icon: FlaskConical },
  { label: "Notifications", icon: Bell },
  { label: "Shortcuts", icon: Keyboard },
  { label: "Models", icon: Bot },
  { label: "Projects & setup", icon: FolderKanban },
  { label: "MCP & plugins", icon: Plug },
  { label: "Integrations", icon: Link2 },
  { label: "Cloud credentials", icon: Cloud },
  { label: "API", icon: KeyRound },
  { label: "Devices", icon: Laptop },
  { label: "Import", icon: Download },
];

function SettingRow({
  title,
  description,
  control,
  className = "",
}: {
  title: string;
  description: string;
  control: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex min-h-17.5 items-center justify-between gap-6 px-5 py-4 ${className}`}
    >
      <div className="min-w-0">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">
          {description}
        </p>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function StaticSwitch({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-9 items-center rounded-full p-0.5 ${checked ? "bg-teal-600" : "bg-muted-foreground/35"}`}
    >
      <span
        className={`size-4 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-4" : "translate-x-0"}`}
      />
    </span>
  );
}

function StaticSelect({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-9 min-w-40 items-center justify-between gap-5 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground shadow-sm">
      {children}
      <span aria-hidden="true" className="text-xs text-muted-foreground">
        ⌄
      </span>
    </span>
  );
}

export default function AccountSettingsPage() {
  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-background text-foreground">
      <aside className="flex w-62.5 shrink-0 flex-col border-r border-border/80 bg-background max-sm:w-14.5 [color-scheme:dark] [&_*]:[scrollbar-width:thin] [&_*]:[scrollbar-color:#27272a_transparent] [&_*::-webkit-scrollbar]:w-1.5 [&_*::-webkit-scrollbar-track]:bg-transparent [&_*::-webkit-scrollbar-thumb]:rounded-full [&_*::-webkit-scrollbar-thumb]:bg-zinc-800 hover:[&_*::-webkit-scrollbar-thumb]:bg-zinc-700">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 px-4">
          <Link
            href="/"
            aria-label="Back to chat"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
          </Link>
          <span className="text-sm font-medium max-sm:hidden">Settings</span>
          <span className="ml-auto size-3 rounded-sm border border-muted-foreground/50 max-sm:hidden" />
        </div>

        <div className="px-3 pb-2 pt-3 max-sm:hidden">
          <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-card/60 px-2.5 text-sm text-muted-foreground">
            <Search className="size-4" />
            <span>Search settings</span>
            <span className="ml-auto text-xs text-muted-foreground/60">
              ⌘ K
            </span>
          </div>
        </div>

        <nav
          aria-label="Settings sections"
          className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-1"
        >
          <div className="space-y-0.5">
            {settingsNavigation.map(({ label, icon: Icon, active }) => (
              <div
                key={label}
                aria-current={active ? "page" : undefined}
                className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm ${active ? "bg-accent font-semibold text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}
                title={label}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate max-sm:hidden">{label}</span>
              </div>
            ))}
          </div>

          <div className="mt-5 border-t border-border/70 pt-4 max-sm:hidden">
            <p className="mb-2 px-2 text-xs font-medium text-muted-foreground/70">
              Agent
            </p>
            <div className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground">
              <WandSparkles className="size-4" /> Capy
            </div>
          </div>
          <div className="mt-4 border-t border-border/70 pt-4 max-sm:hidden">
            <p className="mb-2 px-2 text-xs font-medium text-muted-foreground/70">
              Review
            </p>
            <div className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground">
              <FolderKanban className="size-4" /> Repositories
            </div>
            <div className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground">
              <MonitorCog className="size-4" /> Agent config
            </div>
          </div>
        </nav>

        <div className="flex h-14 shrink-0 items-center gap-2 border-t border-border/70 px-3">
          <span className="flex size-8 items-center justify-center rounded-lg bg-teal-700/80 text-xs font-semibold text-white">
            SH
          </span>
          <span className="min-w-0 max-sm:hidden">
            <span className="block truncate text-sm font-medium">Subha</span>
            <span className="block truncate text-xs text-muted-foreground">
              Personal workspace
            </span>
          </span>
          <Command className="ml-auto size-3.5 text-muted-foreground max-sm:hidden" />
        </div>
      </aside>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[980px] px-8 py-10 sm:px-12 lg:px-16">
          <header className="mb-12">
            <p className="mb-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Preferences
            </p>
            <h1 className="text-3xl font-semibold tracking-tight">General</h1>
          </header>

          <section aria-labelledby="interface-heading" className="mb-12">
            <h2 id="interface-heading" className="mb-4 text-base font-semibold">
              Interface
            </h2>
            <div className="flex min-h-[84px] items-center justify-between gap-4 rounded-xl border border-border bg-card/55 px-5 py-4">
              <div>
                <h3 className="text-sm font-medium">Sidebar</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Choose which items appear in the sidebar and their order
                </p>
              </div>
              <span className="rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground">
                Customize
              </span>
            </div>
          </section>

          <section aria-labelledby="desktop-heading" className="mb-12">
            <h2 id="desktop-heading" className="mb-4 text-base font-semibold">
              Desktop app
            </h2>
            <div className="overflow-hidden rounded-xl border border-border bg-card/55 divide-y divide-border/80">
              <SettingRow
                title="Switch to existing thread tab"
                description="Focus the thread's existing tab in this window when opening it again"
                control={<StaticSwitch checked />}
              />
              <SettingRow
                title="Open preview links in"
                description="Where a preview link opens on a plain click; modifier clicks always use the system browser"
                control={<StaticSelect>Thread pane</StaticSelect>}
              />
              <SettingRow
                title="Open links in"
                description="Where other links open on a plain click; outside a thread they use the system browser"
                control={<StaticSelect>System browser</StaticSelect>}
              />
              <SettingRow
                title="Open files in"
                description="Editor for threads on this PC; cloud machine files open in the pane"
                control={
                  <StaticSelect>
                    <span className="inline-flex items-center gap-2">
                      <span className="text-sky-500">◈</span> VS Code
                    </span>
                  </StaticSelect>
                }
              />
              <SettingRow
                title="Search engine"
                description="The engine the browser omnibox searches with"
                control={<StaticSelect>Google</StaticSelect>}
              />
              <SettingRow
                title="Start at login"
                description="Start MyHernes when you sign in"
                control={<StaticSwitch checked={false} />}
              />
              <SettingRow
                title="Show in system tray"
                description="Keep MyHernes available from the system tray"
                control={<StaticSwitch checked />}
              />
            </div>
          </section>

          <section aria-labelledby="workspace-heading">
            <h2 id="workspace-heading" className="mb-4 text-base font-semibold">
              Workspace
            </h2>
            <div className="overflow-hidden rounded-xl border border-border bg-card/55 divide-y divide-border/80">
              <SettingRow
                title="Default project"
                description="Choose where new conversations are started"
                control={<StaticSelect>Personal workspace</StaticSelect>}
              />
              <SettingRow
                title="Use workspace defaults"
                description="Apply the default model and tools to new conversations"
                control={<StaticSwitch checked />}
              />
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
