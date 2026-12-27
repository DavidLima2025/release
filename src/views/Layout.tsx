import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import {
  Activity, CalendarDays, Map as MapIcon, Network, ChevronsLeft, ChevronsRight, FolderLock, FolderOpen, GitBranch, KeyRound, ShieldCheck, LayoutDashboard, ListChecks,
  LogOut, Globe2, MonitorPlay, ScanFace, ScanText, Users,
} from "lucide-react";
import { Brand, PmFooterRule, SiShield } from "../components/Brand";
import { InstallApp } from "../components/InstallApp";
import { BarraCelular, type Achado, type Atalho } from "../components/BarraCelular";
import { useDeslize, useMola } from "../lib/movimento";
import { matchesText } from "../lib/domain";
import type { AppData } from "../hooks/useAppData";

export type View = "painel" | "tarefas" | "workflow" | "investigacoes" | "mapa" | "rede" | "faces" | "osint" | "dashboard" | "alvos" | "usuarios" | "auditoria";

type NavItem = { id: View; label: string; icon: any; show: boolean };

type Props = {
  view: View;
  setView: (view: View) => void;
  data: AppData;
  onOpenTv: () => void;
  onImportBo: () => void;
  onChangePassword: () => void;
  onSecurity: () => void;
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
  /** Sino de avisos: um na barra do celular, outro no topo do computador. */
  bell: (dark: boolean) => React.ReactNode;
  /** Busca do menu do celular: demandas, alvos e levantamentos que a pessoa pode ver. */
  busca: (texto: string) => Achado[];
  atalhos: (view: View) => Atalho[];
  /** Dentro de um dossiê, deslizar para a direita volta à lista. */
  onVoltar?: () => void;
  children: React.ReactNode;
};

/** Barra do rodapé (celular e tablet): as telas mais usadas primeiro; o resto fica em "Mais". */
const TAB_ORDER: [View, string][] = [["painel", "Painel"], ["tarefas", "Demandas"], ["alvos", "Alvos"], ["faces", "Faces"], ["investigacoes", "Levantam."], ["mapa", "Mapa"], ["osint", "Osint"], ["rede", "Rede"], ["workflow", "Workflow"], ["dashboard", "Dashboard"]];

const COLLAPSE_KEY = "si6_menu_recolhido";

function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
}

export function Layout({ view, setView, data, onOpenTv, onImportBo, onChangePassword, onSecurity, title, subtitle, actions, bell, busca, atalhos, onVoltar, children }: Props) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const { permissions, currentUser } = data;
  const lateCount = data.tasks.filter((t) => t.status === "Atrasada").length;

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      try { localStorage.setItem(COLLAPSE_KEY, value ? "0" : "1"); } catch { /* sem armazenamento: vale só nesta aba */ }
      return !value;
    });
  };

  const items: NavItem[] = [
    { id: "painel", label: "Painel", icon: CalendarDays, show: data.canView("painel") },
    { id: "tarefas", label: "Demandas", icon: ListChecks, show: data.canView("tarefas") },
    { id: "workflow", label: "Workflow", icon: GitBranch, show: data.canView("workflow") },
    { id: "investigacoes", label: "Levantamentos de inteligência", icon: FolderLock, show: data.canView("investigacoes") },
    { id: "mapa", label: "Mapa criminal", icon: MapIcon, show: data.canView("mapa") },
    { id: "alvos", label: "Banco de alvos", icon: FolderOpen, show: data.canView("alvos") },
    { id: "faces", label: "Comparar faces", icon: ScanFace, show: data.canView("faces") },
    { id: "rede", label: "Rede de vínculos", icon: Network, show: data.canView("rede") },
    { id: "osint", label: "Osint", icon: Globe2, show: data.canView("osint") },
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, show: data.canView("dashboard") },
    { id: "usuarios", label: "Usuários", icon: Users, show: data.canView("usuarios") },
    { id: "auditoria", label: "Auditoria", icon: Activity, show: data.canView("auditoria") },
  ];

  const go = (next: View) => { setView(next); window.scrollTo({ top: 0, behavior: "instant" }); };

  /** `mini` = menu recolhido: só ícones (o nome aparece ao parar o mouse em cima). */
  const nav = (mini: boolean) => (
    <nav className="flex flex-1 flex-col gap-1">
      {items.filter((item) => item.show).map(({ id, label, icon: Icon }) => {
        const active = view === id;
        return (
          <button key={id} type="button" onClick={() => go(id)} title={mini ? label : undefined}
            className={`group relative flex items-center gap-3 rounded-sm py-2.5 text-left text-sm font-bold uppercase tracking-wide transition ${mini ? "justify-center px-0" : "px-3"} ${active ? "bg-pm-gold text-pm-black" : "text-white/75 hover:bg-white/5 hover:text-white"}`}>
            <Icon className="h-4 w-4 shrink-0" />
            {!mini && <span className="flex-1">{label}</span>}
            {id === "tarefas" && lateCount > 0 && (
              <span className={`rounded-sm px-1.5 text-[10px] ${mini ? "absolute right-1 top-1" : ""} ${active ? "bg-pm-black text-white" : "bg-status-late text-white"}`}>{lateCount}</span>
            )}
          </button>
        );
      })}
      <div className="my-3 h-px bg-white/10" />
      {permissions.edit && data.canView("tarefas") && <button type="button" title={mini ? "Importar BO (PDF)" : undefined} onClick={() => { onImportBo(); }}
        className={`flex items-center gap-3 rounded-sm border border-pm-gold/50 py-2.5 text-left text-sm font-bold uppercase tracking-wide text-pm-gold-light hover:bg-pm-gold/10 ${mini ? "justify-center px-0" : "px-3"}`}>
        <ScanText className="h-4 w-4 shrink-0" />{!mini && "Importar BO (PDF)"}
      </button>}
      {permissions.tv && data.canView("tarefas") && (
        <button type="button" title={mini ? "Tela TV" : undefined} onClick={() => { onOpenTv(); }}
          className={`flex items-center gap-3 rounded-sm py-2.5 text-left text-sm font-bold uppercase tracking-wide text-white/75 hover:bg-white/5 hover:text-white ${mini ? "justify-center px-0" : "px-3"}`}>
          <MonitorPlay className="h-4 w-4 shrink-0" />{!mini && "Tela TV"}
        </button>
      )}
      {!mini && <InstallApp className="flex items-center gap-3 rounded-sm px-3 py-2.5 text-left text-sm font-bold uppercase tracking-wide text-white/75 hover:bg-white/5 hover:text-white" />}
    </nav>
  );

  const tabs = TAB_ORDER.map(([id, short]) => ({ short, item: items.find((i) => i.id === id)! })).filter((t) => t.item.show).slice(0, 6);
  const abas = tabs.map(({ short, item }) => ({ id: item.id, label: item.label, short, icon: item.icon, aviso: item.id === "tarefas" ? lateCount : 0 }));

  // Celular: rolando para baixo a barra encolhe e o título da tela vai para o topo.
  const mainRef = useRef<HTMLElement>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const [encolhida, setEncolhida] = useState(false);
  const [tituloNoTopo, setTituloNoTopo] = useState(false);
  useEffect(() => {
    let antes = window.scrollY;
    const rola = () => {
      const y = Math.max(0, window.scrollY);
      if (y < 60 || y < antes - 6) setEncolhida(false); else if (y > antes + 6) setEncolhida(true);
      if (Math.abs(y - antes) > 6 || y < 60) antes = y;
      const t = tituloRef.current;
      setTituloNoTopo(Boolean(t) && t!.getBoundingClientRect().bottom < 56);
    };
    window.addEventListener("scroll", rola, { passive: true });
    return () => window.removeEventListener("scroll", rola);
  }, []);
  useEffect(() => { setEncolhida(false); setTituloNoTopo(false); }, [view]);

  const ultimaAba = useRef<View>("painel");
  const visiveis = tabs.slice(0, typeof window !== "undefined" && window.innerWidth >= 768 ? 6 : 4).map((t) => t.item.id);
  if (visiveis.includes(view)) ultimaAba.current = view;
  const comMapa = view === "mapa" || view === "rede";
  useMola(mainRef, !comMapa);
  useDeslize(mainRef, !comMapa, (lado) => {
    if (onVoltar) { if (lado === "direita") { onVoltar(); return true; } return false; }
    const i = visiveis.indexOf(view);
    if (i < 0) { if (lado === "direita") { go(ultimaAba.current); return true; } return false; }
    const proxima = visiveis[i + (lado === "direita" ? -1 : 1)];
    if (!proxima) return false;
    go(proxima);
    return true;
  });

  const buscaTudo = (texto: string): Achado[] => [
    ...items.filter((i) => i.show && matchesText([i.label], texto)).map((i) => ({ id: `tela-${i.id}`, titulo: i.label, tipo: "Tela", icon: i.icon, abrir: () => go(i.id) })),
    ...busca(texto),
  ].slice(0, 8);

  const menuCelular = (fechar: () => void) => {
    const linha = "flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-bold leading-tight";
    return (
      <>
        <div className="grid grid-cols-2 gap-1">
          {items.filter((i) => i.show && !visiveis.includes(i.id)).map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => { fechar(); go(id); }} className={`${linha} ${view === id ? "bg-pm-gold text-pm-black" : "text-white/90 hover:bg-white/10"}`}><Icon className="h-5 w-5 shrink-0" />{label}</button>
          ))}
          {permissions.edit && data.canView("tarefas") && <button type="button" onClick={() => { fechar(); onImportBo(); }} className={`${linha} text-pm-gold-light hover:bg-white/10`}><ScanText className="h-5 w-5 shrink-0" />Importar BO (PDF)</button>}
          {permissions.tv && data.canView("tarefas") && <button type="button" onClick={() => { fechar(); onOpenTv(); }} className={`${linha} text-white/90 hover:bg-white/10`}><MonitorPlay className="h-5 w-5 shrink-0" />Tela TV</button>}
          <InstallApp className={`${linha} text-white/90 hover:bg-white/10`} />
        </div>
        <div className="mt-2 flex items-center gap-1 border-t border-white/15 px-2 pt-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-white">{currentUser?.warName || currentUser?.name}</p>
            <p className="truncate text-xs text-pm-gold-light">{currentUser?.role}</p>
          </div>
          <button type="button" aria-label="Alterar minha senha" onClick={() => { fechar(); onChangePassword(); }} className="grid h-11 w-11 place-items-center rounded-xl text-white/80 hover:bg-white/10"><KeyRound className="h-5 w-5" /></button>
          <button type="button" aria-label="Segurança: sessões e verificação em duas etapas" onClick={() => { fechar(); onSecurity(); }} className="grid h-11 w-11 place-items-center rounded-xl text-white/80 hover:bg-white/10"><ShieldCheck className="h-5 w-5" /></button>
          <button type="button" onClick={() => data.logout()} className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold text-white/90 hover:bg-white/10"><LogOut className="h-5 w-5" />Sair</button>
        </div>
      </>
    );
  };

  const initials = (currentUser?.warName || "U").slice(0, 2).toUpperCase();
  const iconBtn = "grid h-9 w-9 place-items-center rounded-sm text-white/70 hover:bg-white/10 hover:text-white";
  const userBox = (mini: boolean) => (
    <div className="mt-6 border-t border-white/10 pt-4">
      {mini ? (
        <div className="flex flex-col items-center gap-1">
          <div className="grid h-10 w-10 place-items-center rounded-sm bg-pm-gold font-black text-pm-black" title={`${currentUser?.warName} · ${currentUser?.role}`}>{initials}</div>
          <button type="button" title="Alterar minha senha" onClick={onChangePassword} className={iconBtn}><KeyRound className="h-4 w-4" /></button>
          <button type="button" title="Segurança: sessões e verificação em duas etapas" onClick={onSecurity} className={iconBtn}><ShieldCheck className="h-4 w-4" /></button>
          <button type="button" title="Sair" onClick={() => data.logout()} className={iconBtn}><LogOut className="h-4 w-4" /></button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-sm bg-pm-gold font-black text-pm-black">{initials}</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-white">{currentUser?.warName || currentUser?.name}</p>
            <p className="truncate text-[11px] uppercase tracking-wider text-pm-gold-light">{currentUser?.role}</p>
          </div>
          <button type="button" title="Alterar minha senha" onClick={() => { onChangePassword(); }} className={iconBtn}><KeyRound className="h-4 w-4" /></button>
          <button type="button" title="Segurança: sessões e verificação em duas etapas" onClick={() => { onSecurity(); }} className={iconBtn}><ShieldCheck className="h-4 w-4" /></button>
          <button type="button" title="Sair" onClick={() => data.logout()} className={iconBtn}><LogOut className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  );

  return (
    <div className={`min-h-screen transition-[padding] duration-200 ${collapsed ? "lg:pl-[76px]" : "lg:pl-64"}`}>
      {/* Faixa preta lateral com filete dourado, como no modelo de slides */}
      <aside className={`pm-side pm-stripe fixed inset-y-0 left-0 z-40 hidden flex-col overflow-y-auto bg-pm-black py-6 transition-[width] duration-200 lg:flex ${collapsed ? "w-[76px] px-3" : "w-64 px-4"}`}>
        <div className={`mb-6 flex items-center ${collapsed ? "flex-col gap-3" : "justify-between px-1"}`}>
          {collapsed ? <SiShield className="h-10 w-auto" /> : <Brand />}
          <button type="button" onClick={toggleCollapsed} title={collapsed ? "Expandir menu" : "Recolher menu"} aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-sm text-white/60 ring-1 ring-white/10 hover:bg-white/10 hover:text-white">
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        </div>
        {nav(collapsed)}
        {userBox(collapsed)}
      </aside>

      <div className="pm-topbar pm-stripe sticky top-0 z-40 flex items-center justify-between bg-pm-black px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] lg:hidden">
        <div className="grid min-w-0 flex-1 overflow-hidden">
          <div aria-hidden={tituloNoTopo} className={`[grid-area:1/1] transition duration-200 ${tituloNoTopo ? "-translate-y-full opacity-0" : ""}`}><Brand compact /></div>
          <p aria-hidden="true" className={`[grid-area:1/1] self-center truncate font-display text-lg font-black tracking-tight text-white transition duration-200 ${tituloNoTopo ? "" : "translate-y-full opacity-0"}`}>{title}</p>
        </div>
        <div className="mr-2">{bell(true)}</div>
      </div>
      <BarraCelular abas={abas} atual={view} ir={(id) => go(id as View)} menu={menuCelular} busca={buscaTudo} atalhos={(id) => atalhos(id as View)} encolhida={encolhida} />

      <main ref={mainRef} className="mx-auto max-w-[1500px] px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 md:px-8 md:pt-8 lg:pb-10">
        <header className="mb-5 flex flex-col gap-4 lg:mb-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 ref={tituloRef} className="pm-title">{title}</h1>
            <p className="pm-subtitle">{subtitle}</p>
          </div>
          <div className={`flex flex-wrap items-center gap-2 max-sm:[&>button]:min-h-12 max-sm:[&>button]:flex-1 max-sm:[&>button.bg-pm-black]:order-first max-sm:[&>button.bg-pm-black]:basis-full ${actions ? "" : "max-lg:hidden"}`}>{actions}<div className="hidden lg:block">{bell(false)}</div></div>
        </header>
        <div key={view} className="anim-fade">{children}</div>
        <PmFooterRule />
      </main>
    </div>
  );
}
