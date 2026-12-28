import { useEffect, useState } from "react";
import { AlertTriangle, ArchiveRestore, Database, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Card, CardContent, SectionHeader } from "./ui/card";
import { INTEL_BUCKET, supabase } from "../supabase";
import { thumbPath } from "../lib/thumbs";
import { files } from "../lib/files";
import type { AppData } from "../hooks/useAppData";

type TrashRow = { id: string; table_name: string; label: string | null; deleted_by_name: string | null; deleted_at: string; restored_at: string | null; tx: number };

const TABLE_LABEL: Record<string, string> = {
  crime_authors: "Alvo", author_photos: "Foto", author_reports: "Relatório/BO", author_folders: "Pasta", demands: "Demanda",
  demand_attachments: "Anexo de demanda", workflows: "Etapa", investigations: "Levantamento de inteligência", investigation_targets: "Alvo do levantamento de inteligência",
  investigation_links: "Vínculo", investigation_items: "Item do levantamento de inteligência", intake_submissions: "Cadastro recebido", intake_links: "Link externo",
};
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Alertas de segurança, lixeira (restaurar) e exportação dos dados. */
export function SecurityPanel({ data }: { data: AppData }) {
  const isAdmin = data.permissions.users;
  const [alerts, setAlerts] = useState<{ level: string; text: string }[] | null>(null);
  const [trash, setTrash] = useState<TrashRow[] | null>(null);
  const [busy, setBusy] = useState("");

  const load = async () => {
    const [a, t] = await Promise.all([
      supabase.rpc("security_alerts"),
      supabase.from("trash").select("id,table_name,label,deleted_by_name,deleted_at,restored_at,tx").is("restored_at", null).order("deleted_at", { ascending: false }).limit(200),
    ]);
    setAlerts(((a.data as any) || []) as any);
    setTrash(((t.data as any) || []) as TrashRow[]);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Agrupa o que foi apagado na mesma operação (ex.: alvo + fotos + relatórios).
  const groups: TrashRow[][] = [];
  (trash || []).forEach((r) => { const g = groups.find((x) => x[0].tx === r.tx); if (g) g.push(r); else groups.push([r]); });

  const restore = async (g: TrashRow[]) => {
    const main = g.find((r) => !["author_photos", "author_reports", "investigation_links", "investigation_targets", "demand_attachments"].includes(r.table_name)) || g[0];
    if (!window.confirm(`Restaurar "${main.label || TABLE_LABEL[main.table_name]}"${g.length > 1 ? ` e mais ${g.length - 1} item(ns) apagados junto` : ""}?`)) return;
    setBusy(main.id);
    const { data: res, error } = await supabase.rpc("trash_restore", { p_id: main.id });
    if (error) { setBusy(""); window.alert(error.message); return; }
    // Devolve os arquivos que estavam na lixeira do armazenamento.
    const byBucket: Record<string, string[]> = {};
    (((res as any)?.files || []) as { bucket: string; path: string }[]).forEach((f) => { (byBucket[f.bucket] ||= []).push(f.path); });
    for (const [b, ps] of Object.entries(byBucket)) if (ps.length) { await files.from(b).restore(ps); if (b === INTEL_BUCKET) await files.from(b).restore(ps.map(thumbPath)); }
    setBusy("");
    data.reload();
    load();
  };

  const purge = async () => {
    if (!window.confirm("Apagar DE VEZ o que está na lixeira há mais de 90 dias? Não dá para desfazer.")) return;
    setBusy("purge");
    const { data: res, error } = await supabase.rpc("trash_purge", { p_days: 90 });
    if (error) { setBusy(""); window.alert(error.message); return; }
    const list = ((res as any)?.files || []) as { bucket: string; path: string }[];
    const byBucket: Record<string, string[]> = {};
    list.forEach((f) => { (byBucket[f.bucket] ||= []).push(f.path); });
    for (const [b, ps] of Object.entries(byBucket)) { await files.from(b).purge(ps); if (b === INTEL_BUCKET) await files.from(b).purge(ps.map(thumbPath)); }
    setBusy("");
    load();
  };

  // Exportação de segurança: todas as tabelas em um arquivo JSON (os arquivos ficam no armazenamento).
  const exportAll = async () => {
    setBusy("export");
    const tables = ["crime_authors", "author_photos", "author_reports", "author_folders", "demands", "demand_attachments", "workflows",
      "investigations", "investigation_targets", "investigation_links", "investigation_items", "intake_links", "intake_submissions", "target_roles"];
    const out: Record<string, unknown> = { exportado_em: new Date().toISOString(), por: data.currentUser?.warName };
    for (const t of tables) {
      const rows: unknown[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: d, error } = await supabase.from(t).select("*").range(from, from + 999);
        if (error) { out[`${t}_erro`] = error.message; break; }
        rows.push(...(d || []));
        if (!d || d.length < 1000) break;
      }
      out[t] = rows;
    }
    const blob = new Blob([JSON.stringify(out)], { type: "application/json" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = `si-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
    data.addAudit("Exportação de dados", "Baixou a cópia de segurança completa do banco (JSON).");
    setBusy("");
  };

  return (
    <Card>
      <CardContent>
        <SectionHeader icon={AlertTriangle} title="Segurança" subtitle="Alertas automáticos, lixeira e cópia de segurança." actions={<Button size="sm" onClick={load}><RefreshCw />Atualizar</Button>} />
        <div className="space-y-2">
          {alerts === null ? <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Conferindo…</p>
            : alerts.length === 0 ? <p className="text-sm font-semibold text-status-done">Nenhum alerta: sem tentativas de invasão, exclusões ou downloads em massa recentes.</p>
            : alerts.map((a, i) => <p key={i} className={`rounded-sm border-l-4 px-3 py-2 text-sm font-semibold ${a.level === "alto" ? "border-status-late bg-red-50 text-status-late" : "border-[#d7b65a] bg-[#fff8e5] text-[#8a6200]"}`}>{a.text}</p>)}
        </div>

        <div className="mt-6 flex flex-wrap items-baseline justify-between gap-2">
          <p className="pm-eyebrow">Lixeira ({groups.length})</p>
          <div className="flex flex-wrap gap-2">
            {isAdmin && <Button size="sm" onClick={exportAll} disabled={busy === "export"}>{busy === "export" ? <Loader2 className="animate-spin" /> : <Database />}Baixar cópia de segurança</Button>}
            {isAdmin && <Button size="sm" variant="danger" onClick={purge} disabled={busy === "purge"}><Trash2 />Esvaziar itens com mais de 90 dias</Button>}
          </div>
        </div>
        <p className="mb-2 text-xs text-pm-muted">Tudo o que é apagado fica aqui, com quem apagou e quando. Restaurar traz de volta também o que foi apagado junto (ex.: fotos do alvo).</p>
        {!trash ? null : groups.length === 0 ? <p className="text-sm text-pm-muted">Lixeira vazia.</p> : (
          <ul className="max-h-96 space-y-1.5 overflow-auto">
            {groups.map((g) => {
              const main = g.find((r) => !["author_photos", "author_reports", "investigation_links", "investigation_targets", "demand_attachments"].includes(r.table_name)) || g[0];
              return (
                <li key={main.id} className="flex flex-wrap items-center gap-2 rounded-sm border border-pm-line bg-white px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1"><b>{TABLE_LABEL[main.table_name] || main.table_name}:</b> {main.label || "—"}{g.length > 1 && <span className="text-pm-muted"> + {g.length - 1} item(ns)</span>}
                    <span className="block text-xs text-pm-muted">Apagado por {main.deleted_by_name || "?"} em {when(main.deleted_at)}</span></span>
                  <Button size="sm" onClick={() => restore(g)} disabled={busy === main.id}>{busy === main.id ? <Loader2 className="animate-spin" /> : <ArchiveRestore />}Restaurar</Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
