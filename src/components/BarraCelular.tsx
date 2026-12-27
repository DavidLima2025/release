import type * as React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoreHorizontal, Search, X } from "lucide-react";
import { SiShield } from "./Brand";

export type Atalho = { label: string; icon: any; run: () => void };
export type Achado = { id: string; titulo: string; tipo: string; icon: any; abrir: () => void };
type Aba = { id: string; label: string; short: string; icon: any; aviso?: number };
type Props = {
  abas: Aba[];
  atual: string;
  ir: (id: string) => void;
  /** Conteúdo do menu "Mais" (telas, ações e usuário). */
  menu: (fechar: () => void) => React.ReactNode;
  busca: (texto: string) => Achado[];
  atalhos: (id: string) => Atalho[];
  encolhida: boolean;
};

const SEGURAR = 430;

/** Barra do celular e do tablet: pílula flutuante que encolhe ao rolar, vira menu com busca e abre atalhos ao segurar a aba. */
export function BarraCelular({ abas, atual, ir, menu, busca, atalhos, encolhida }: Props) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [popup, setPopup] = useState<{ itens: Atalho[]; x: number } | null>(null);
  const [segurando, setSegurando] = useState("");
  const trilho = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const botaoMais = useRef<HTMLButtonElement>(null);
  const espera = useRef<number>(0);
  const segurou = useRef(false);
  const inicio = useRef({ x: 0, y: 0 });
  const [marca, setMarca] = useState<{ left: number; width: number } | null>(null);

  // Marcador dourado: mede a aba atual (a quantidade de abas muda entre celular e tablet).
  useLayoutEffect(() => {
    const el = trilho.current;
    if (!el) return undefined;
    const mede = () => {
      const ativa = [...el.querySelectorAll<HTMLElement>("[data-aba]")].find((b) => b.dataset.aba === atual && b.offsetWidth) || botaoMais.current;
      if (ativa?.offsetWidth) setMarca({ left: ativa.offsetLeft, width: ativa.offsetWidth });
    };
    mede();
    const ro = new ResizeObserver(mede);
    ro.observe(el);
    return () => ro.disconnect();
  }, [atual, abas.length]);

  useLayoutEffect(() => {
    const el = popupRef.current;
    if (el && popup) el.style.left = `${Math.max(12, Math.min(window.innerWidth - el.offsetWidth - 12, popup.x - el.offsetWidth / 2))}px`;
  }, [popup]);

  const fechar = () => { setAberto(false); setTexto(""); };
  useEffect(() => {
    if (!aberto && !popup) return undefined;
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") { fechar(); setPopup(null); botaoMais.current?.focus(); } };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [aberto, popup]);

  // Teclado aberto: o menu com a busca sobe junto.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!aberto || !vv) return undefined;
    const ajusta = () => document.documentElement.style.setProperty("--teclado", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    ajusta();
    vv.addEventListener("resize", ajusta);
    return () => { vv.removeEventListener("resize", ajusta); document.documentElement.style.removeProperty("--teclado"); };
  }, [aberto]);

  const solta = () => { window.clearTimeout(espera.current); setSegurando(""); };
  useEffect(() => () => window.clearTimeout(espera.current), []);
  const aperta = (e: React.PointerEvent<HTMLButtonElement>, id: string) => {
    segurou.current = false;
    inicio.current = { x: e.clientX, y: e.clientY };
    const itens = atalhos(id);
    if (!itens.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    setSegurando(id);
    espera.current = window.setTimeout(() => { segurou.current = true; setSegurando(""); navigator.vibrate?.(12); setPopup({ itens, x: r.left + r.width / 2 }); }, SEGURAR);
  };
  const toca = (id: string) => { if (segurou.current) { segurou.current = false; return; } setPopup(null); ir(id); };

  const achados = texto.trim().length > 1 ? busca(texto.trim()) : [];
  const abrir = (a: Achado) => { fechar(); a.abrir(); };
  const naBarra = abas.some((a) => a.id === atual);

  return (
    <div className="lg:hidden">
      {(aberto || popup) && <div className="anim-fade fixed inset-0 z-[69] bg-black/65" onClick={() => { if (segurou.current) { segurou.current = false; return; } fechar(); setPopup(null); }} />}

      <nav data-nav aria-label="Navegação principal" className={`pm-tabbar pm-pilula ${encolhida && !aberto && !popup ? "encolhida" : ""} ${popup ? "z-[70]" : "z-40"}`}>
        <div ref={trilho} className="relative flex">
          {marca && <span className="pm-marca" style={{ width: marca.width, transform: `translateX(${marca.left}px)` }} />}
          {abas.map((a, i) => (
            <button key={a.id} type="button" data-aba={a.id} aria-label={a.label} aria-current={atual === a.id ? "page" : undefined}
              onClick={() => toca(a.id)} onPointerDown={(e) => aperta(e, a.id)} onPointerUp={solta} onPointerCancel={solta} onPointerLeave={solta}
              onPointerMove={(e) => { if (Math.hypot(e.clientX - inicio.current.x, e.clientY - inicio.current.y) > 10) solta(); }}
              onContextMenu={(e) => e.preventDefault()}
              className={`pm-aba ${i >= 4 ? "max-md:hidden" : ""} ${segurando === a.id ? "scale-90" : ""}`}>
              <a.icon className="h-5 w-5" /><span>{a.short}</span>
              {Boolean(a.aviso) && <em>{a.aviso}</em>}
            </button>
          ))}
          <button ref={botaoMais} type="button" aria-label="Abrir menu" aria-expanded={aberto} aria-current={naBarra ? undefined : "page"} onClick={() => { setPopup(null); setAberto(true); }} className="pm-aba"><MoreHorizontal className="h-5 w-5" /><span>Mais</span></button>
        </div>
      </nav>

      {popup && (
        <div ref={popupRef} role="menu" className="pm-atalhos">
          {popup.itens.map((x) => <button key={x.label} type="button" role="menuitem" onClick={() => { setPopup(null); x.run(); }}><x.icon className="h-5 w-5 shrink-0 text-pm-gold-dark" />{x.label}</button>)}
        </div>
      )}

      {aberto && (
        <div role="dialog" aria-modal="true" aria-label="Menu" className="pm-menu">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {texto.trim().length > 1 ? (
              <div role="status" className="space-y-1">
                {achados.map((a) => (
                  <button key={a.id} type="button" onClick={() => abrir(a)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-white/10 first:bg-white/10">
                    <a.icon className="h-5 w-5 shrink-0 text-pm-gold-light" />
                    <span className="min-w-0"><span className="block truncate font-bold text-white">{a.titulo}</span><span className="block truncate text-xs text-white/70">{a.tipo}</span></span>
                  </button>
                ))}
                {!achados.length && <p className="px-3 py-4 text-sm text-white/80">Nada encontrado. Tente parte do nome, o número do REDS ou o nome da tela.</p>}
              </div>
            ) : <><div className="mb-2 flex items-center gap-3 px-2"><SiShield className="h-9 w-auto" /><p className="text-sm font-bold text-white">Seção de Inteligência</p></div>{menu(fechar)}</>}
          </div>
          <form className="mt-3 flex shrink-0 gap-2" onSubmit={(e) => { e.preventDefault(); if (achados[0]) abrir(achados[0]); }}>
            <label className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-4 h-4 w-4 text-pm-gold-light" />
              <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar demanda, alvo ou tela" aria-label="Buscar no sistema" autoComplete="off" enterKeyHint="search"
                className="h-12 w-full rounded-xl border border-pm-gold bg-white/5 pl-10 pr-3 text-white placeholder:text-white/65 focus:outline-none focus:ring-2 focus:ring-pm-gold-light" />
            </label>
            <button type="button" onClick={() => { fechar(); botaoMais.current?.focus(); }} aria-label="Fechar menu" className="grid h-12 w-14 shrink-0 place-items-center rounded-xl bg-pm-gold text-pm-black"><X className="h-5 w-5" /></button>
          </form>
        </div>
      )}
    </div>
  );
}
