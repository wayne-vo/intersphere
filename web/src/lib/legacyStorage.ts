/**
 * The app used to be called NexDesk. Settings kept in this browser under the old "nexdesk.*" keys
 * (theme, language, columns, views, photo cache …) are moved to "intersphere.*" once.
 * Imported first in main.tsx, before anything reads localStorage.
 */
const OLD = "nexdesk.";
const NEW = "intersphere.";

try {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(OLD)) continue;
    const target = NEW + key.slice(OLD.length);
    const value = localStorage.getItem(key);
    if (value !== null && localStorage.getItem(target) === null) localStorage.setItem(target, value);
    localStorage.removeItem(key);
  }
} catch {
  // storage unavailable (private mode etc.) – nothing to move
}

export {};
