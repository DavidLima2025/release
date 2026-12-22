import { useEffect, useMemo, useState } from "react";
import { Download, Plus, RotateCcw, Trash2, Upload, Lightbulb, Info } from "lucide-react";
import { Card, CardContent } from "../components/ui/card";
import { Input, Select } from "../components/ui/input";

// Análise de Hipóteses Concorrentes (ACH) — tradecraft de Heuer.
// A hipótese mais provável é a com MENOR inconsistência (o foco é refutar, não confirmar).

type Rating = "" | "++" | "+" | "N" | "-" | "--";
type Cred = "A" | "M" | "B";
type Hip = { id: string; nome: string };
type Evid = { id: string; texto: string; fonte: string; cred: Cred };
type Analise = { pergunta: string; hipoteses: Hip[]; evidencias: Evid[]; marcas: Record<string, Record<string, Rating>> };

const KEY = "si6_ach";
const PESO: Record<Cred, number> = { A: 3, M: 2, B: 1 };
const uid = () => (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const RATINGS: { v: Rating; s: string; nome: string }[] = [
  { v: "", s: "—", nome: "Não avaliado" },
  { v: "++", s: "++", nome: "Muito consistente" },
  { v: "+", s: "+", nome: "Consistente" },
  { v: "N", s: "N", nome: "Neutro / irrelevante" },
  { v: "-", s: "−", nome: "Inconsistente" },
  { v: "--", s: "−−", nome: "Muito inconsistente" },
];

const vazia = (): Analise => ({
  pergunta: "",
  hipoteses: [{ id: uid(), nome: "H1" }, { id: uid(), nome: "H2" }],
  evidencias: [{ id: uid(), texto: "", fonte: "", cred: "M" }],
  marcas: {},
});

function exemploFurto(): Analise {
  const h = [
    { id: uid(), nome: "H1 Executora (entra e furta)" },
    { id: uid(), nome: "H2 Apoio / batedora" },
    { id: uid(), nome: "H3 Receptadora / organizadora" },
    { id: uid(), nome: "H4 Sem vínculo real" },
  ];
  const e = [
    { id: uid(), texto: "Consta como autora em vários REDS de furto em lojas", fonte: "REDS / sistemas oficiais", cred: "A" as Cred, r: ["+", "+", "N", "--"] },
    { id: uid(), texto: "CFTV a mostra dentro da loja no momento do furto", fonte: "Imagens de CFTV", cred: "A" as Cred, r: ["++", "N", "--", "--"] },
    { id: uid(), texto: "Perfil em fonte aberta vendendo produtos novos", fonte: "OSINT (rede social)", cred: "M" as Cred, r: ["N", "N", "+", "--"] },
    { id: uid(), texto: "Sempre aparece com o mesmo grupo nos BOs", fonte: "REDS", cred: "A" as Cred, r: ["+", "+", "+", "--"] },
    { id: uid(), texto: "Reside longe das lojas atingidas", fonte: "Cadastro / endereço", cred: "B" as Cred, r: ["N", "+", "+", "N"] },
    { id: uid(), texto: "Nunca apreendida com a mercadoria", fonte: "REDS / autos", cred: "M" as Cred, r: ["--", "+", "+", "+"] },
  ];
  const marcas: Analise["marcas"] = {};
  for (const ev of e) { marcas[ev.id] = {}; ev.r.forEach((rt, i) => (marcas[ev.id][h[i].id] = rt as Rating)); }
  return {
    pergunta: "Qual o papel da Alvo X na quadrilha de furto em grandes lojas?",
    hipoteses: h,
    evidencias: e.map(({ id, texto, fonte, cred }) => ({ id, texto, fonte, cred })),
    marcas,
  };
}

function ler(): Analise {
  try { const o = JSON.parse(localStorage.getItem(KEY) || "null"); if (o && o.hipoteses && o.evidencias) return o; } catch { /* vazio */ }
  return vazia();
}

export function AchTool() {
  const [a, setA] = useState<Analise>(ler);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* sem armazenamento */ } }, [a]);

  const marca = (eid: string, hid: string): Rating => a.marcas[eid]?.[hid] || "";
  const setMarca = (eid: string, hid: string, v: Rating) =>
    setA((p) => ({ ...p, marcas: { ...p.marcas, [eid]: { ...(p.marcas[eid] || {}), [hid]: v } } }));

  const inconsistencia = (hid: string) =>
    a.evidencias.reduce((s, e) => { const r = marca(e.id, hid); return s + PESO[e.cred] * (r === "--" ? 2 : r === "-" ? 1 : 0); }, 0);
  const consistencia = (hid: string) =>
    a.evidencias.reduce((s, e) => { const r = marca(e.id, hid); return s + PESO[e.cred] * (r === "++" ? 2 : r === "+" ? 1 : 0); }, 0);

  const ranking = useMemo(() => {
    const avaliadas = a.evidencias.some((e) => a.hipoteses.some((h) => marca(e.id, h.id)));
    const linha = a.hipoteses.map((h) => ({ h, inc: inconsistencia(h.id), con: consistencia(h.id) }));
    const min = Math.min(...linha.map((l) => l.inc));
    return { linha, min, avaliadas };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a]);

  const addHip = () => setA((p) => ({ ...p, hipoteses: [...p.hipoteses, { id: uid(), nome: `H${p.hipoteses.length + 1}` }] }));
  const addEvid = () => setA((p) => ({ ...p, evidencias: [...p.evidencias, { id: uid(), texto: "", fonte: "", cred: "M" }] }));
  const delHip = (id: string) => setA((p) => ({ ...p, hipoteses: p.hipoteses.filter((h) => h.id !== id) }));
  const delEvid = (id: string) => setA((p) => { const m = { ...p.marcas }; delete m[id]; return { ...p, evidencias: p.evidencias.filter((e) => e.id !== id), marcas: m }; });

  const exportar = () => {
    const nome = `ACH ${a.pergunta || "analise"}`.replace(/[^\w .()\-áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/g, "_").slice(0, 60);
    const blob = new Blob([JSON.stringify(a, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a"); el.href = url; el.download = `${nome}.json`; el.click();
    URL.revokeObjectURL(url);
  };
  const importar = (file: File) => {
    const r = new FileReader();
    r.onload = () => { try { const o = JSON.parse(String(r.result)); if (o?.hipoteses && o?.evidencias) setA({ pergunta: o.pergunta || "", hipoteses: o.hipoteses, evidencias: o.evidencias, marcas: o.marcas || {} }); } catch { /* arquivo inválido */ } };
    r.readAsText(file);
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 rounded-sm border border-pm-line bg-pm-cream/60 p-3 text-xs text-pm-ink">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-pm-gold-dark" />
        <p>Análise de Hipóteses Concorrentes (ACH). Liste as hipóteses, coloque as evidências (com a <b>fonte</b> de cada uma) e marque se cada evidência é consistente (+) ou inconsistente (−) com cada hipótese. A hipótese <b>mais provável é a de menor inconsistência</b> — o objetivo é derrubar hipóteses, não confirmar a preferida. Salva sozinho neste computador.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={addEvid} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Plus className="h-4 w-4" />Evidência</button>
        <button type="button" onClick={addHip} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Plus className="h-4 w-4" />Hipótese</button>
        <button type="button" onClick={() => setA(exemploFurto())} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Lightbulb className="h-4 w-4" />Exemplo</button>
        <button type="button" onClick={exportar} className="inline-flex h-9 items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Download className="h-4 w-4" />Exportar</button>
        <label className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-sm border border-pm-line bg-white px-3 text-xs font-bold hover:border-pm-gold-dark"><Upload className="h-4 w-4" />Importar
          <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importar(f); e.target.value = ""; }} />
        </label>
        <button type="button" onClick={() => { if (window.confirm("Limpar toda a análise atual?")) setA(vazia()); }} className="inline-flex h-9 items-center gap-1 rounded-sm border border-[#C0201A]/40 bg-white px-3 text-xs font-bold text-[#C0201A] hover:bg-[#C0201A]/5"><RotateCcw className="h-4 w-4" />Limpar</button>
      </div>

      <Card><CardContent className="p-3">
        <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-pm-gold-dark">Pergunta analítica</label>
        <Input value={a.pergunta} onChange={(e) => setA((p) => ({ ...p, pergunta: e.target.value }))} placeholder="Ex.: Qual o papel da Alvo X na quadrilha?" />
      </CardContent></Card>

      <Card><CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-pm-black text-pm-gold-light">
                <th className="sticky left-0 z-10 min-w-[220px] bg-pm-black p-2 text-left text-[11px] font-bold uppercase tracking-wide">Evidência / argumento</th>
                <th className="min-w-[150px] p-2 text-left text-[11px] font-bold uppercase tracking-wide">Fonte</th>
                <th className="p-2 text-[11px] font-bold uppercase tracking-wide">Cred.</th>
                {a.hipoteses.map((h) => (
                  <th key={h.id} className="min-w-[120px] p-2 align-top">
                    <div className="flex items-start gap-1">
                      <input value={h.nome} onChange={(e) => setA((p) => ({ ...p, hipoteses: p.hipoteses.map((x) => x.id === h.id ? { ...x, nome: e.target.value } : x) }))}
                        className="w-full rounded-sm bg-white/10 px-1.5 py-1 text-xs font-semibold text-white placeholder-white/50 outline-none focus:bg-white/20" placeholder="Hipótese" />
                      {a.hipoteses.length > 1 && <button type="button" onClick={() => delHip(h.id)} title="Remover hipótese" className="mt-0.5 text-white/60 hover:text-white"><Trash2 className="h-3.5 w-3.5" /></button>}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.evidencias.map((e, idx) => (
                <tr key={e.id} className={idx % 2 ? "bg-pm-cream/40" : "bg-white"}>
                  <td className="sticky left-0 z-10 p-2 align-top" style={{ background: idx % 2 ? "#f7f4ec" : "#fff" }}>
                    <div className="flex items-start gap-1">
                      <textarea value={e.texto} onChange={(ev) => setA((p) => ({ ...p, evidencias: p.evidencias.map((x) => x.id === e.id ? { ...x, texto: ev.target.value } : x) }))}
                        rows={2} className="w-full resize-y rounded-sm border border-pm-line bg-white px-2 py-1 text-xs outline-none focus:border-pm-gold-dark" placeholder="Fato / indício observado" />
                      <button type="button" onClick={() => delEvid(e.id)} title="Remover evidência" className="mt-1 text-pm-muted hover:text-[#C0201A]"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                  <td className="p-2 align-top">
                    <Input value={e.fonte} onChange={(ev) => setA((p) => ({ ...p, evidencias: p.evidencias.map((x) => x.id === e.id ? { ...x, fonte: ev.target.value } : x) }))}
                      className={`h-8 text-xs ${e.fonte ? "" : "border-[#C0201A]/40"}`} placeholder="Fonte (obrigatória)" />
                  </td>
                  <td className="p-2 align-top">
                    <Select value={e.cred} onChange={(ev) => setA((p) => ({ ...p, evidencias: p.evidencias.map((x) => x.id === e.id ? { ...x, cred: ev.target.value as Cred } : x) }))} className="h-8 w-16 text-xs">
                      <option value="A">Alta</option><option value="M">Média</option><option value="B">Baixa</option>
                    </Select>
                  </td>
                  {a.hipoteses.map((h) => {
                    const r = marca(e.id, h.id);
                    const bg = r === "--" || r === "-" ? "bg-[#C0201A]/10" : r === "++" || r === "+" ? "bg-[#3f6b3a]/10" : "";
                    return (
                      <td key={h.id} className={`p-1 text-center align-middle ${bg}`}>
                        <Select value={r} onChange={(ev) => setMarca(e.id, h.id, ev.target.value as Rating)} className="h-8 w-full text-center text-xs font-bold">
                          {RATINGS.map((o) => <option key={o.v} value={o.v} title={o.nome}>{o.s}</option>)}
                        </Select>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-pm-black">
                <td className="sticky left-0 z-10 bg-pm-cream p-2 text-right text-[11px] font-bold uppercase tracking-wide text-pm-muted" colSpan={3}>Inconsistência (menor = mais provável)</td>
                {ranking.linha.map(({ h, inc }) => (
                  <td key={h.id} className={`p-2 text-center font-black ${ranking.avaliadas && inc === ranking.min ? "bg-pm-gold-light/50 text-pm-black" : "text-pm-ink"}`}>
                    {inc}
                    {ranking.avaliadas && inc === ranking.min && <div className="text-[9px] font-bold uppercase tracking-wide text-pm-gold-dark">mais provável</div>}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="sticky left-0 z-10 bg-white p-2 text-right text-[11px] uppercase tracking-wide text-pm-muted" colSpan={3}>Consistência (apoio)</td>
                {ranking.linha.map(({ h, con }) => <td key={h.id} className="p-2 text-center text-xs text-pm-muted">{con}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      </CardContent></Card>

      <p className="text-[11px] text-pm-muted">
        Leitura: descarte as hipóteses que acumulam inconsistências; foque nas evidências que <b>mais diferenciam</b> as hipóteses. Peso: Alta ×3, Média ×2, Baixa ×1. Fonte aberta é indício — confirme nos sistemas oficiais antes de usar em relatório. A análise fica salva só neste navegador; use <b>Exportar</b> para anexar ao levantamento.
      </p>
    </div>
  );
}
