import { useEffect, useState } from "react";

/** Evento do Chrome/Edge que permite instalar o site como aplicativo. Chega cedo, então é guardado aqui. */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let saved: InstallEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); saved = e as InstallEvent; emit(); });
  window.addEventListener("appinstalled", () => { saved = null; emit(); });
}

const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
// O iPad novo se apresenta como Mac, mas tem tela de toque.
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);

/** "agora": o navegador instala com um toque. "ios"/"android": mostra o passo a passo. null: já instalado ou não se aplica. */
export function useInstall() {
  const [, refresh] = useState(0);
  useEffect(() => { const fn = () => refresh((n) => n + 1); listeners.add(fn); return () => { listeners.delete(fn); }; }, []);
  const mode: "agora" | "ios" | "android" | null = isStandalone() ? null : saved ? "agora" : isIos() ? "ios" : isAndroid() ? "android" : null;
  const install = async () => { const e = saved; if (!e) return; saved = null; await e.prompt(); await e.userChoice; emit(); };
  return { mode, install };
}
