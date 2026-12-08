import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Download, FileText, Terminal, UserSearch } from "lucide-react";
import { Card, CardContent } from "./ui/card";
import { Input } from "./ui/input";

/** Passo a passo do Maigret (github.com/soxoj/maigret): instalar no Windows e gerar o relatório em PDF de um nome de usuário. */
type Modo = "exe" | "python";
const limpa = (s: string) => s.split(/[\s,;]+/).map((u) => u.replace(/^@/, "").replace(/[^\w.\-]/g, "")).filter(Boolean).slice(0, 5);

export function MaigretGuide() {
  const [aberto, setAberto] = useState(false);
  const [modo, setModo] = useState<Modo>("exe");
  const [usuarios, setUsuarios] = useState("");
  const [todos, setTodos] = useState(false);
  const [br, setBr] = useState(false);
  const [html, setHtml] = useState(true);
  const [lento, setLento] = useState(false);
  const [dicas, setDicas] = useState(false);
  const [copiado, setCopiado] = useState("");

  const nomes = limpa(usuarios);
  const comando = useMemo(() => {
    const base = modo === "exe" ? "maigret_standalone.exe" : "maigret";
    const alvo = nomes.length ? nomes.join(" ") : "USUARIO";
    return [base, alvo, "--pdf", html && "--html", todos && "-a", br && "--tags br", lento && "--timeout 60 --retries 2 -n 20", "-fo relatorios"].filter(Boolean).join(" ");
  }, [modo, nomes, todos, br, html, lento]);

  const copiar = async (txt: string) => {
    try { await navigator.clipboard.writeText(txt); setCopiado(txt); setTimeout(() => setCopiado(""), 1800); } catch { /* sem área de transferência */ }
  };
  const Cmd = ({ c }: { c: string }) => (
    <div className="flex items-center gap-2 rounded-sm bg-pm-black px-3 py-2 font-mono text-[12px] text-white">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c}</span>
      <button type="button" title="Copiar" onClick={() => copiar(c)} className="shrink-0 rounded-sm p-1 hover:bg-white/15">
        {copiado === c ? <Check className="h-4 w-4 text-green-400" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
  const Passo = ({ n, t, children }: { n: number; t: string; children?: ReactNode }) => (
    <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-pm-gold-dark text-xs font-bold text-white">{n}</span>
      <div className="min-w-0 flex-1 space-y-1.5 text-sm"><p className="font-semibold">{t}</p>{children}</div></li>
  );

  return (
    <Card><CardContent className="p-0">
      <button type="button" onClick={() => setAberto((v) => !v)} className="flex w-full items-center gap-3 p-3 text-left">
        <UserSearch className="h-5 w-5 shrink-0 text-pm-gold-dark" />
        <div className="min-w-0 flex-1"><p className="font-bold">Maigret · relatório em PDF de um nome de usuário</p>
          <p className="text-xs text-pm-muted">Procura o apelido em milhares de sites e redes e monta um dossiê com os perfis achados.</p></div>
        <ChevronDown className={`h-5 w-5 shrink-0 transition ${aberto ? "rotate-180" : ""}`} />
      </button>
      {aberto && (
        <div className="space-y-4 border-t border-pm-line p-3">
          <div className="flex gap-1.5">
            {([["exe", "Windows · sem instalar nada"], ["python", "Com Python (Windows, Mac, Linux)"]] as [Modo, string][]).map(([m, l]) => (
              <button key={m} type="button" onClick={() => setModo(m)} className={`flex-1 rounded-sm border px-2 py-2 text-xs font-bold ${modo === m ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white"}`}>{l}</button>
            ))}
          </div>

          <ol className="space-y-4">
            {modo === "exe" ? (<>
              <Passo n={1} t="Baixe o programa">
                <p className="text-xs text-pm-muted">Na página de versões do Maigret, baixe o arquivo <b>maigret_standalone.exe</b> e salve numa pasta própria (ex.: <code>C:\osint</code>). O Windows pode avisar que o programa não é assinado: é esperado, o projeto ainda não tem certificado.</p>
                <a href="https://github.com/soxoj/maigret/releases" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-sm border border-pm-line bg-white px-2 py-1 text-xs font-bold hover:border-pm-gold-dark"><Download className="h-3.5 w-3.5" />Versões do Maigret no GitHub</a>
              </Passo>
              <Passo n={2} t="Abra o terminal nessa pasta">
                <p className="text-xs text-pm-muted">No Explorador, entre na pasta, clique na barra de endereço, digite <b>cmd</b> e Enter.</p>
              </Passo>
            </>) : (<>
              <Passo n={1} t="Instale o Python 3.10 ou mais novo">
                <p className="text-xs text-pm-muted">Em python.org/downloads. Na instalação, marque <b>“Add python.exe to PATH”</b>.</p>
              </Passo>
              <Passo n={2} t="Instale o Maigret com suporte a PDF">
                <p className="text-xs text-pm-muted">No terminal (cmd ou PowerShell). No Windows não precisa de mais nada; no Linux/Mac o PDF pede a biblioteca <i>cairo</i> do sistema.</p>
                <Cmd c={'pip install "maigret[pdf]"'} />
                <p className="text-xs text-pm-muted">Para atualizar depois:</p>
                <Cmd c={'pip install -U "maigret[pdf]"'} />
              </Passo>
            </>)}
            <Passo n={3} t="Monte o comando">
              <Input placeholder="Apelido(s) do alvo, ex.: biju_oficial (até 5, separados por espaço)" value={usuarios} onChange={(e) => setUsuarios(e.target.value)} />
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked readOnly />PDF</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={html} onChange={(e) => setHtml(e.target.checked)} />HTML (com links clicáveis)</label>
                <label className="flex items-center gap-1.5" title="Por padrão verifica os 500 sites mais acessados; com esta opção, todos (bem mais demorado)"><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} />Todos os sites (lento)</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={br} onChange={(e) => setBr(e.target.checked)} />Só sites brasileiros</label>
                <label className="flex items-center gap-1.5" title="Para redes que bloqueiam: dá mais tempo, tenta de novo e reduz o ritmo (menos 403, mais lento)"><input type="checkbox" checked={lento} onChange={(e) => setLento(e.target.checked)} />Rede bloqueando (403)</label>
              </div>
              <Cmd c={comando} />
            </Passo>
            <Passo n={4} t="Rode e pegue o PDF">
              <p className="text-xs text-pm-muted">Cole o comando no terminal e Enter. Leva de 1 a 5 minutos (mais com “todos os sites”). O relatório sai em <b>relatorios\report_USUARIO.pdf</b>, dentro da pasta onde você rodou.</p>
            </Passo>
            <Passo n={5} t="Confira e anexe">
              <p className="text-xs text-pm-muted">Abra cada perfil achado antes de usar: apelido igual não quer dizer mesma pessoa. Confirmado, guarde o PDF junto da investigação e registre data e hora da busca.</p>
            </Passo>
          </ol>

          <div className="rounded-sm border border-pm-line">
            <button type="button" onClick={() => setDicas((v) => !v)} className="flex w-full items-center gap-2 p-2 text-left text-sm font-semibold">
              <ChevronDown className={`h-4 w-4 shrink-0 transition ${dicas ? "rotate-180" : ""}`} />Problemas comuns
            </button>
            {dicas && (
              <div className="space-y-2 border-t border-pm-line p-2 text-xs text-pm-muted">
                <p><b className="text-pm-ink">Muitos sites falham ou dão 403.</b> É bloqueio dos sites, não erro do Maigret. O resultado muda conforme a conexão: <b>internet do celular (4G/5G) costuma render mais</b> que Wi-Fi, e rede de empresa/servidor é a pior. Marque “Rede bloqueando (403)” acima e, se vier vazio, teste de outra rede antes de concluir que a conta não existe.</p>
                <p><b className="text-pm-ink">“command not found” / “não é reconhecido”.</b> Só no modo Python. Rode <code>python -m maigret USUARIO --pdf</code> no lugar de <code>maigret</code>, ou reabra o terminal depois de instalar.</p>
                <p><b className="text-pm-ink">PDF dá erro no Linux/Mac.</b> Falta a biblioteca de gráficos. Debian/Ubuntu: <code>apt install libpango-1.0-0 libpangoft2-1.0-0</code>. Mac: <code>brew install pango</code>. No Windows não precisa.</p>
                <p><b className="text-pm-ink">HTML sem formatação.</b> Abra o arquivo pelo caminho do próprio arquivo (clicando nele), não por uma pré-visualização.</p>
                <p><b className="text-pm-ink">Base de sites.</b> O Maigret atualiza a lista sozinho uma vez por dia; para forçar agora, acrescente <code>--force-update</code>.</p>
              </div>
            )}
          </div>

          <div className="flex gap-2 rounded-sm border border-pm-line bg-white p-2 text-[11px] text-pm-muted">
            <Terminal className="mt-0.5 h-4 w-4 shrink-0" />
            <p>O Maigret acessa os sites a partir do seu computador e da sua internet. Rode numa máquina própria ou virtual — <b>não</b> na rede da PM — e, para alvo sensível, por uma conexão não atribuível. Ele só busca o <b>apelido</b> (nome de usuário); não aceita CPF nem telefone. <FileText className="inline h-3 w-3" /> Projeto: github.com/soxoj/maigret.</p>
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}
