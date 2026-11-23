"use client";

import { useSyncExternalStore } from "react";
import type { ModelSelection } from "@/lib/api";

const themeKey = "myhernes.theme";
const nameKey = "myhernes.profile.name";
const modelKey = "myhernes.default-model";
const shortcutKey = "myhernes.send-shortcut";
const changedEvent = "myhernes:preferences";
const darkMedia = "(prefers-color-scheme: dark)";

export type ThemePreference = "dark" | "light" | "system";
export type SendShortcut = "enter" | "mod-enter";
export type Preferences = {
  name: string;
  theme: ThemePreference;
  shortcut: SendShortcut;
  model: ModelSelection | null;
};

export const defaultPreferences: Preferences = { name: "", theme: "dark", shortcut: "enter", model: null };

function readStorage(key: string) {
  try { return window.localStorage.getItem(key) ?? ""; }
  catch { return ""; }
}

function themeSnapshot(): ThemePreference {
  const saved = readStorage(themeKey);
  return saved === "light" || saved === "system" ? saved : defaultPreferences.theme;
}

function shortcutSnapshot(): SendShortcut {
  return readStorage(shortcutKey) === "mod-enter" ? "mod-enter" : defaultPreferences.shortcut;
}

function nameSnapshot() {
  return readStorage(nameKey);
}

function modelSnapshot() {
  return readStorage(modelKey);
}

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(changedEvent, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(changedEvent, callback);
  };
}

function subscribeAppearance(callback: () => void) {
  const media = window.matchMedia(darkMedia);
  const unsubscribe = subscribe(callback);
  media.addEventListener("change", callback);
  return () => {
    media.removeEventListener("change", callback);
    unsubscribe();
  };
}

function darkSnapshot() {
  const theme = themeSnapshot();
  return theme === "dark" || (theme === "system" && window.matchMedia(darkMedia).matches);
}

export function useDarkTheme() {
  return useSyncExternalStore(subscribeAppearance, darkSnapshot, () => true);
}

export function useSendShortcut() {
  return useSyncExternalStore(subscribe, shortcutSnapshot, () => defaultPreferences.shortcut);
}

export function useProfileName() {
  return useSyncExternalStore(subscribe, nameSnapshot, () => "");
}

export function useDefaultModelPreference() {
  return useSyncExternalStore(subscribe, modelSnapshot, () => "");
}

export function readModelPreference(raw: string): ModelSelection | null {
  try {
    const saved = JSON.parse(raw || "null");
    return typeof saved?.provider_id === "string" && typeof saved?.model === "string"
      ? { provider_id: saved.provider_id, model: saved.model }
      : null;
  } catch { return null; }
}

export function readPreferences(): Preferences {
  return {
    name: nameSnapshot(),
    theme: themeSnapshot(),
    shortcut: shortcutSnapshot(),
    model: readModelPreference(modelSnapshot()),
  };
}

export function sameModel(left: ModelSelection | null, right: ModelSelection | null) {
  return left?.provider_id === right?.provider_id && left?.model === right?.model;
}

export function savePreferences(previous: Preferences, next: Preferences) {
  try {
    if (next.name !== previous.name) {
      if (next.name) window.localStorage.setItem(nameKey, next.name);
      else window.localStorage.removeItem(nameKey);
    }
    if (next.theme !== previous.theme) window.localStorage.setItem(themeKey, next.theme);
    if (next.shortcut !== previous.shortcut) window.localStorage.setItem(shortcutKey, next.shortcut);
    if (!sameModel(next.model, previous.model)) {
      if (next.model) window.localStorage.setItem(modelKey, JSON.stringify(next.model));
      else window.localStorage.removeItem(modelKey);
    }
  } finally {
    window.dispatchEvent(new Event(changedEvent));
    if (next.theme !== previous.theme) window.dispatchEvent(new Event("myhernes:appearance"));
    if (next.name !== previous.name) window.dispatchEvent(new Event("myhernes:profile"));
  }
}

export function setThemePreference(theme: ThemePreference) {
  const previous = readPreferences();
  savePreferences(previous, { ...previous, theme });
}
