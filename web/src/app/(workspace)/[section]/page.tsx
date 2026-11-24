import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SettingsPanel } from "@/components/settings/settings-panel";

async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  if ((await params).section !== "models") notFound();
  return <SettingsPanel initialSection="models" />;
}

export default function WorkspaceSectionPage({ params }: { params: Promise<{ section: string }> }) {
  return (
    <Suspense fallback={null}>
      {/* <SectionPage params={params} /> */}
      <div className="flex justify-center items-center w-full h-full">

      Comming Soon ...
      </div>
    </Suspense>
  )
}
