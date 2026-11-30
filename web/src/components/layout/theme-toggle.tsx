"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { loadPreferences, saveTheme } from "@/lib/api";
import { Moon, Sun } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

function subscribeThemeChanges(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("myhernes:appearance", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("myhernes:appearance", callback);
  };
}

export function ThemeToggle() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dark = useSyncExternalStore(subscribeThemeChanges,
    () => window.localStorage.getItem("myhernes.theme") !== "light", () => true);
  const label = dark ? "Switch to light theme" : "Switch to dark theme";

  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);

  useEffect(() => {
    const controller = new AbortController();
    loadPreferences(controller.signal).then(prefs => {
      if (controller.signal.aborted) return;
      if (prefs.theme) {
        localStorage.setItem("myhernes.theme", prefs.theme);
        window.dispatchEvent(new Event("myhernes:appearance"));
      }
      if (prefs.starred_models) {
        localStorage.setItem("myhernes.starred-models", JSON.stringify(prefs.starred_models));
        window.dispatchEvent(new Event("myhernes:starred-models"));
      }
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function toggleTheme() {
    setBusy(true);
    try {
      const theme = dark ? "light" : "dark";
      await saveTheme(theme);
      window.localStorage.setItem("myhernes.theme", theme);
      window.dispatchEvent(new Event("myhernes:appearance"));
      setError("");
    } catch {
      setError("Could not save the theme.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger type="button" disabled={busy} aria-label={label} onClick={toggleTheme}
        className="flex size-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
        {dark ? <Sun className="size-5" strokeWidth={1.6} /> : <Moon className="size-5" strokeWidth={1.6} />}
      </TooltipTrigger>
      <TooltipContent side="right">{error || label}</TooltipContent>
    </Tooltip>
  );
}
