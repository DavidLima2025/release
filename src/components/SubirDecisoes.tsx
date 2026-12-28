import { useRef, useState } from "react";
import { FileText, Loader2, Upload } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import { ATO_NOME, ATO_ORDEM, CNJ, lerAto, type Ato } from "../lib/atos";
import { Button } from "./ui/button";
import { Select } from "./ui/input";
import { Modal } from "./ui/modal";

export type Vinculo = { number: string; authorId: string; sure: boolean };
type Linha = { key: string; file: File; number: string; ato: Ato; authorId: string; on: boolean; aviso: string };

export const BAIXADA = "baixada do tribunal";
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]+/g, " ").trim();
const LIGA = /\b(DE|DA|DO|DAS|DOS|E)\b/g;
const chave = (s: string) => norm(s).replace(LIGA, " ").replace(/\s+/g, " ").trim();

/** Recebe os PDFs que a pessoa baixou no tribunal, lê o número do processo e propõe em qual ficha guardar. */
export function SubirDecisoes({ data, notify, vinculos, fixo, label = "Subir decisões baixadas", size = "md" }: { data: AppData; notify: (t: string, tone?: any) => void; vinculos: Vinculo[]; fixo?: { number: string; authorId: string }; label?: string; size?: "sm" | "md" }) {
  const input = useRef<HTMLInputElement>(null);
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [lendo, setLendo] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function ler(files: File[]) {
    const pdfs = files.filter((f) => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (!pdfs.length) { notify("Escolha arquivos em PDF.", "error"); return; }
    const { extractPdfItems } = await import("../lib/pdf");
    const out: Linha[] = [];
    for (const [i, file] of pdfs.entries()) {
      setLendo(`Lendo ${i + 1} de ${pdfs.length}…`);
      let texto = "";
      try { texto = (await extractPdfItems(file)).map((x) => x.str).join(" "); } catch { /* protegido ou digitalizado: a pessoa escolhe */ }
      const number = texto.match(CNJ)?.[0] || file.name.match(CNJ)?.[0] || "";
      const ato = lerAto(`${file.name}`, texto).ato;
      const base = { file, number: number || fixo?.number || "", ato: ato === "aviso" ? "decisao" as Ato : ato };
      const add = (authorId: string, on: boolean, aviso: string) => out.push({ ...base, key: `${i}-${authorId}`, authorId, on, aviso });
      if (fixo) { add(fixo.authorId, !number || number === fixo.number, number && number !== fixo.number ? `Este PDF é de outro processo: ${number}` : ""); continue; }
      let porNumero = vinculos.filter((v) => number && v.number === number);
      if (number && !porNumero.length) { // processo de possível homônimo: não fica carregado na tela
        const { data: achou } = await supabase.from("court_findings").select("author_id").eq("process_number", number).eq("status", "novo");
        porNumero = [...new Set((achou || []).map((x: any) => x.author_id as string))].map((authorId) => ({ number, authorId, sure: false }));
      }
      if (porNumero.length) { porNumero.forEach((v) => add(v.authorId, v.sure, v.sure ? "Processo já ligado a este alvo" : "Só o nome confere neste processo")); continue; }
      const corrido = ` ${chave(texto)} `;
      const porNome = texto ? data.authors.filter((a) => chave(a.name).split(" ").length >= 3 && corrido.includes(` ${chave(a.name)} `)) : [];
      if (porNome.length) porNome.forEach((a) => add(a.id, false, "Nome encontrado no texto: confira antes de marcar"));
      else add("", false, texto ? "Nenhum alvo reconhecido: escolha" : "PDF sem texto para ler: escolha o alvo");
    }
    setLendo(""); setLinhas(out);
  }

  const muda = (key: string, p: Partial<Linha>) => setLinhas((l) => l && l.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const prontas = (linhas || []).filter((l) => l.on && l.authorId);
  async function salvar() {
    setSalvando(true);
    let n = 0; const falhou: string[] = [];
    for (const l of prontas) {
      const author = data.authors.find((a) => a.id === l.authorId);
      if (!author) continue;
      const nome = `${ATO_NOME[l.ato]}${l.number ? ` ${l.number}` : ""} - ${l.file.name.replace(/\.pdf$/i, "").replace(CNJ, "").replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().slice(0, 50) || "documento"}.pdf`;
      const ok = await data.uploadAuthorFile(author, new File([l.file], nome, { type: "application/pdf" }), "report", { silent: true, noAudit: true, description: `Processo judicial: ${ATO_NOME[l.ato]} ${BAIXADA}${l.number ? `, ${l.number}` : ""}` });
      if (ok) { n += 1; if (l.number) { const { lerPdf, preencherPeloPdf } = await import("../lib/guardarProcesso"); await preencherPeloPdf(author, l.number, "", await lerPdf(l.file)).catch(() => ""); } } else falhou.push(l.key);
    }
    if (n) await data.addAudit("Decisão anexada", `Anexou ${n} documento(s) judicial(is) em ficha de alvo.`);
    setSalvando(false);
    if (falhou.length) { setLinhas((l) => l && l.filter((x) => falhou.includes(x.key))); notify(`${n} guardada(s) e ${falhou.length} com falha. Tente de novo.`, "error"); }
    else { setLinhas(null); notify(n === 1 ? "Decisão guardada na ficha." : `${n} decisões guardadas nas fichas.`); }
  }

  return (
    <>
      <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ""; if (f.length) ler(f); }} />
      <Button size={size} variant="outline" disabled={Boolean(lendo)} onClick={() => input.current?.click()}>{lendo ? <Loader2 className="animate-spin" /> : <Upload />}{lendo || label}</Button>
      <Modal open={Boolean(linhas)} onClose={() => { if (!salvando) setLinhas(null); }} title="Guardar decisões nas fichas" eyebrow="Processos judiciais"
        footer={<><Button variant="outline" disabled={salvando} onClick={() => setLinhas(null)}>Cancelar</Button><Button variant="gold" disabled={!prontas.length || salvando} onClick={salvar}>{salvando ? <Loader2 className="animate-spin" /> : null}{salvando ? "Guardando…" : `Guardar ${prontas.length}`}</Button></>}>
        <p className="mb-3 text-sm text-pm-muted">Confira o alvo de cada arquivo. Só os marcados são guardados.</p>
        <div className="space-y-2">{(linhas || []).map((l) => (
          <div key={l.key} className={`rounded-sm border bg-white p-3 ${l.on ? "border-pm-gold" : "border-pm-line"}`}>
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[#9B8A5C]" checked={l.on} disabled={!l.authorId} onChange={(e) => muda(l.key, { on: e.target.checked })} />
              <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-sm font-bold"><FileText className="h-4 w-4 shrink-0 text-pm-gold-dark" /><span className="truncate">{l.file.name}</span></span>
                <span className="block text-xs text-pm-muted">{l.number ? `Processo ${l.number}` : "Número do processo não encontrado"}{l.aviso ? `. ${l.aviso}.` : "."}</span></span>
            </label>
            <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_160px]">
              <Select aria-label="Alvo" value={l.authorId} onChange={(e) => muda(l.key, { authorId: e.target.value, on: Boolean(e.target.value) })}><option value="">Escolha o alvo</option>{[...data.authors].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
              <Select aria-label="Tipo de documento" value={l.ato} onChange={(e) => muda(l.key, { ato: e.target.value as Ato })}>{ATO_ORDEM.filter((a) => a !== "aviso").map((a) => <option key={a} value={a}>{ATO_NOME[a]}</option>)}</Select>
            </div>
          </div>))}</div>
      </Modal>
    </>
  );
}
