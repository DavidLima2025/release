import { useEffect, useState } from "react";
import { Download, Plus, RotateCcw, Trash2, Info } from "lucide-react";
import { Card, CardContent } from "../components/ui/card";
import { Input, Select } from "../components/ui/input";
import { AchTool } from "./AchTool";

// Técnicas analíticas estruturadas (SAT) além da ACH: listas e checklists guiados.
// Cada uma salva sozinha no navegador e exporta em JSON para anexar ao levantamento.

const uid = () => (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const baixarJSON = (obj: unknown, nome: string) => {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const el = document.createElement("a"); el.href = url; el.download = `${nome.replace(/[^\w .()\-]/g, "_").slice(0, 50)}.json`; el.click();
  URL.revokeObjectURL(url);
};

// ---------- Ferramenta de lista (premissas, premortem, etc.) ----------
type ListItem = { id: string; texto: string; tag: string; nota: string };
type ListCfg = { id: string; titulo: string; intro: string; placeholder: string; notaPlaceholder: string; tagLabel?: string; tagOpcoes?: string[] };

function ListTool({ cfg }: { cfg: ListCfg }) {
  const KEY = `si6_sat_${cfg.id}`;
  const inicial = (): ListItem[] => { try { const o = JSON.parse(localStorage.getItem(KEY) || "null"); if (Array.isArray(o)) return o; } catch { /* vazio */ } return [{ id: uid(), texto: "", tag: cfg.tagOpcoes?.[0] || "", nota: "" }]; };
  const [itens, setItens] = useState<ListItem[]>(inicial);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(itens)); } catch { /* sem armazenamento */ } }, [KEY, itens]);

  const add = () => setItens((p) => [...p, { id: uid(), texto: "", tag: cfg.tagOpcoes?.[0] || "", nota: "" }]);
  const del = (id: string) => setItens((p) => p.filter((x) => x.id !== id));
  const edit = (id: string, campo: keyof ListItem, v: string) => setItens((p) => p.map((x) => x.id === id ? { ...x, [campo]: v } : x));

  return (
    <div className="space-y-4">
      <div className="flex gap-2 rounded-sm border border-pm-line bg-pm-cream/60 p-3 text-xs text-pm-ink">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-pm-gold-dark" /><p>{cfg.intro}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={add} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Plus className="h-4 w-4" />Item</button>
        <button type="button" onClick={() => baixarJSON({ tecnica: cfg.titulo, itens }, cfg.titulo)} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Download className="h-4 w-4" />Exportar</button>
        <button type="button" onClick={() => { if (window.confirm("Limpar esta técnica?")) setItens([{ id: uid(), texto: "", tag: cfg.tagOpcoes?.[0] || "", nota: "" }]); }} className="inline-flex h-9 items-center gap-1 rounded-sm border border-[#C0201A]/40 bg-white px-3 text-xs font-bold text-[#C0201A] hover:bg-[#C0201A]/5"><RotateCcw className="h-4 w-4" />Limpar</button>
      </div>
      <div className="space-y-2">
        {itens.map((it, i) => (
          <Card key={it.id}><CardContent className="space-y-2 p-3">
            <div className="flex items-start gap-2">
              <span className="mt-1 text-xs font-black text-pm-gold-dark">{i + 1}</span>
              <textarea value={it.texto} onChange={(e) => edit(it.id, "texto", e.target.value)} rows={2} className="w-full resize-y rounded-sm border border-pm-line bg-white px-2 py-1 text-sm outline-none focus:border-pm-gold-dark" placeholder={cfg.placeholder} />
              <button type="button" onClick={() => del(it.id)} title="Remover" className="mt-1 text-pm-muted hover:text-[#C0201A]"><Trash2 className="h-4 w-4" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {cfg.tagOpcoes && (
                <label className="flex items-center gap-1 text-[11px] font-bold text-pm-muted">{cfg.tagLabel}:
                  <Select value={it.tag} onChange={(e) => edit(it.id, "tag", e.target.value)} className="h-8 w-36 text-xs">
                    {cfg.tagOpcoes.map((o) => <option key={o} value={o}>{o}</option>)}
                  </Select>
                </label>
              )}
              <Input value={it.nota} onChange={(e) => edit(it.id, "nota", e.target.value)} className="h-8 flex-1 text-xs" placeholder={cfg.notaPlaceholder} />
            </div>
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}

// ---------- Ferramenta de seções (detecção de engano) ----------
type SecCfg = { id: string; titulo: string; intro: string; secoes: { key: string; label: string; hint: string }[] };

function SectionsTool({ cfg }: { cfg: SecCfg }) {
  const KEY = `si6_sat_${cfg.id}`;
  const [val, setVal] = useState<Record<string, string>>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(val)); } catch { /* sem armazenamento */ } }, [KEY, val]);

  return (
    <div className="space-y-4">
      <div className="flex gap-2 rounded-sm border border-pm-line bg-pm-cream/60 p-3 text-xs text-pm-ink">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-pm-gold-dark" /><p>{cfg.intro}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => baixarJSON({ tecnica: cfg.titulo, respostas: val }, cfg.titulo)} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Download className="h-4 w-4" />Exportar</button>
        <button type="button" onClick={() => { if (window.confirm("Limpar esta técnica?")) setVal({}); }} className="inline-flex h-9 items-center gap-1 rounded-sm border border-[#C0201A]/40 bg-white px-3 text-xs font-bold text-[#C0201A] hover:bg-[#C0201A]/5"><RotateCcw className="h-4 w-4" />Limpar</button>
      </div>
      <div className="space-y-3">
        {cfg.secoes.map((s) => (
          <Card key={s.key}><CardContent className="space-y-1 p-3">
            <p className="text-sm font-bold text-pm-black">{s.label}</p>
            <p className="text-xs text-pm-muted">{s.hint}</p>
            <textarea value={val[s.key] || ""} onChange={(e) => setVal((p) => ({ ...p, [s.key]: e.target.value }))} rows={3} className="mt-1 w-full resize-y rounded-sm border border-pm-line bg-white px-2 py-1 text-sm outline-none focus:border-pm-gold-dark" placeholder="Anote a sua avaliação…" />
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}

// ---------- Configurações das técnicas ----------
const PREMISSAS: ListCfg = { id: "premissas", titulo: "Checagem de premissas-chave", intro: "Liste o que a sua conclusão assume como verdadeiro. Para cada premissa, avalie quão sólida ela é — e lembre: se uma premissa frágil cair, a conclusão cai junto.", placeholder: "Premissa que a conclusão assume", notaPlaceholder: "O que a sustenta? O que a derrubaria?", tagLabel: "Solidez", tagOpcoes: ["Sólida", "Precisa de apoio", "Frágil"] };
const PREMORTEM: ListCfg = { id: "premortem", titulo: "Premortem", intro: "Imagine que, daqui a alguns meses, este levantamento se mostrou errado ou fracassou. Liste os motivos possíveis e como evitar cada um ainda agora.", placeholder: "Motivo pelo qual pode dar errado", notaPlaceholder: "Como mitigar / o que checar antes", tagLabel: "Gravidade", tagOpcoes: ["Alta", "Média", "Baixa"] };
const DIABO: ListCfg = { id: "diabo", titulo: "Advogado do diabo", intro: "Assuma que a sua conclusão está errada e construa o caso contrário o mais forte possível. Se não conseguir derrubá-la, ela fica mais robusta.", placeholder: "Argumento contra a sua conclusão", notaPlaceholder: "Sua resposta / rebatida (ou por que o contra procede)", tagLabel: "Força", tagOpcoes: ["Forte", "Média", "Fraca"] };
const REDHAT: ListCfg = { id: "redhat", titulo: "Red Hat — perspectiva do alvo", intro: "Pense como o alvo/adversário, não como você. O que ELE faria, pensaria ou evitaria, considerando a cultura e os hábitos dele?", placeholder: "O que o alvo faria ou pensaria", notaPlaceholder: "Indício que confirmaria isso", tagLabel: "Probabilidade", tagOpcoes: ["Alta", "Média", "Baixa"] };
const FUTUROS: ListCfg = { id: "futuros", titulo: "Futuros alternativos", intro: "Monte cenários plausíveis — não só o mais provável. Para cada um, descreva o que o dispararia e que sinais indicariam que está acontecendo.", placeholder: "Cenário possível", notaPlaceholder: "O que o dispara e indicadores de alerta", tagLabel: "Probabilidade", tagOpcoes: ["Alta", "Média", "Baixa"] };
const ENGANO: SecCfg = {
  id: "engano", titulo: "Detecção de engano (MOM · POP · MOSES · EVE)",
  intro: "Avalie a hipótese de estar sendo enganado — útil quando a informação é importante demais, chegou fácil demais ou é boa demais para ser verdade.",
  secoes: [
    { key: "mom", label: "MOM — Motivo, Oportunidade e Meios", hint: "O adversário teria motivo, chance e capacidade de plantar essa informação?" },
    { key: "pop", label: "POP — Padrões passados de negação e engano", hint: "Ele já usou engano antes? Esse movimento combina com o histórico dele?" },
    { key: "moses", label: "MOSES — Confiabilidade das fontes", hint: "As fontes poderiam estar sob controle do adversário? Quão sólidas realmente são?" },
    { key: "eve", label: "EVE — Avaliação das evidências", hint: "As evidências são consistentes? Falta algo que deveria existir? Está bom demais?" },
  ],
};

const TECNICAS: { k: string; nome: string }[] = [
  { k: "ach", nome: "ACH" },
  { k: "premissas", nome: "Premissas-chave" },
  { k: "premortem", nome: "Premortem" },
  { k: "diabo", nome: "Advogado do diabo" },
  { k: "redhat", nome: "Red Hat" },
  { k: "futuros", nome: "Futuros alternativos" },
  { k: "engano", nome: "Detecção de engano" },
];
const TECH_KEY = "si6_sat_tecnica";

export function AnalysisPanel() {
  const [tech, setTech] = useState<string>(() => { try { return localStorage.getItem(TECH_KEY) || "ach"; } catch { return "ach"; } });
  const escolher = (k: string) => { setTech(k); try { localStorage.setItem(TECH_KEY, k); } catch { /* sem armazenamento */ } };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {TECNICAS.map((t) => (
          <button key={t.k} type="button" onClick={() => escolher(t.k)}
            className={`rounded-sm border px-2.5 py-1.5 text-xs font-bold ${tech === t.k ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white text-pm-ink"}`}>{t.nome}</button>
        ))}
      </div>
      {tech === "ach" && <AchTool />}
      {tech === "premissas" && <ListTool cfg={PREMISSAS} />}
      {tech === "premortem" && <ListTool cfg={PREMORTEM} />}
      {tech === "diabo" && <ListTool cfg={DIABO} />}
      {tech === "redhat" && <ListTool cfg={REDHAT} />}
      {tech === "futuros" && <ListTool cfg={FUTUROS} />}
      {tech === "engano" && <SectionsTool cfg={ENGANO} />}
    </div>
  );
}
