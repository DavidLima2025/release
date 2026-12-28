import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";
import { Camera, Check, CheckSquare, ChevronDown, Combine, Edit3, Eye, FolderInput, FolderOpen, Images, Inbox, Link2, MessageCircle, MoreVertical, Plus, ScanText, Search, Trash2, Upload, UserPlus, UserRound, X } from "lucide-react";
import { Button } from "../components/ui/button";
import { Card, CardContent, EmptyState, SectionHeader } from "../components/ui/card";
import { Field, Input, Select, Textarea } from "../components/ui/input";
import { Badge } from "../components/ui/badge";
import { Modal } from "../components/ui/modal";
import { Author, AuthorCategory, EXTRA_FIELDS, matchesText } from "../lib/domain";
import type { AppData } from "../hooks/useAppData";
import type { InvestigationsApi } from "../hooks/useInvestigations";
import { BoAuthorModal } from "../components/BoAuthorModal";
import { PhotoBatchModal } from "../components/PhotoBatchModal";
import { IntakeInboxModal, IntakeLinksModal } from "../components/IntakeModals";
import { ShareTargetModal } from "../components/ShareTargetModal";
import { useIntake } from "../hooks/useIntake";
import { ContextMenu, FolderModal, MenuItem, MoveModal } from "../components/TargetParts";
import { TargetFichaModal } from "../components/TargetFichaModal";
import { indexReds } from "../lib/companions";
import { cresce } from "../lib/movimento";
import { makeThumb, wantsThumb } from "../lib/thumbs";
import { DuplicatesModal, MergeModal, MergePicker, findDuplicates } from "../components/MergeAuthors";

const STEP = 48;
const EMPTY_AUTHOR = { name: "", alias: "", motherName: "", fatherName: "", birthDate: "", document: "", address: "", neighborhood: "", city: "Belo Horizonte", crimes: "", categoryId: "", status: "Suspeito", riskLevel: "Médio", notes: "", extra: {} as Record<string, string> };
const riskTab = (risk: string) => (risk === "Alto" ? "bg-status-late text-white" : risk === "Médio" ? "bg-status-risk text-pm-black" : "bg-status-done text-white");

export function TargetsView({ data, api, onOpenInvestigation, notify, focusId, onFocusDone }: { data: AppData; api?: InvestigationsApi; onOpenInvestigation?: (id: string) => void; notify: (text: string, tone?: any) => void; focusId?: string; onFocusDone?: () => void }) {
  const intake = useIntake(data, notify, data.permissions.targets);
  const [linksOpen, setLinksOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [sharing, setSharing] = useState<Author | null>(null);
  const [boOpen, setBoOpen] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false);
  const { authorCategories: folders, authors, authorPhotos: photos } = data;
  const [folderId, setFolderId] = useState("all");
  const [query, setQuery] = useState("");
  const [ficha, setFicha] = useState<Author | null>(null);
  const abreFicha = (a: Author) => cresce(`[data-alvo="${a.id}"]`, "[data-janela]", () => setFicha(a));
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ kind: "card"; author: Author; at: { x: number; y: number } } | { kind: "folder"; folder: AuthorCategory; at: { x: number; y: number } } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Vindo de outra tela (ex.: rede de vínculos): abre a ficha do alvo.
  useEffect(() => {
    if (!focusId) return;
    const a = data.authors.find((x) => x.id === focusId);
    if (a) setFicha(a);
    onFocusDone?.();
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [folderModal, setFolderModal] = useState<{ open: boolean; folder: AuthorCategory | null }>({ open: false, folder: null });
  const [dragOver, setDragOver] = useState("");
  const [merging, setMerging] = useState<Author[]>([]);
  const [dupOpen, setDupOpen] = useState(false);
  const [mergeWith, setMergeWith] = useState<Author | null>(null);
  const dupCount = useMemo(() => findDuplicates(authors).length, [authors]);
  // Quantos BOs cada alvo tem e com quantos parceiros já apareceu.
  const bosByAuthor = useMemo(() => {
    const { byReds } = indexReds(authors, data.authorReports, api?.items || []);
    const count = new Map<string, { bos: number; partners: Set<string> }>();
    for (const people of byReds.values()) for (const id of people.keys()) {
      const c = count.get(id) || { bos: 0, partners: new Set<string>() };
      c.bos += 1; people.forEach((_, other) => other !== id && c.partners.add(other));
      count.set(id, c);
    }
    return count;
  }, [authors, data.authorReports, api?.items]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Author | null>(null);
  const [form, setForm] = useState(EMPTY_AUTHOR);
  const [photo, setPhoto] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderFilter, setFolderFilter] = useState("");
  const [firstLoad, setFirstLoad] = useState(true);
  useEffect(() => { const t = window.setTimeout(() => setFirstLoad(false), 900); return () => window.clearTimeout(t); }, []);

  useEffect(() => { if (folderId !== "all" && folderId !== "none" && !folders.some((f) => f.id === folderId)) setFolderId("all"); }, [folders, folderId]);

  const orphan = (a: Author) => !a.categoryId || !folders.some((f) => f.id === a.categoryId);
  const search = useDeferredValue(query); // digitar não trava enquanto a lista refaz
  const inFolder = authors.filter((a) => folderId === "all" || (folderId === "none" ? orphan(a) : a.categoryId === folderId));
  const visible = inFolder.filter((a) => matchesText([a.name, a.alias, a.motherName, a.document, a.address, a.neighborhood, a.city, a.crimes, a.notes], search));
  // Capa de cada alvo, montada uma vez (antes procurava em todas as fotos, para cada card).
  const covers = useMemo(() => {
    const map = new Map<string, (typeof photos)[number]>();
    for (const p of photos) if ((p.category || "perfil") === "perfil" && !map.has(p.authorId)) map.set(p.authorId, p);
    return map;
  }, [photos]);
  // Desenha de 48 em 48 conforme a pessoa rola; busca, seleção e contagem continuam sobre a lista inteira.
  const [shown, setShown] = useState(STEP);
  useEffect(() => setShown(STEP), [folderId, search]);
  const more = visible.length > shown;
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more || !endRef.current) return undefined;
    const seen = new IntersectionObserver((e) => { if (e[0].isIntersecting) setShown((n) => n + STEP); }, { rootMargin: "1200px" });
    seen.observe(endRef.current);
    return () => seen.disconnect();
  }, [more, shown]);
  const folderName = (id: string) => folders.find((f) => f.id === id)?.name || "Sem pasta";

  const openCreate = () => { setEditing(null); setForm({ ...EMPTY_AUTHOR, categoryId: folderId !== "all" && folderId !== "none" ? folderId : folders[0]?.id || "" }); setPhoto(null); setFormOpen(true); };
  const openEdit = (a: Author) => { setEditing(a); setForm({ ...EMPTY_AUTHOR, ...a }); setPhoto(null); setFormOpen(true); };
  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const setExtra = (key: string, value: string) => setForm((f) => ({ ...f, extra: { ...(f.extra || {}), [key]: value } }));

  const submit = async () => {
    if (editing) {
      if (!(await data.updateAuthor(editing.id, form))) return;
      if (photo) await data.uploadAuthorFile(editing, photo, "photo", { cover: true });
    } else {
      const created = await data.addAuthor(form);
      if (!created) return;
      if (photo) await data.uploadAuthorFile(created, photo, "photo");
      setFicha(created);
    }
    setFormOpen(false);
  };

  const saveFolder = async (v: { name: string; description: string }) => {
    if (folderModal.folder) return data.updateAuthorCategory(folderModal.folder.id, v);
    const created = await data.addAuthorCategory(v);
    if (created) setFolderId(created.id);
    return Boolean(created);
  };

  const importTrello = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    try {
      const id = await data.importTrelloBoard(JSON.parse(await file.text()));
      if (id) setFolderId(id);
    } catch { window.alert("Não foi possível ler o JSON do Trello. Confira se é a exportação do quadro."); }
    finally { setImporting(false); }
  };

  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const openCardMenu = (e: React.MouseEvent, a: Author) => { e.preventDefault(); setMenu({ kind: "card", author: a, at: { x: e.clientX, y: e.clientY } }); };
  // Clique simples abre o menu (com um instante de espera para o clique duplo abrir a ficha direto).
  const clickTimer = useRef<number>();
  const cardClick = (e: React.MouseEvent, a: Author) => {
    const at = { x: e.clientX, y: e.clientY };
    window.clearTimeout(clickTimer.current);
    if (e.detail > 1) return;
    clickTimer.current = window.setTimeout(() => setMenu({ kind: "card", author: a, at }), 230);
  };
  const openFolderMenu = (e: React.MouseEvent, f: AuthorCategory) => { e.preventDefault(); e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ kind: "folder", folder: f, at: e.type === "contextmenu" ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 4 } }); };
  const dropOn = async (e: React.DragEvent, folder: string | null) => {
    e.preventDefault(); setDragOver("");
    const ids = (e.dataTransfer.getData("text/x-alvos") || "").split(",").filter(Boolean);
    if (ids.length && await data.moveAuthors(ids, folder)) setSel(new Set());
  };
  const moveTargets = moving.length ? authors.filter((a) => moving.includes(a.id)) : [];
  const allVisibleSelected = visible.length > 0 && visible.every((a) => sel.has(a.id));

  const menuItems: MenuItem[] = menu?.kind === "card" ? [
    { label: "Ver detalhes (ficha)", icon: Eye, onClick: () => abreFicha(menu.author) },
    { label: "Editar", icon: Edit3, onClick: () => openEdit(menu.author) },
    { label: "Mover para outra pasta", icon: FolderInput, onClick: () => setMoving([menu.author.id]) },
    { label: "Compartilhar no WhatsApp", icon: MessageCircle, onClick: () => setSharing(menu.author) },
    { label: "Unir com outro cadastro…", icon: Combine, onClick: () => setMergeWith(menu.author) },
    { label: sel.has(menu.author.id) ? "Desmarcar" : "Selecionar (vários)", icon: CheckSquare, onClick: () => toggleSel(menu.author.id) },
    "sep",
    { label: "Apagar", icon: Trash2, danger: true, onClick: () => data.deleteAuthor(menu.author) },
  ] : menu?.kind === "folder" ? [
    { label: "Abrir", icon: FolderOpen, onClick: () => { setFolderId(menu.folder.id); setSel(new Set()); } },
    { label: "Renomear", icon: Edit3, onClick: () => setFolderModal({ open: true, folder: menu.folder }) },
    "sep",
    { label: "Excluir pasta", icon: Trash2, danger: true, disabled: authors.some((a) => a.categoryId === menu.folder.id), hint: authors.some((a) => a.categoryId === menu.folder.id) ? "só vazia" : "", onClick: () => data.deleteAuthorCategory(menu.folder.id) },
  ] : [];

  const moreCount = intake.pending.length + dupCount;
  const moreItems: MenuItem[] = [
    { label: "Cadastrar pelo BO", icon: ScanText, onClick: () => setBoOpen(true) },
    { label: "Importar fotos", icon: Images, onClick: () => setPhotosOpen(true) },
    { label: "Link externo", icon: Link2, onClick: () => setLinksOpen(true) },
    { label: intake.pending.length ? `Recebidos (${intake.pending.length})` : "Recebidos", icon: Inbox, onClick: () => setInboxOpen(true) },
    { label: dupCount ? `Repetidos (${dupCount})` : "Repetidos", icon: Combine, onClick: () => setDupOpen(true) },
  ];

  const currentFolderLabel = folderId === "all" ? "Todas" : folderId === "none" ? "Sem pasta" : folderName(folderId);
  const currentFolderCount = folderId === "all" ? authors.length : folderId === "none" ? authors.filter(orphan).length : authors.filter((a) => a.categoryId === folderId).length;

  const folderRow = (id: string, label: string, total: number, folder?: AuthorCategory) => {
    const active = folderId === id;
    return (
      <div key={id}
        onDragOver={(e) => { if (id !== "all") { e.preventDefault(); setDragOver(id); } }} onDragLeave={() => setDragOver("")}
        onDrop={(e) => { if (id !== "all") { dropOn(e, id === "none" ? null : id); setFolderOpen(false); } }}
        className={`group flex items-center ${dragOver === id ? "bg-pm-gold/20" : ""}`}>
        <button type="button" onClick={() => { setFolderId(id); setSel(new Set()); setQuery(""); setFolderOpen(false); setFolderFilter(""); }}
          className={`flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-pm-cream ${active ? "font-bold text-pm-black" : "text-pm-ink"}`} title={folder?.description || label}>
          <FolderOpen className={`h-4 w-4 shrink-0 ${active ? "text-pm-gold-dark" : "text-pm-muted"}`} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className={`shrink-0 rounded-sm px-1.5 text-[11px] font-bold ${active ? "bg-pm-gold-light text-pm-gold-dark" : "bg-pm-sand text-pm-muted"}`}>{total}</span>
        </button>
        {folder && <button type="button" aria-label={`Opções da pasta ${label}`} onClick={(e) => openFolderMenu(e, folder)} className="mr-1 grid h-7 w-6 shrink-0 place-items-center rounded-sm pm-touch-show text-pm-muted opacity-0 hover:bg-pm-sand group-hover:opacity-100 focus:opacity-100"><MoreVertical className="h-4 w-4" /></button>}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Seletor de pasta */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <button type="button" onClick={() => setFolderOpen((v) => !v)} aria-expanded={folderOpen}
            className="flex items-center gap-2 rounded-sm border border-pm-line bg-white px-3 py-2 text-sm font-bold shadow-panel transition hover:border-pm-gold">
            <FolderOpen className="h-4 w-4 text-pm-gold-dark" />
            <span className="text-pm-muted">Pasta:</span>
            <span className="max-w-[46vw] truncate text-pm-black sm:max-w-[240px]">{currentFolderLabel}</span>
            <span className="shrink-0 rounded-sm bg-pm-sand px-1.5 text-[11px] font-bold text-pm-muted">{currentFolderCount}</span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-pm-gold-dark transition ${folderOpen ? "rotate-180" : ""}`} />
          </button>
          {folderOpen && (<>
            <div className="fixed inset-0 z-30" onClick={() => { setFolderOpen(false); setFolderFilter(""); }} />
            <div className="anim-pop absolute left-0 top-full z-40 mt-1 w-[300px] max-w-[88vw] overflow-hidden rounded-sm border border-pm-line bg-white shadow-xl">
              <div className="border-b border-pm-line p-2">
                <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-pm-muted" /><Input autoFocus className="h-9 pl-8" placeholder="Filtrar pasta…" value={folderFilter} onChange={(e) => setFolderFilter(e.target.value)} /></div>
              </div>
              <div className="max-h-[320px] overflow-y-auto py-1">
                {matchesText(["Todas"], folderFilter) && folderRow("all", "Todas", authors.length)}
                {folders.filter((f) => matchesText([f.name], folderFilter)).map((f) => folderRow(f.id, f.name, authors.filter((a) => a.categoryId === f.id).length, f))}
                {authors.some(orphan) && matchesText(["Sem pasta"], folderFilter) && folderRow("none", "Sem pasta", authors.filter(orphan).length)}
                {folders.length === 0 && <p className="px-3 py-3 text-center text-xs text-pm-muted">Nenhuma pasta ainda.</p>}
              </div>
              <button type="button" onClick={() => { setFolderOpen(false); setFolderFilter(""); setFolderModal({ open: true, folder: null }); }} className="flex w-full items-center gap-2 border-t border-pm-line px-3 py-2.5 text-xs font-bold uppercase text-pm-gold-dark hover:bg-pm-cream"><Plus className="h-4 w-4" />Nova pasta</button>
            </div>
          </>)}
        </div>
        <label className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border border-pm-line bg-white px-3 py-2 text-xs font-bold uppercase text-pm-muted hover:border-pm-gold ${importing ? "pointer-events-none opacity-60" : ""}`} title="Importar JSON do Trello">
          <Upload className="h-4 w-4" />{importing ? "Importando…" : "Trello"}
          <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => { importTrello(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <p className="w-full text-[11px] text-pm-muted">Em “Pasta” você filtra por modalidade (com busca). No ⋮ de cada pasta dá pra renomear ou excluir. Clique num card para ver ficha, editar, mover ou apagar.</p>
      </div>

      <Card>
        <CardContent>
          <SectionHeader title={folderId === "all" ? "Todos os alvos" : folderId === "none" ? "Sem pasta" : folderName(folderId)} subtitle={`${visible.length} card(s)`}
            actions={<>
              <div className="relative w-full sm:w-64 md:w-72"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-pm-muted" /><Input className="pl-9" placeholder="Nome, vulgo, documento, bairro…" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
              <Button variant={moreCount ? "gold" : "outline"} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMoreAt({ x: Math.max(8, r.right - 232), y: r.bottom + 4 }); }}><MoreVertical />Mais ações{moreCount ? ` (${moreCount})` : ""}</Button>
              <Button variant="primary" onClick={openCreate}><UserPlus />Novo alvo</Button>
            </>} />

          {sel.size > 0 && (
            <div className="sticky top-16 z-20 lg:top-2 mb-3 flex flex-wrap items-center gap-2 rounded-sm bg-pm-black px-3 py-2 text-sm text-white shadow-lg">
              <CheckSquare className="h-4 w-4 text-pm-gold-light" /><b>{sel.size} selecionado(s)</b>
              <Button size="sm" variant="gold" onClick={() => setMoving([...sel])}><FolderInput />Mover para…</Button>
              {sel.size >= 2 && <Button size="sm" variant="light" onClick={() => setMerging(authors.filter((a) => sel.has(a.id)))}><Combine />Unir selecionados</Button>}
              <button type="button" className="text-xs font-bold uppercase text-white/70 hover:text-white" onClick={() => setSel(allVisibleSelected ? new Set() : new Set(visible.map((a) => a.id)))}>{allVisibleSelected ? "Desmarcar todos" : `Marcar os ${visible.length} desta lista`}</button>
              <button type="button" className="ml-auto text-white/70 hover:text-white" onClick={() => setSel(new Set())} aria-label="Limpar seleção"><X className="h-4 w-4" /></button>
            </div>
          )}

          {!folders.length && <EmptyState icon={FolderOpen} title="Crie a primeira pasta">As pastas organizam os alvos por modalidade criminal.</EmptyState>}
          {folders.length > 0 && visible.length === 0 && <EmptyState icon={UserRound} title="Nenhum card nesta pasta" />}
          <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 ${firstLoad ? "anim-stagger" : ""}`}>
            {visible.slice(0, shown).map((author) => {
              const cover = covers.get(author.id);
              const needsThumb = Boolean(cover && wantsThumb(cover) && !data.hasThumb(cover.filePath));
              const checked = sel.has(author.id);
              const menuOpen = menu?.kind === "card" && menu.author.id === author.id;
              const bos = bosByAuthor.get(author.id)?.bos || 0;
              const partners = bosByAuthor.get(author.id)?.partners.size || 0;
              return (
                <div key={author.id} data-alvo={author.id} role="button" tabIndex={0} draggable
                  onDragStart={(e) => { const ids = checked ? [...sel] : [author.id]; e.dataTransfer.setData("text/x-alvos", ids.join(",")); e.dataTransfer.effectAllowed = "move"; }}
                  onClick={(e) => (sel.size ? toggleSel(author.id) : cardClick(e, author))}
                  onContextMenu={(e) => openCardMenu(e, author)}
                  onDoubleClick={() => { window.clearTimeout(clickTimer.current); setMenu(null); if (!sel.size) abreFicha(author); }}
                  onKeyDown={(e) => { if (e.key === "Enter") abreFicha(author); }}
                  className={`group relative flex cursor-pointer select-none flex-col overflow-hidden rounded-sm border bg-white text-left transition hover:border-pm-gold hover:shadow-panel ${checked ? "border-pm-gold ring-2 ring-pm-gold" : menuOpen ? "border-pm-black" : "border-pm-line"}`}>
                  <div className="relative aspect-[4/5] overflow-hidden bg-pm-sand">
                    {cover ? <img key={needsThumb ? "original" : "leve"} src={data.getThumbUrl(cover.filePath) || undefined} alt="" loading="lazy" decoding="async" draggable={false}
                      {...(needsThumb ? { crossOrigin: "anonymous" as const, onLoad: (e: React.SyntheticEvent<HTMLImageElement>) => makeThumb(cover.filePath, e.currentTarget) } : {})} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" /> : <div className="grid h-full w-full place-items-center"><UserRound className="h-10 w-10 text-pm-muted" /></div>}
                    <button type="button" aria-label={checked ? "Desmarcar" : "Selecionar"} onClick={(e) => { e.stopPropagation(); toggleSel(author.id); }}
                      className={`${sel.size ? "" : "pm-mouse-only"} absolute left-1.5 top-1.5 z-10 grid h-6 w-6 place-items-center rounded-sm border-2 transition ${checked ? "border-pm-gold bg-pm-gold text-pm-black" : "border-white/80 bg-pm-black/40 text-transparent opacity-0 group-hover:opacity-100"} ${sel.size ? "opacity-100" : ""}`}>
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    {bos > 0 && <span className="absolute right-1.5 top-1.5 rounded-sm bg-pm-black/85 px-1.5 py-0.5 text-[10px] font-bold text-pm-gold-light">{bos} BO{bos > 1 ? "s" : ""}</span>}
                    <span className={`absolute bottom-0 left-0 rounded-tr-sm px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${riskTab(author.riskLevel)}`}>{author.riskLevel}</span>
                  </div>
                  <div className="min-w-0 flex-1 border-t border-pm-line p-2.5">
                    <p className="truncate font-bold leading-tight text-pm-black">{author.name}</p>
                    <p className="mt-0.5 truncate text-xs text-pm-muted">Vulgo: {author.alias || "—"}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <Badge>{author.status}</Badge>
                      {partners > 0 && <Badge tone="dark">{partners} parc.</Badge>}
                    </div>
                    <p className="mt-1.5 truncate text-[11px] text-pm-muted">{folderId === "all" ? folderName(author.categoryId) : author.crimes || folderName(author.categoryId)}</p>
                  </div>
                </div>
              );
            })}
          </div>
          {more && <div ref={endRef} className="py-4 text-center text-xs text-pm-muted">Carregando mais alvos…</div>}
        </CardContent>
      </Card>

      <TargetFichaModal author={ficha} data={data} api={api} onClose={() => setFicha(null)} onEdit={openEdit} onMove={(a) => setMoving([a.id])} onShareMessage={(a) => setSharing(a)} onOpenInvestigation={onOpenInvestigation} onOpenAuthor={(o) => setFicha(o)} />
      <DuplicatesModal open={dupOpen} data={data} onClose={() => setDupOpen(false)} onMerge={(list) => setMerging(list)} />
      <MergePicker author={mergeWith} data={data} onClose={() => setMergeWith(null)} onPick={(other) => { const a = mergeWith!; setMergeWith(null); setMerging([a, other]); }} />
      <MergeModal open={merging.length > 1} authors={merging} data={data} onClose={() => setMerging([])} onDone={() => setSel(new Set())} />
      <ContextMenu at={menu?.at || null} title={menu?.kind === "card" ? menu.author.name : menu?.kind === "folder" ? `Pasta ${menu.folder.name}` : ""} items={menuItems} onClose={closeMenu} />
      <ContextMenu at={moreAt} title="Mais ações" items={moreItems} onClose={() => setMoreAt(null)} />
      <FolderModal open={folderModal.open} folder={folderModal.folder} onClose={() => setFolderModal({ open: false, folder: null })} onSave={saveFolder} />
      <MoveModal open={moving.length > 0} count={moving.length} names={moveTargets.map((a) => a.name)} folders={folders}
        currentId={moveTargets.length === 1 ? moveTargets[0].categoryId : undefined}
        onClose={() => setMoving([])} onMove={async (id) => { const ok = await data.moveAuthors(moving, id); if (ok) setSel(new Set()); return ok; }} />
      <IntakeLinksModal open={linksOpen} onClose={() => setLinksOpen(false)} data={data} intake={intake} />
      <IntakeInboxModal open={inboxOpen} onClose={() => setInboxOpen(false)} data={data} intake={intake} onApproved={(id) => { setFolderId("all"); const a = data.authors.find((x) => x.id === id); if (a) setFicha(a); }} />
      <ShareTargetModal author={sharing} data={data} onClose={() => setSharing(null)} />
      <PhotoBatchModal open={photosOpen} data={data} onClose={() => setPhotosOpen(false)} onDone={() => setFolderId("all")} />
      <BoAuthorModal open={boOpen} data={data} api={api} onClose={() => setBoOpen(false)} onDone={() => setFolderId("all")} />
      <Modal open={formOpen} onClose={() => setFormOpen(false)} eyebrow="Banco de alvos" title={editing ? `Editar ${editing.name}` : "Novo card de alvo"}
        footer={<><Button onClick={() => setFormOpen(false)}>Cancelar</Button><Button variant="primary" onClick={submit}><Plus />{editing ? "Salvar" : "Criar card"}</Button></>}>
        <form className="grid gap-3 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="Pasta" className="md:col-span-3"><Select value={form.categoryId} onChange={(e) => set("categoryId", e.target.value)}><option value="">Sem pasta</option>{folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
          <Field label="Nome completo" className="md:col-span-2"><Input value={form.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
          <Field label="Vulgo"><Input value={form.alias} onChange={(e) => set("alias", e.target.value)} /></Field>
          <Field label="Nome da mãe"><Input value={form.motherName} onChange={(e) => set("motherName", e.target.value)} /></Field>
          <Field label="Nome do pai"><Input value={form.fatherName} onChange={(e) => set("fatherName", e.target.value)} /></Field>
          <Field label="Nascimento"><Input type="date" value={form.birthDate} onChange={(e) => set("birthDate", e.target.value)} /></Field>
          <Field label="RG / CPF"><Input value={form.document} onChange={(e) => set("document", e.target.value)} /></Field>
          <Field label="Endereço" className="md:col-span-3"><Input value={form.address} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field label="Bairro"><Input value={form.neighborhood} onChange={(e) => set("neighborhood", e.target.value)} /></Field>
          <Field label="Cidade"><Input value={form.city} onChange={(e) => set("city", e.target.value)} /></Field>
          <Field label="Situação"><Select value={form.status} onChange={(e) => set("status", e.target.value)}>{["Suspeito", "Autor", "Monitorado", "Foragido", "Preso"].map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Crimes / modus operandi" className="md:col-span-2"><Input value={form.crimes} onChange={(e) => set("crimes", e.target.value)} /></Field>
          <Field label="Risco"><Select value={form.riskLevel} onChange={(e) => set("riskLevel", e.target.value)}>{["Baixo", "Médio", "Alto"].map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Observações / vínculos" className="md:col-span-2"><Textarea rows={4} value={form.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
          <Field label={editing ? "Nova foto de capa" : "Foto"}>
            <label className="flex h-[118px] cursor-pointer flex-col items-center justify-center gap-1 rounded-sm border border-dashed border-pm-line bg-white text-center text-xs text-pm-muted hover:border-pm-gold">
              <Camera className="h-5 w-5 text-pm-gold-dark" /><span className="px-2 font-semibold text-pm-ink">{photo ? photo.name : "Escolher foto"}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] || null)} />
            </label>
          </Field>
          <details className="rounded-sm border border-pm-line bg-white px-3 py-2 md:col-span-3" open={EXTRA_FIELDS.some(([k]) => String(form.extra?.[k] || "").trim())}>
            <summary className="cursor-pointer text-xs font-black uppercase tracking-wider text-pm-gold-dark">Dados adicionais do autor</summary>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {EXTRA_FIELDS.map(([k, label, hint]) => (
                <Field key={k} label={label} className={k === "outros" || k === "frequenta" ? "md:col-span-2" : ""}>
                  <Textarea rows={k === "outros" || k === "frequenta" ? 3 : 2} value={form.extra?.[k] || ""} placeholder={hint} onChange={(e) => setExtra(k, e.target.value)} />
                </Field>
              ))}
            </div>
          </details>
          <button type="submit" className="hidden" />
        </form>
      </Modal>
    </div>
  );
}
