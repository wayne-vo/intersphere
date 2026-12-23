import { useEffect } from "react";

/** Keeps the screen awake while `on`. */
export function useWakeLock(on = true) {
  useEffect(() => {
    if (!on) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const l = await navigator.wakeLock?.request("screen").catch(() => null);
      if (gone) void l?.release();
      else lock = l ?? null;
    };
    void ask();
    // The browser drops the lock when the app goes to the background.
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [on]);
}
