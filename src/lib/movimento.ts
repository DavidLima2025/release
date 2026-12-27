import type * as React from "react";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

/** Quem pede menos movimento no aparelho não recebe nenhuma destas animações. */
export const calmo = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const elemento = (seletor: string) => document.querySelector<HTMLElement>(seletor);

/** O cartão tocado cresce até virar a tela aberta (e volta, ao fechar). Navegador antigo: troca direta. */
export function cresce(de: string, para: string, muda: () => void) {
  const start = (document as any).startViewTransition?.bind(document);
  const origem = elemento(de);
  if (!start || calmo() || !origem) { muda(); return; }
  origem.style.setProperty("view-transition-name", "cresce");
  const t = start(() => {
    origem.style.removeProperty("view-transition-name");
    flushSync(muda);
    elemento(para)?.style.setProperty("view-transition-name", "cresce");
  });
  t.finished.finally(() => elemento(para)?.style.removeProperty("view-transition-name"));
}

/** No fim da página, no computador, a tela cede um pouco e volta. No celular o aparelho já faz isso. */
export function useMola(ref: React.RefObject<HTMLElement | null>, ativo: boolean) {
  useEffect(() => {
    if (!ativo) return undefined;
    let ocupada = false;
    const roda = (e: WheelEvent) => {
      const el = ref.current;
      if (!el || ocupada || calmo() || e.ctrlKey || Math.abs(e.deltaY) < 8 || !el.contains(e.target as Node) || document.body.style.overflow === "hidden") return;
      for (let n = e.target as HTMLElement | null; n && n !== el; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return;
      const h = document.documentElement;
      const fim = e.deltaY > 0 && window.scrollY + window.innerHeight >= h.scrollHeight - 1;
      if (!fim && !(e.deltaY < 0 && window.scrollY <= 0)) return;
      ocupada = true;
      el.animate([{ transform: "none" }, { transform: `translateY(${fim ? -16 : 16}px)`, offset: 0.35, easing: "cubic-bezier(.3,1.5,.6,1)" }, { transform: "none" }], { duration: 460, easing: "ease-out" })
        .onfinish = () => window.setTimeout(() => { ocupada = false; }, 250);
    };
    window.addEventListener("wheel", roda, { passive: true });
    return () => window.removeEventListener("wheel", roda);
  }, [ref, ativo]);
}

/** Deslizar o dedo para o lado. Ignora mapas, listas que já rolam na horizontal, campos e as bordas (gesto do aparelho). */
export function useDeslize(ref: React.RefObject<HTMLElement | null>, ativo: boolean, aoDeslizar: (lado: "esquerda" | "direita") => boolean) {
  const fn = useRef(aoDeslizar);
  fn.current = aoDeslizar;
  useEffect(() => {
    const el = ref.current;
    if (!el || !ativo) return undefined;
    let ini: { x: number; y: number; t: number } | null = null;
    const comeca = (e: TouchEvent) => {
      ini = null;
      const t = e.touches[0];
      if (e.touches.length > 1 || t.clientX < 26 || t.clientX > window.innerWidth - 26 || window.innerWidth >= 1024) return;
      const alvo = e.target as HTMLElement;
      if (alvo.closest("input, select, textarea, canvas, .leaflet-container, [data-sem-deslize]")) return;
      for (let n: HTMLElement | null = alvo; n && n !== el; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return;
      ini = { x: t.clientX, y: t.clientY, t: Date.now() };
    };
    const termina = (e: TouchEvent) => {
      if (!ini) return;
      const t = e.changedTouches[0]; const dx = t.clientX - ini.x; const dy = t.clientY - ini.y; const dt = Date.now() - ini.t;
      ini = null;
      if (Math.abs(dx) < 75 || Math.abs(dy) > Math.abs(dx) * 0.5 || dt > 700 || String(window.getSelection() || "")) return;
      if (fn.current(dx > 0 ? "direita" : "esquerda") && !calmo()) el.animate([{ transform: `translateX(${dx > 0 ? -36 : 36}px)`, opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 240, easing: "cubic-bezier(.2,.7,.2,1)" });
    };
    el.addEventListener("touchstart", comeca, { passive: true });
    el.addEventListener("touchend", termina, { passive: true });
    return () => { el.removeEventListener("touchstart", comeca); el.removeEventListener("touchend", termina); };
  }, [ref, ativo]);
}
