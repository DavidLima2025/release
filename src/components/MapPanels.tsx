import { useEffect } from "react";
import { Pause, Play, X } from "lucide-react";
import { Button } from "./ui/button";
import { Input, Select } from "./ui/input";
import { formatBR } from "../lib/dates";
import { addDays, dayHourGrid, daysBetween, variation, type Compare, type CompareCell, type Fact } from "../lib/mapAnalysis";

const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const FULL = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** Quadro dia × hora. Clicar num quadrado filtra o mapa por aquele dia e hora. */
export function DayHour({ facts, active, onPick }: { facts: Fact[]; active: { day: number; hour: number } | null; onPick: (c: { day: number; hour: number } | null) => void }) {
  const { grid, total, max } = dayHourGrid(facts);
  if (!total) return <p className="text-sm text-pm-muted">Nenhum fato com data e hora neste filtro.</p>;
  return (
    <div>
      <div className="grid grid-cols-[28px_repeat(7,minmax(0,1fr))] gap-px">
        <span />{WEEK.map((d) => <span key={d} className="pb-1 text-center text-[11px] font-bold text-pm-muted">{d}</span>)}
        {Array.from({ length: 24 }, (_, h) => [
          <span key={`h${h}`} className="pr-1 text-right text-[10px] leading-[18px] text-pm-muted">{h}h</span>,
          ...WEEK.map((_, d) => {
            const n = grid[d][h]; const on = active?.day === d && active.hour === h; const t = max ? n / max : 0;
            return <button key={`${d}-${h}`} type="button" disabled={!n && !on} title={`${FULL[d]}, ${h}h: ${n} fato(s)`} aria-label={`${FULL[d]}, ${h}h: ${n} fatos`} aria-pressed={on}
              onClick={() => onPick(on ? null : { day: d, hour: h })}
              className={`h-[18px] text-[10px] font-bold leading-[18px] ${on ? "relative z-10 ring-2 ring-pm-black" : ""}`}
              style={{ background: n ? `rgba(179,38,30,${0.14 + t * 0.82})` : "#EFEBDF", color: t > 0.45 ? "#fff" : "#231F20" }}>{n || ""}</button>;
          }),
        ])}
      </div>
      <p className="mt-2 text-xs text-pm-muted">{total} de {facts.length} fatos têm data e hora. {active ? "Clique de novo para tirar o filtro." : "Clique num quadrado para filtrar o mapa."}</p>
    </div>
  );
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** Mesmo dia N meses antes (31/03 − 1 mês = 28/02). */
function minusMonths(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 - n, Math.min(d, last)));
  return t.toISOString().slice(0, 10);
}
const PRESETS: { label: string; make: () => Compare }[] = [
  { label: "Últimos 30 dias", make: () => { const t = today(); return { a: { from: addDays(t, -29), to: t }, b: { from: addDays(t, -59), to: addDays(t, -30) } }; } },
  { label: "Este mês", make: () => { const t = today(); const p = minusMonths(t, 1); return { a: { from: `${t.slice(0, 7)}-01`, to: t }, b: { from: `${p.slice(0, 7)}-01`, to: p } }; } },
  { label: "Mês passado", make: () => { const first = `${today().slice(0, 7)}-01`; const p1 = minusMonths(first, 1); return { a: { from: p1, to: addDays(first, -1) }, b: { from: minusMonths(first, 2), to: addDays(p1, -1) } }; } },
  { label: "Este ano", make: () => { const t = today(); return { a: { from: `${t.slice(0, 4)}-01-01`, to: t }, b: { from: `${Number(t.slice(0, 4)) - 1}-01-01`, to: minusMonths(t, 12) } }; } },
];
type CompareData = { a: number; b: number; cells: CompareCell[]; crimes: { crime: string; a: number; b: number }[] };
const tone = (a: number, b: number) => (a > b ? "text-status-late" : a < b ? "text-status-done" : "text-pm-muted");

/** Compara dois períodos: por natureza e por lugar. */
export function ComparePanel({ value, onChange, result, onGo }: { value: Compare | null; onChange: (c: Compare | null) => void; result: CompareData | null; onGo: (c: CompareCell) => void }) {
  const set = (p: "a" | "b", k: "from" | "to", v: string) => value && v && onChange({ ...value, [p]: { ...value[p], [k]: v } });
  const uneven = value && daysBetween(value.a.from, value.a.to) !== daysBetween(value.b.from, value.b.to);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">{PRESETS.map((p) => <Button key={p.label} size="sm" onClick={() => onChange(p.make())}>{p.label}</Button>)}
        {value && <Button size="sm" variant="danger" onClick={() => onChange(null)}><X />Fechar</Button>}</div>
      {!value && <p className="text-xs text-pm-muted">Escolha um período. Ele é comparado com o anterior de mesmo tamanho; “Este ano” compara com o ano passado.</p>}
      {value && result && <>
        {(["a", "b"] as const).map((p) => <div key={p}><p className="text-xs font-bold">{p === "a" ? "Período atual" : "Comparado com"}</p>
          <div className="grid grid-cols-2 gap-1"><Input type="date" className="h-9 !px-2 text-xs" value={value[p].from} onChange={(e) => set(p, "from", e.target.value)} aria-label="De" /><Input type="date" className="h-9 !px-2 text-xs" value={value[p].to} onChange={(e) => set(p, "to", e.target.value)} aria-label="Até" /></div></div>)}
        {uneven && <p className="text-xs font-semibold text-status-risk">Os períodos têm tamanhos diferentes: compare com cuidado.</p>}
        <p className="rounded-sm bg-pm-cream px-3 py-2 text-sm"><b className="text-lg">{result.a}</b> contra <b className="text-lg">{result.b}</b> <b className={tone(result.a, result.b)}>{variation(result.a, result.b)}</b></p>
        {result.crimes.length > 0 && <div><p className="text-xs font-bold">Por natureza</p>{result.crimes.slice(0, 8).map((c) => <p key={c.crime} className="flex justify-between gap-2 text-xs"><span className="truncate">{c.crime}</span><span className="shrink-0">{c.b} → {c.a} <b className={tone(c.a, c.b)}>{variation(c.a, c.b)}</b></span></p>)}</div>}
        {result.cells.length > 0 && <div><p className="text-xs font-bold">Onde mais mudou</p>{result.cells.slice(0, 8).map((c, i) => <button key={i} type="button" onClick={() => onGo(c)} className="flex w-full justify-between gap-2 rounded-sm px-1 py-1 text-left text-xs hover:bg-pm-cream"><span className="truncate">{c.place || "Ver no mapa"}</span><b className={`shrink-0 ${tone(c.a, c.b)}`}>{c.b} → {c.a}</b></button>)}</div>}
        <p className="text-xs text-pm-muted">No mapa: vermelho aumentou, verde caiu. Cada círculo é um quadrado de cerca de 700 m. Diferenças pequenas podem ser acaso.</p>
      </>}
    </div>
  );
}

export type Clock = { day: string; window: number; playing: boolean };
/** Barra da linha do tempo, sobre o mapa. */
export function TimelineBar({ clock, setClock, range, count }: { clock: Clock; setClock: (c: Clock | null | ((p: Clock | null) => Clock | null)) => void; range: { min: string; max: string }; count: number }) {
  const span = Math.max(1, daysBetween(range.min, range.max));
  const pos = Math.max(0, Math.min(span, daysBetween(range.min, clock.day)));
  useEffect(() => {
    if (!clock.playing) return undefined;
    const step = Math.max(1, Math.ceil(span / 90)); // a animação toda leva uns 30 segundos
    const t = window.setInterval(() => setClock((c) => {
      if (!c) return c;
      const next = addDays(c.day, step);
      return next >= range.max ? { ...c, day: range.max, playing: false } : { ...c, day: next };
    }), 330);
    return () => window.clearInterval(t);
  }, [clock.playing, span, range.max, setClock]);
  const label = clock.window ? `${formatBR(addDays(clock.day, 1 - clock.window))} a ${formatBR(clock.day)}` : `até ${formatBR(clock.day)}`;
  return (
    <div className="absolute inset-x-2 bottom-8 z-[600] rounded-sm bg-pm-black/90 px-3 py-2 text-white shadow-xl md:inset-x-auto md:left-1/2 md:w-[560px] md:max-w-[90%] md:-translate-x-1/2">
      <div className="flex items-center gap-2">
        <button type="button" aria-label={clock.playing ? "Pausar" : "Tocar"} className="grid h-10 w-10 shrink-0 place-items-center rounded-sm bg-pm-gold text-pm-black"
          onClick={() => setClock({ ...clock, playing: !clock.playing, day: !clock.playing && clock.day >= range.max ? range.min : clock.day })}>{clock.playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}</button>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{label} · {count} fato(s)</p>
          <input type="range" min={0} max={span} value={pos} aria-label="Data" className="w-full accent-[#CFC29B]" onChange={(e) => setClock({ ...clock, playing: false, day: addDays(range.min, Number(e.target.value)) })} /></div>
        <Select className="h-10 !w-28 shrink-0 text-xs text-pm-ink" value={String(clock.window)} onChange={(e) => setClock({ ...clock, window: Number(e.target.value) })} aria-label="Janela de tempo"><option value="7">7 dias</option><option value="15">15 dias</option><option value="30">30 dias</option><option value="0">Acumular</option></Select>
        <button type="button" aria-label="Fechar linha do tempo" className="grid h-10 w-8 shrink-0 place-items-center" onClick={() => setClock(null)}><X className="h-5 w-5" /></button>
      </div>
    </div>
  );
}
