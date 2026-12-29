// Abre PDF, foto e outros arquivos por cima do site, com botão de voltar.
// No aplicativo instalado, abrir em outra janela deixava a pessoa presa: lá não existe o voltar do navegador.
export type Pedido = { nome: string; fonte: string | Blob | Promise<Blob | string> };
let ouvinte: ((p: Pedido) => void) | null = null;
export const ouvirVisor = (f: (p: Pedido) => void) => { ouvinte = f; return () => { if (ouvinte === f) ouvinte = null; }; };
export const abrirNoVisor = (nome: string, fonte: Pedido["fonte"]) => ouvinte?.({ nome, fonte });
