import { useMemo, useRef, useState } from "react";
import { FileSpreadsheet, Loader2, Undo2, Upload } from "lucide-react";
import { Modal } from "./ui/modal";
import { Button } from "./ui/button";
import { Select } from "./ui/input";
import type { RedsApi } from "../hooks/useReds";
import type { AppData } from "../hooks/useAppData";
import { formatBR } from "../lib/dates";
import { FIELDS, findHeader, guessColumns, parseDate, parseRows, parseTime, readSpreadsheet, type FieldKey, type Mapping, type Sheet } from "../lib/planilha";

/** Importação da planilha de REDS: escolhe o arquivo, confere as colunas, vê a prévia e grava. */
export function RedsImportModal({ open, onClose, reds, data }: { open: boolean; onClose: () => void; reds: RedsApi; data: AppData }) {
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [si, setSi] = useState(0);
  const [header, setHeader] = useState(0);
  const [map, setMap] = useState<Mapping>({});
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

  const sheet = sheets[si];
  const pick = (list: Sheet[], index: number) => { const h = findHeader(list[index].rows); setSi(index); setHeader(h); setMap(guessColumns(list[index].rows[h])); };
  const reset = () => { setSheets([]); setFileName(""); setError(""); setSaved(null); setProgress(null); };
  const close = () => { if (progress !== null) return; reset(); onClose(); };

  async function onFile(file?: File) {
    if (input.current) input.current.value = "";
    if (!file) return;
    reset(); setReading(true);
    try {
      const list = await readSpreadsheet(file);
      // Abre na aba com mais colunas reconhecidas.
      const best = list.map((s, i) => [i, Object.keys(guessColumns(s.rows[findHeader(s.rows)])).length] as const).sort((a, b) => b[1] - a[1])[0][0];
      setFileName(file.name); setSheets(list); pick(list, best);
    } catch (e: any) { console.error(e); setError(e?.message || "Não foi possível ler o arquivo."); }
    finally { setReading(false); }
  }

  const result = useMemo(() => (sheet ? parseRows(sheet, header, map) : null), [sheet, header, map]);
  const known = useMemo(() => new Set(reds.facts.map((f) => f.dedupKey)), [reds.facts]);
  const fresh = useMemo(() => (result ? result.rows.filter((r) => !known.has(r.dedupKey)) : []), [result, known]);
  const already = result ? result.rows.length - fresh.length : 0;
  const noCoord = fresh.filter((r) => r.lat === null).length;
  const hasGeo = (map.lat !== undefined && map.lng !== undefined) || map.coord !== undefined;
  const ready = map.date !== undefined && (hasGeo || map.street !== undefined || map.district !== undefined);

  async function save() {
    setProgress(0);
    const n = await reds.importRows(fileName, fresh, setProgress);
    setProgress(null);
    if (n !== null) { setSheets([]); setSaved(n); }
  }

  const tile = (n: number, label: string, tone = "") => <div className="rounded-sm border border-pm-line bg-white p-2.5"><p className={`font-display text-2xl font-black leading-none ${tone}`}>{n.toLocaleString("pt-BR")}</p><p className="mt-1 text-xs text-pm-muted">{label}</p></div>;
  const footer = sheet && result ? <>
    <Button onClick={reset} disabled={progress !== null}>Trocar arquivo</Button>
    <Button variant="primary" onClick={save} disabled={!ready || !fresh.length || progress !== null || reds.loading || reds.failed}>
      {progress !== null ? <><Loader2 className="animate-spin" />Gravando {progress.toLocaleString("pt-BR")} de {fresh.length.toLocaleString("pt-BR")}</> : <><Upload />Importar {fresh.length.toLocaleString("pt-BR")} REDS</>}
    </Button></> : undefined;

  return (
    <Modal open={open} onClose={close} size="lg" title="Importar planilha de REDS" footer={footer}>
      <input ref={input} type="file" accept=".xlsx,.xlsm,.csv,.txt,.xls" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      {error && <p className="mb-3 rounded-sm border border-status-late/40 bg-status-late/10 px-3 py-2 text-sm font-semibold text-status-late">{error}</p>}
      {saved !== null && <p className="mb-3 rounded-sm bg-status-done/10 px-3 py-2 text-sm font-semibold text-status-done">{saved.toLocaleString("pt-BR")} REDS importados para o mapa.</p>}

      {!sheet && <>
        <button type="button" onClick={() => input.current?.click()} disabled={reading}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]); }}
          className="flex w-full flex-col items-center gap-2 rounded-sm border-2 border-dashed border-pm-line bg-pm-cream/60 px-4 py-8 text-center hover:border-pm-gold">
          {reading ? <Loader2 className="h-8 w-8 animate-spin text-pm-gold-dark" /> : <FileSpreadsheet className="h-8 w-8 text-pm-gold-dark" />}
          <b>{reading ? "Lendo a planilha…" : "Escolher planilha"}</b>
          <span className="text-sm text-pm-muted">Excel (.xlsx) ou CSV. Precisa ter uma linha com os nomes das colunas.</span>
        </button>
        <p className="mt-3 text-sm text-pm-muted">Só vão para o sistema: nº do REDS, data, hora, natureza, endereço e coordenada. Nomes de envolvidos e outras colunas são ignorados.</p>
        {reds.imports.length > 0 && <div className="mt-5">
          <p className="pm-label">Planilhas importadas</p>
          <ul className="divide-y divide-pm-line rounded-sm border border-pm-line bg-white">
            {reds.imports.map((imp) => (
              <li key={imp.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{imp.fileName}</p>
                  <p className="text-xs text-pm-muted">{reds.facts.filter((f) => f.importId === imp.id).length.toLocaleString("pt-BR")} fatos · {new Date(imp.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}{imp.createdByName ? ` · ${imp.createdByName}` : ""}</p></div>
                {data.permissions.edit && <Button size="sm" variant="danger" onClick={() => reds.undoImport(imp)}><Undo2 />Desfazer</Button>}
              </li>
            ))}
          </ul>
        </div>}
      </>}

      {sheet && result && <div className="space-y-5">
        <div>
          <p className="text-sm"><b>{fileName}</b></p>
          {sheets.length > 1 && <label className="mt-2 block max-w-xs"><span className="pm-label">Aba da planilha</span><Select value={String(si)} onChange={(e) => pick(sheets, Number(e.target.value))}>{sheets.map((s, i) => <option key={i} value={i}>{s.name} ({s.rows.length} linhas)</option>)}</Select></label>}
        </div>
        <div>
          <p className="pm-label">1. Confira as colunas</p>
          <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {FIELDS.filter((f) => f.key !== "coord" || map.lat === undefined || map.lng === undefined).map((f) => {
              const raw = map[f.key] === undefined ? "" : sheet.rows.slice(header + 1, header + 30).map((r) => r[map[f.key]!]).find(Boolean) || "";
              const day = f.key === "date" ? parseDate(raw).date : "";
              const sample = day ? formatBR(day) : (f.key === "time" && parseTime(raw)) || raw;
              return (
                <label key={f.key} className="block text-sm"><span className="font-bold">{f.label}</span>{f.hint && <span className="text-xs text-pm-muted"> ({f.hint})</span>}
                  <Select className="mt-1 h-9" value={map[f.key] === undefined ? "" : String(map[f.key])} onChange={(e) => setMap((m) => { const n = { ...m }; if (e.target.value === "") delete n[f.key as FieldKey]; else n[f.key as FieldKey] = Number(e.target.value); return n; })}>
                    <option value="">Não tem</option>
                    {sheet.rows[header].map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                  </Select>
                  {sample && <span className="block truncate text-xs text-pm-muted">Ex.: {sample}</span>}
                </label>
              );
            })}
          </div>
          {!ready && <p className="mt-3 text-sm font-semibold text-status-late">Indique pelo menos a coluna da data do fato e a do local (coordenada, endereço ou bairro).</p>}
        </div>
        <div>
          <p className="pm-label">2. Confira o resultado</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tile(fresh.length, "novos, serão importados", "text-status-done")}
            {tile(already, "já estavam no sistema")}
            {tile(result.repeated, "linhas repetidas na planilha")}
            {tile(noCoord, "sem coordenada: vão para a aba “Local”", noCoord ? "text-status-risk" : "")}
          </div>
          {(result.badDate > 0 || result.badCoord > 0 || result.empty > 0) && <div className="mt-2 rounded-sm bg-pm-cream px-3 py-2 text-sm">
            {[result.badDate && `${result.badDate} com data não reconhecida`, result.badCoord && `${result.badCoord} com coordenada inválida ou fora de Minas`, result.empty && `${result.empty} linha(s) sem dados, ignoradas`].filter(Boolean).join(" · ")}
            {result.samples.length > 0 && <ul className="mt-1 text-xs text-pm-muted">{result.samples.map((s) => <li key={`${s.line}${s.problem}`}>Linha {s.line}: {s.problem}</li>)}</ul>}
          </div>}
          {fresh.length > 0 && <div className="mt-3 overflow-x-auto rounded-sm border border-pm-line"><table className="w-full min-w-[620px] text-left text-xs">
            <thead className="bg-pm-black text-white"><tr>{["REDS", "Data", "Hora", "Natureza", "Local", "Coordenada"].map((h) => <th key={h} className="px-2 py-1.5">{h}</th>)}</tr></thead>
            <tbody>{fresh.slice(0, 5).map((r) => <tr key={r.dedupKey} className="border-t border-pm-line bg-white"><td className="whitespace-nowrap px-2 py-1.5">{r.reds || "—"}</td><td className="whitespace-nowrap px-2">{r.date ? formatBR(r.date) : "—"}</td><td className="px-2">{r.time || "—"}</td><td className="px-2">{r.crime || "—"}</td><td className="px-2">{r.place || "—"}</td><td className="whitespace-nowrap px-2">{r.lat === null ? "—" : `${r.lat.toFixed(5)}, ${r.lng!.toFixed(5)}`}</td></tr>)}</tbody>
          </table></div>}
        </div>
      </div>}
    </Modal>
  );
}
