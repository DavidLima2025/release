(async () => {
  if (!/(^|\.)pje-consulta-publica\.tjmg\.jus\.br$/.test(location.hostname)) { alert("Abra a consulta pública do PJe do TJMG, pesquise pelo CPF e clique de novo neste favorito."); return; }
  if (window.__si) return;
  window.__si = true;
  const caixa = document.createElement("div");
  caixa.id = "si-ajudante";
  caixa.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;width:340px;max-width:calc(100vw - 32px);background:#0b0b0c;color:#fff;border-top:4px solid #9b8a5c;padding:16px;font:14px/1.45 Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.4)";
  document.body.appendChild(caixa);
  const mostra = (t, b) => {
    caixa.textContent = "";
    const p = document.createElement("p"); p.style.cssText = "margin:0;color:#fff"; p.textContent = t; caixa.appendChild(p);
    (b || []).forEach(([l, f]) => { const x = document.createElement("button"); x.type = "button"; x.textContent = l; x.style.cssText = "margin:12px 8px 0 0;padding:10px 14px;border:0;background:#9b8a5c;color:#0b0b0c;font-weight:bold;cursor:pointer"; x.onclick = f; caixa.appendChild(x); });
  };
  const fecha = () => { caixa.remove(); window.__si = false; };
  const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const limpo = (s) => (s || "").replace(/\s+/g, " ").trim();
  let verificou = false;
  const pagina = async (u) => {
    await pausa(700);
    const r = await fetch(u, { credentials: "same-origin" });
    if (!r.ok || r.redirected) { verificou = true; throw new Error("parou"); }
    const cs = (r.headers.get("content-type") || "").match(/charset=([\w-]+)/i);
    return new DOMParser().parseFromString(new TextDecoder(cs ? cs[1] : "utf-8").decode(await r.arrayBuffer()), "text/html");
  };
  const texto = (d) => {
    d.querySelectorAll("script,style,noscript,button,input").forEach((x) => x.remove());
    d.querySelectorAll("br").forEach((x) => x.replaceWith("\n"));
    d.querySelectorAll("p,div,tr,li,h1,h2,h3,h4").forEach((x) => x.append("\n"));
    return d.body.textContent.replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").replace(/^\s*Gerar PDF\s*|\s*Gerar PDF\s*$/gi, "").trim();
  };
  const clique = (a) => a.getAttribute("onclick") || "";
  const CNJ = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/;
  const data = (s) => { const m = (s || "").match(/(\d{2})\/(\d{2})\/(\d{4}) \d{2}:\d{2}/); return m ? m[3] + "-" + m[2] + "-" + m[1] : ""; };
  try {
    const vistos = new Set(); const casos = [];
    for (const a of document.querySelectorAll("table a")) {
      const u = clique(a).match(/'(\/pje\/[^']*DetalheProcessoConsultaPublica\/listView\.seam\?ca=[^']+)'/); const tr = a.closest("tr");
      const t = tr ? tr.innerText : ""; const n = t.match(CNJ);
      if (!u || !n || vistos.has(n[0])) continue;
      vistos.add(n[0]); casos.push({ u: u[1], number: n[0], linha: t.replace(/^\s*VER DETALHES DO PROCESSO\s*/i, "").trim(), movs: [], reus: [], docs: [], mais: 0 });
    }
    if (!casos.length) { mostra("Nenhum processo nesta tela. Pesquise pelo CPF do alvo, espere a lista aparecer e clique de novo no favorito.", [["Fechar", fecha]]); return; }
    const campo = [...document.querySelectorAll("input")].map((x) => x.value || ""); const cpf = campo.find((v) => /^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(v)) || "";
    // Só o que decide algo. Carta precatória é cópia de ato de outro processo.
    const abrir = casos.filter((c) => /\[[^\]]*CRIM/i.test(c.linha) && !/CARTA PRECAT/i.test(c.linha));
    let i = 0;
    for (const c of abrir) {
      i += 1; mostra("Processo " + i + " de " + abrir.length + "… não feche esta aba.");
      const d = await pagina(c.u);
      c.reus = [...d.querySelectorAll("tr,span,td")].map((x) => limpo(x.textContent)).filter((x) => x.length < 160 && !/^\d{2}\//.test(x) && /\((?:R[ÉE]U|INVESTIGAD|INDICIAD|ACUSAD|AUTUAD|FLAGRANTEAD|DENUNCIAD|AUTOR DO FATO)/i.test(x)).map((x) => x.replace(/\s*-?\s*CPF:.*$|\s*\((?:R|INV|IND|ACU|AUT|FLA|DEN).*$/i, "")).filter(Boolean);
      c.reus = [...new Set(c.reus)].slice(0, 20);
      c.movs = [...d.querySelectorAll("tr")].filter((r) => /processoEvento:\d+:/.test(r.innerHTML) && !r.querySelector("tr")).map((r) => { const s = r.cloneNode(true); s.querySelectorAll("script,style,a").forEach((x) => x.remove()); return limpo(s.textContent).slice(0, 200); }).filter((x) => /^\d{2}\//.test(x)).slice(0, 15);
      const docs = new Map();
      for (const a of d.querySelectorAll("a")) {
        const m = clique(a).match(/'(https?:\/\/[^']*documentoSemLoginHTML\.seam\?ca=[^']*?idProcessoDoc=(\d+)[^']*)'/); if (!m) continue;
        const nome = limpo((a.closest("tr") || a).textContent).match(/(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}) - (.{2,120}?)(?: function |$)/) || limpo(a.textContent).match(/(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}) - (.{2,120})/);
        if (nome && !docs.has(m[2])) docs.set(m[2], { u: m[1].replace(/^https?:\/\/[^/]+/, ""), id: m[2], quando: data(nome[1]), tipo: nome[2] });
      }
      const uteis = [...docs.values()].filter((x) => /senten|decis|ac[óo]rd/i.test(x.tipo) && !/sem senten/i.test(x.tipo));
      c.mais = Math.max(0, uteis.length - 12);
      for (const x of uteis.slice(0, 12)) {
        mostra("Processo " + i + " de " + abrir.length + ": lendo " + (c.docs.length + 1) + " de " + Math.min(12, uteis.length) + " decisões…");
        const p = await pagina(x.u); const corpo = texto(p).slice(0, 80000);
        c.docs.push({ id: x.id, tipo: /ac[óo]rd/i.test(x.tipo) ? "Acórdão" : /senten/i.test(x.tipo) ? "Sentença" : "Decisão", quando: x.quando, texto: corpo });
      }
    }
    // A biblioteca antiga do PJe altera listas e textos na hora de converter: tira só durante a conversão.
    const velhos = [Array, String, Number, Object, Date].map((k) => [k.prototype, k.prototype.toJSON]); velhos.forEach(([o, f]) => { if (o !== Date.prototype && f) delete o.toJSON; });
    const pacote = "SI-PJE:" + JSON.stringify({ v: 1, cpf, casos: casos.map((c) => ({ number: c.number, linha: c.linha, movs: c.movs, reus: c.reus, docs: c.docs, mais: c.mais })) });
    velhos.forEach(([o, f]) => { if (o !== Date.prototype && f) o.toJSON = f; });
    window.__siPacote = pacote;
    const n = casos.reduce((s, c) => s + c.docs.length, 0);
    const copia = async () => { try { await navigator.clipboard.writeText(pacote); } catch (e) { const t = document.createElement("textarea"); t.value = pacote; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); } mostra("Copiado. Volte à ficha do alvo, toque em Colar lista do PJe e cole com Ctrl+V.", [["Fechar", fecha]]); };
    mostra(casos.length + " processos e " + n + (n === 1 ? " decisão prontos." : " decisões prontos."), [["Copiar tudo", copia], ["Fechar", fecha]]);
  } catch (e) {
    mostra(verificou ? "O PJe parou de responder ou pediu nova verificação. Pesquise de novo e tente daqui a pouco." : "Não consegui ler esta página do PJe. Mande um print para o suporte.", [["Fechar", fecha]]);
  }
})();
