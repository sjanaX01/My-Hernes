"use client";

import { useEffect, useSyncExternalStore } from "react";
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
  const dark = useSyncExternalStore(subscribeThemeChanges,
    () => window.localStorage.getItem("myhernes.theme") !== "light", () => true);
  const label = dark ? "Switch to light theme" : "Switch to dark theme";

  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);

  function toggleTheme() {
    window.localStorage.setItem("myhernes.theme", dark ? "light" : "dark");
    window.dispatchEvent(new Event("myhernes:appearance"));
  }

  return (
    <Tooltip>
      <TooltipTrigger type="button" aria-label={label} onClick={toggleTheme}
        className="flex size-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
        {dark ? <Sun className="size-5" strokeWidth={1.6} /> : <Moon className="size-5" strokeWidth={1.6} />}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
