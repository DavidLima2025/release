import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import type { AppData, Notify } from "./useAppData";
import type { InvestigationItem } from "../lib/investigation";
import type { RedsRow } from "../lib/planilha";

/** Prefixo dos fatos importados de planilha quando aparecem no mapa como fontes. */
export const REDS_PREFIX = "reds:";
export const isRedsItem = (item: { id: string }) => item.id.startsWith(REDS_PREFIX);

export type RedsFact = { id: string; importId: string; dedupKey: string; reds: string; date: string; time: string; crime: string; place: string; lat: number | null; lng: number | null; geoSource: string; createdAt: string };
export type RedsImport = { id: string; fileName: string; total: number; createdBy: string; createdByName: string; createdAt: string };

const normFact = (r: any): RedsFact => ({
  id: r.id, importId: r.import_id, dedupKey: r.dedup_key, reds: r.reds || "", date: r.event_date || "", time: r.event_time || "", crime: r.crime || "",
  place: r.place || "", lat: r.lat ?? null, lng: r.lng ?? null, geoSource: r.geo_source || "", createdAt: r.created_at || "",
});
const normImport = (r: any): RedsImport => ({ id: r.id, fileName: r.file_name, total: r.total || 0, createdBy: r.created_by || "", createdByName: r.created_by_name || "", createdAt: r.created_at || "" });

const PAGE = 1000;
const CHUNK = 500;

export function useReds(data: AppData, notify: Notify) {
  const [facts, setFacts] = useState<RedsFact[]>([]);
  const [imports, setImports] = useState<RedsImport[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setFailed(false);
    try {
      const imp = await supabase.from("reds_imports").select("*").order("created_at", { ascending: false });
      if (imp.error) throw imp.error;
      const all: RedsFact[] = [];
      // O servidor devolve no máximo 1000 linhas por vez.
      for (let from = 0; ; from += PAGE) {
        const { data: rows, error } = await supabase.from("reds_facts").select("*").order("id").range(from, from + PAGE - 1);
        if (error) throw error;
        all.push(...(rows || []).map(normFact));
        if (!rows || rows.length < PAGE) break;
      }
      setImports((imp.data || []).map(normImport)); setFacts(all);
    } catch (error) { console.error(error); setFailed(true); notify("Não foi possível carregar os REDS importados.", "error"); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  /** Grava em blocos. Se um bloco falhar, desfaz a importação inteira para não ficar pela metade. */
  async function importRows(fileName: string, rows: RedsRow[], onProgress: (done: number) => void): Promise<number | null> {
    const u = data.currentUser;
    if (!u || !rows.length) return null;
    const created = await supabase.from("reds_imports").insert({ file_name: fileName.slice(0, 200), total: rows.length, created_by: u.id, created_by_name: u.warName || u.name }).select("*").single();
    if (created.error) { console.error(created.error); notify("Não foi possível iniciar a importação.", "error"); return null; }
    const importId = created.data.id as string;
    let saved = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const block = rows.slice(i, i + CHUNK).map((r) => ({
        import_id: importId, dedup_key: r.dedupKey, reds: r.reds || null, event_date: r.date || null, event_time: r.time || null, crime: r.crime || null,
        place: r.place || null, lat: r.lat, lng: r.lng, geo_source: r.lat === null ? null : "Planilha",
      }));
      const { data: ins, error } = await supabase.from("reds_facts").upsert(block, { onConflict: "dedup_key", ignoreDuplicates: true }).select("id");
      if (error) {
        console.error(error);
        const undone = await supabase.from("reds_imports").delete().eq("id", importId);
        notify(undone.error ? "A importação falhou no meio. Use “Desfazer” na lista de importações." : "A importação falhou e foi desfeita. Tente de novo.", "error");
        await load();
        return null;
      }
      saved += ins?.length || 0;
      onProgress(Math.min(rows.length, i + CHUNK));
    }
    await data.addAudit("REDS importados", `Importou ${saved} REDS da planilha "${fileName}" para o mapa criminal.`);
    await load();
    return saved;
  }

  async function undoImport(imp: RedsImport) {
    const n = facts.filter((f) => f.importId === imp.id).length;
    if (!window.confirm(`Desfazer a importação "${imp.fileName}"? ${n} fato(s) saem do mapa, com os locais marcados à mão. Esta ação não pode ser desfeita.`)) return;
    const { data: gone, error } = await supabase.from("reds_imports").delete().eq("id", imp.id).select("id");
    if (error || !gone?.length) { notify("Não foi possível desfazer. Só quem importou ou um gestor pode.", "error"); return; }
    await data.addAudit("Importação de REDS desfeita", `Desfez a planilha "${imp.fileName}" (${n} fatos).`);
    notify("Importação desfeita.");
    await load();
  }

  async function setLocation(item: InvestigationItem, geo: { lat: number | null; lng: number | null; geoSource?: string }, silent = false) {
    const id = item.id.slice(REDS_PREFIX.length);
    const { data: saved, error } = await supabase.from("reds_facts").update({ lat: geo.lat, lng: geo.lng, geo_source: geo.geoSource || null }).eq("id", id).select("*").single();
    if (error) { notify("Erro ao gravar o local no mapa.", "error"); return null; }
    setFacts((list) => list.map((f) => (f.id === id ? normFact(saved) : f)));
    if (!silent) notify("Local gravado no mapa.");
    return saved;
  }

  const items = useMemo<InvestigationItem[]>(() => facts.map((f) => ({
    id: `${REDS_PREFIX}${f.id}`, investigationId: "", kind: "Boletim de ocorrência", title: [f.crime || "OCORRÊNCIA", f.place].filter(Boolean).join(" — "),
    itemDate: f.date, source: "Planilha REDS", reference: f.reds, url: "", sourceRating: "", infoRating: "", summary: "", authorIds: [], filePath: "", fileName: "",
    fileSize: 0, mimeType: "", includeInReport: false, createdAt: f.createdAt, lat: f.lat, lng: f.lng, geoSource: f.geoSource, place: f.place, eventTime: f.time, crime: f.crime || "SEM NATUREZA",
  })), [facts]);

  return { facts, imports, items, loading, failed, importRows, undoImport, setLocation, reload: load };
}
export type RedsApi = ReturnType<typeof useReds>;
