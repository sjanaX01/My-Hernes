"use client";

import { useEffect } from "react";
import { Moon, Sun } from "lucide-react";
import { setThemePreference, useDarkTheme } from "@/components/settings/preferences";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function ThemeToggle() {
  const dark = useDarkTheme();
  const label = dark ? "Switch to light theme" : "Switch to dark theme";

  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);

  function toggleTheme() {
    setThemePreference(dark ? "light" : "dark");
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
