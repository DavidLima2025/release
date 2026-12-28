import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BadgeCheck, ExternalLink, Gavel, Globe2, Loader2, Search, ShieldAlert, ShieldCheck, Star } from "lucide-react";
import { Card, CardContent } from "../components/ui/card";
import { Input, Select } from "../components/ui/input";
import { EVENTO_ABA, gravarAba, lerAba, type AbaOsint } from "../lib/osintAba";
import { ProcessosPanel } from "../components/ProcessosPanel";
import { TargetFichaModal } from "../components/TargetFichaModal";
import { ShareTargetModal } from "../components/ShareTargetModal";
import type { AppData } from "../hooks/useAppData";
import type { InvestigationsApi } from "../hooks/useInvestigations";
import type { Author } from "../lib/domain";

/** Fonte da lista: OSINT Brazuca (github.com/osintbrazuca/osint-brazuca, licença MIT), sem os itens de força bruta e de vazamento. */
type Link = { l?: string; u: string; uf?: string };
type Fonte = { n: string; c: string; d?: string; i?: string[]; o?: string[]; t?: string; of?: boolean; k: Link[] };
type Dados = { meta: { commit: string; data: string; total: number; input: Record<string, string>; output: Record<string, string> }; fontes: Fonte[] };

const FAV_KEY = "si6_osint_favoritas";
const lerFav = (): string[] => { try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); } catch { return []; } };
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
/** Nomes curtos do que o analista tem em mãos. */
const TEM: Record<string, string> = {
  cpf: "CPF", cnpj: "CNPJ", nome: "Nome", razao_social: "Razão social", placa: "Placa", chassi: "Chassi", renavam: "Renavam", imei: "IMEI",
  telefone: "Telefone", email: "E-mail", dominio: "Domínio", ip: "IP", cep: "CEP", endereco: "Endereço", numero_processo: "Nº processo",
  oab: "OAB", registro_profissional: "Registro profissional", titulo_eleitor: "Título de eleitor", municipio: "Município", coordenadas: "Coordenadas",
};

/** Três partes: a lista de fontes, a busca de processos e o que já saiu de condenação, absolvição e afins. */
export function OsintView({ data, notify, api, onOpenInTargets, onOpenInvestigation }: { api?: InvestigationsApi; onOpenInTargets: (id: string) => void; onOpenInvestigation: (id: string) => void; data: AppData; notify: (text: string, tone?: any) => void }) {
  const [aba, setAba] = useState<AbaOsint>(lerAba);
  const [ficha, setFicha] = useState<Author | null>(null); const [sharing, setSharing] = useState<Author | null>(null);
  const editar = data.permissions.edit && data.canView("alvos") ? (a: Author) => { setFicha(null); onOpenInTargets(a.id); } : undefined;
  const troca = (a: AbaOsint) => { setAba(a); gravarAba(a); };
  useEffect(() => { const f = () => setAba(lerAba()); window.addEventListener(EVENTO_ABA, f); return () => window.removeEventListener(EVENTO_ABA, f); }, []);
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Osint" className="grid grid-cols-3 gap-1 rounded-sm border border-pm-line bg-white p-1 lg:inline-grid">
        {([["fontes", "Fontes", Globe2], ["processos", "Processos", Search], ["resultados", "Condenações e prisões", Gavel]] as const).map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => troca(id)}
            className={`pm-tap flex min-h-11 flex-col items-center justify-center gap-1 rounded-sm px-2 py-1.5 text-xs font-bold leading-tight sm:flex-row sm:gap-2 sm:px-3 sm:text-sm ${aba === id ? "bg-pm-black text-white" : "text-pm-ink hover:bg-pm-line/40"}`}><Icon className="h-4 w-4 shrink-0" />{label}</button>
        ))}
      </div>
      {aba === "fontes" ? <Fontes /> : <ProcessosPanel key={aba} modo={aba} data={data} notify={notify} onOpenAuthor={(id) => setFicha(data.authors.find((a) => a.id === id) || null)} />}
      <TargetFichaModal author={ficha} data={data} api={api} onClose={() => setFicha(null)} onEdit={editar} onMove={editar} onShareMessage={setSharing} onOpenInvestigation={onOpenInvestigation} onOpenAuthor={setFicha} />
      <ShareTargetModal author={sharing} data={data} onClose={() => setSharing(null)} />
    </div>
  );
}

function Fontes() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [tem, setTem] = useState("");
  const [soFav, setSoFav] = useState(false);
  const [fav, setFav] = useState<string[]>(lerFav);
  const [limite, setLimite] = useState(60);

  useEffect(() => {
    Promise.all([import("../data/osint-brazuca.json"), import("../data/osint-oficial.json")]).then(([b, o]) => {
      const bz = (b as any).default as Dados;
      const of = (o as any).default as { meta: { output: Record<string, string> }; fontes: Fonte[] };
      const nomes = new Set(of.fontes.map((f) => norm(f.n)));
      const fontes = [...of.fontes, ...bz.fontes.filter((f) => !nomes.has(norm(f.n)))];
      setDados({ meta: { ...bz.meta, output: { ...bz.meta.output, ...of.meta.output }, total: fontes.length }, fontes });
    });
  }, []);
  useEffect(() => { setLimite(60); }, [q, cat, tem, soFav]);

  const cats = useMemo(() => {
    const n = new Map<string, number>();
    for (const f of dados?.fontes || []) n.set(f.c, (n.get(f.c) || 0) + 1);
    return [...n].sort((a, b) => a[0].localeCompare(b[0], "pt-BR"));
  }, [dados]);
  const tems = useMemo(() => {
    const n = new Map<string, number>();
    for (const f of dados?.fontes || []) for (const i of f.i || []) n.set(i, (n.get(i) || 0) + 1);
    return [...n].filter(([k]) => TEM[k]).sort((a, b) => b[1] - a[1]);
  }, [dados]);

  const lista = useMemo(() => {
    const termos = norm(q).split(/\s+/).filter(Boolean);
    return (dados?.fontes || []).filter((f) => {
      if (cat && f.c !== cat) return false;
      if (tem && !(f.i || []).includes(tem)) return false;
      if (soFav && !fav.includes(f.n)) return false;
      if (!termos.length) return true;
      const txt = norm(`${f.n} ${f.c} ${f.d || ""} ${f.k.map((l) => `${l.l || ""} ${l.u}`).join(" ")}`);
      return termos.every((t) => txt.includes(t));
    });
  }, [dados, q, cat, tem, soFav, fav]);

  const toggleFav = (n: string) => setFav((l) => {
    const next = l.includes(n) ? l.filter((x) => x !== n) : [...l, n];
    try { localStorage.setItem(FAV_KEY, JSON.stringify(next)); } catch { /* sem armazenamento */ }
    return next;
  });

  if (!dados) return <div className="flex items-center gap-3 py-20 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando fontes…</div>;
  const outLabel = (o: string) => dados.meta.output[o] || o.replace(/_/g, " ");

  return (
    <div className="space-y-4">
      <p className="text-sm text-pm-muted">{`${dados.meta.total} fontes públicas federais e de Minas Gerais, organizadas por tipo de consulta. Escolha o que você tem em mãos (CPF, placa, nome…) para ver onde pesquisar. As fontes `}<span className="inline-flex items-center gap-1 align-middle font-bold text-pm-ink"><BadgeCheck className="h-3.5 w-3.5 text-pm-gold-dark" />Oficiais</span>{` são portais de órgãos públicos, verificados pela SI.`}</p>

      <Card><CardContent className="flex items-start gap-2 p-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-pm-gold-dark" />
        <div className="min-w-0 flex-1">
          <p className="font-bold">Preservar prova antes que apaguem</p>
          <p className="text-xs text-pm-muted">Achou algo em fonte aberta (post, página, conversa) que pode sumir? Para valor de prova, a via oficial é a <b>ata notarial</b> em cartório, feita por tabelião — tem fé pública. Enquanto isso, salve print com data e hora e anote o link.</p>
        </div>
      </CardContent></Card>

      <div className="flex gap-2 rounded-sm border border-[#C0201A]/30 bg-[#C0201A]/5 p-3 text-xs text-pm-ink">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#C0201A]" />
        <p>Os sites abrem em outra aba e <b>registram o seu acesso</b> (IP, horário, o que foi buscado). Para alvo sensível, consulte de um ambiente não atribuível. Anote data, hora e link de cada achado e salve print — dado aberto também precisa de cadeia de custódia. Fonte aberta é indício: confirme nos sistemas oficiais antes de usar em relatório.</p>
      </div>

      <Card><CardContent className="space-y-3 p-3">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-pm-muted" />
          <Input className="pl-9" placeholder="Pesquisar fonte (ex.: placa, TJMG, mandado, embarcação…)" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="flex flex-wrap gap-2">
          <Select className="h-9 max-w-full flex-1 text-sm" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Todas as categorias ({dados.fontes.length})</option>
            {cats.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
          </Select>
          <button type="button" onClick={() => setSoFav((v) => !v)} className={`inline-flex h-9 items-center gap-1 rounded-sm border px-3 text-xs font-bold ${soFav ? "border-pm-gold-dark bg-pm-gold-light/40" : "border-pm-line bg-white"}`}>
            <Star className={`h-4 w-4 ${soFav ? "fill-pm-gold-dark text-pm-gold-dark" : ""}`} />Favoritas ({fav.length})
          </button>
        </div>
        <div>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-pm-muted">O que você tem em mãos</p>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={!tem} onClick={() => setTem("")}>Qualquer</Chip>
            {tems.map(([k, n]) => <Chip key={k} on={tem === k} onClick={() => setTem(tem === k ? "" : k)}>{TEM[k]} <span className="opacity-60">{n}</span></Chip>)}
          </div>
        </div>
      </CardContent></Card>

      <p className="text-xs text-pm-muted">{lista.length} fonte(s)</p>
      <div className="grid gap-3 md:grid-cols-2">
        {lista.slice(0, limite).map((f) => (
          <Card key={`${f.c}/${f.n}`}><CardContent className="space-y-2 p-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-pm-gold-dark">{f.c}</p>
                  {f.of && <span className="inline-flex items-center gap-1 rounded-sm bg-pm-black px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-pm-gold-light"><BadgeCheck className="h-3 w-3" />Oficial</span>}
                </div>
                <h3 className="font-bold leading-tight [overflow-wrap:anywhere]">{f.n}</h3>
              </div>
              <button type="button" title={fav.includes(f.n) ? "Tirar das favoritas" : "Marcar como favorita"} onClick={() => toggleFav(f.n)} className="rounded-sm p-1 hover:bg-pm-line/40">
                <Star className={`h-4 w-4 ${fav.includes(f.n) ? "fill-pm-gold-dark text-pm-gold-dark" : "text-pm-muted"}`} />
              </button>
            </div>
            {f.d && <p className="text-xs text-pm-muted [overflow-wrap:anywhere]">{f.d}</p>}
            {(f.i?.length || f.o?.length) ? (
              <p className="text-[11px] leading-snug">
                {f.i?.length ? <><b>Entra:</b> {f.i.map((i) => TEM[i] || i).join(", ")} </> : null}
                {f.o?.length ? <><b>Sai:</b> {f.o.slice(0, 4).map(outLabel).join(", ")}</> : null}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {f.k.slice(0, 8).map((l, i) => (
                <a key={i} href={l.u} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer"
                  className="pm-tap inline-flex max-w-full items-center gap-1 rounded-sm border border-pm-line bg-white px-2 py-1 text-[11px] font-semibold hover:border-pm-gold-dark">
                  <ExternalLink className="h-3 w-3 shrink-0" /><span className="truncate">{l.uf ? `${l.uf} · ` : ""}{l.l || host(l.u)}</span>
                </a>
              ))}
              {f.k.length > 8 && <span className="self-center text-[11px] text-pm-muted">+{f.k.length - 8} links (pesquise pela UF)</span>}
            </div>
          </CardContent></Card>
        ))}
      </div>
      {lista.length > limite && <div className="flex justify-center"><button type="button" onClick={() => setLimite((n) => n + 60)} className="rounded-sm border border-pm-line bg-white px-4 py-2 text-sm font-bold">Mostrar mais ({lista.length - limite})</button></div>}

      <p className="border-t border-pm-line pt-3 text-[11px] text-pm-muted">
        Fontes <b>Oficiais</b> (com selo): portais de órgãos públicos federais e de Minas Gerais, curados e verificados pela Seção de Inteligência. As demais vêm do projeto <a className="underline" href="https://github.com/osintbrazuca/osint-brazuca" target="_blank" rel="noopener noreferrer">OSINT Brazuca</a> (licença MIT), versão {dados.meta.commit} de {dados.meta.data.split("-").reverse().join("/")}, mantidas apenas as federais e de Minas Gerais. Ficaram de fora ferramentas de força bruta para descobrir CPF/nome e buscas por bases vazadas.
      </p>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className={`pm-tap rounded-sm border px-2 py-1 text-xs font-bold ${on ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white text-pm-ink"}`}>{children}</button>;
}
