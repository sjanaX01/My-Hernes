"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { SettingsDialog } from "@/components/settings/settings-panel";

const OpenSettingsContext = createContext<(() => void) | null>(null);

export function SettingsDialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openSettings = useCallback(() => setOpen(true), []);

  return (
    <OpenSettingsContext.Provider value={openSettings}>
      {children}
      <SettingsDialog open={open} onOpenChange={setOpen} />
    </OpenSettingsContext.Provider>
  );
}

export function useOpenSettings() {
  const openSettings = useContext(OpenSettingsContext);
  if (!openSettings) throw new Error("useOpenSettings must be used within SettingsDialogProvider.");
  return openSettings;
}
