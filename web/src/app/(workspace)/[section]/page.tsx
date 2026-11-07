import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Bot, Plug, Settings2, Wrench } from "lucide-react";

const sections = {
  plugins: {
    title: "Plugins",
    description: "Connect the tools and services you want MyHernes to use.",
    empty: "No plugins are connected yet.",
    icon: Plug,
  },
  skills: {
    title: "Skills",
    description: "Keep reusable instructions and capabilities close at hand.",
    empty: "Your skills will appear here.",
    icon: Wrench,
  },
  models: {
    title: "Models",
    description: "Choose the models available to your workspace.",
    empty: "Model options will appear here.",
    icon: Bot,
  },
  account: {
    title: "Account settings",
    description: "Manage your account and workspace preferences.",
    empty: "Account controls will appear here.",
    icon: Settings2,
  },
} as const;

async function SectionBody({
  sectionFetcher,
}: {
  sectionFetcher: Promise<{ section: string }>;
}) {
  const { section } = await sectionFetcher;
  const page = sections[section as keyof typeof sections];

  if (!page) notFound();

  const Icon = page.icon;

  return (
    <main className="mx-auto flex h-full w-full max-w-5xl flex-col px-8 py-10">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        MyHernes / Workspace
      </p>
      <div className="mt-8 flex items-start gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{page.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{page.description}</p>
        </div>
      </div>
      <section className="mt-8 flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 px-6 text-center">
        <Icon className="size-5 text-muted-foreground/70" />
        <p className="mt-3 text-sm font-medium">{page.empty}</p>
      </section>
    </main>
  );
}

export default function WorkspaceSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex h-full w-full max-w-5xl flex-col px-8 py-10 text-sm text-muted-foreground">
          Loading…
        </main>
      }
    >
      <SectionBody sectionFetcher={params} />
    </Suspense>
  );
}
