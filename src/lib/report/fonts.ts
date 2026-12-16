// Carrega e embute a tipografia Raleway (mesma do mockup) nos PDFs gerados no
// navegador. As .ttf são estáticas (geradas a partir da fonte variável oficial).
import fontkit from "@pdf-lib/fontkit";
import type { PDFDocument, PDFFont } from "pdf-lib";
import regularUrl from "../../assets/fonts/Raleway-Regular.ttf?url";
import boldUrl from "../../assets/fonts/Raleway-Bold.ttf?url";
import italicUrl from "../../assets/fonts/Raleway-Italic.ttf?url";
import boldItalicUrl from "../../assets/fonts/Raleway-BoldItalic.ttf?url";

export type ReportFonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };

let bytesCache: { r: ArrayBuffer; b: ArrayBuffer; i: ArrayBuffer; bi: ArrayBuffer } | null = null;

async function loadBytes() {
  if (bytesCache) return bytesCache;
  const [r, b, i, bi] = await Promise.all([
    fetch(regularUrl).then((x) => x.arrayBuffer()),
    fetch(boldUrl).then((x) => x.arrayBuffer()),
    fetch(italicUrl).then((x) => x.arrayBuffer()),
    fetch(boldItalicUrl).then((x) => x.arrayBuffer()),
  ]);
  bytesCache = { r, b, i, bi };
  return bytesCache;
}

/** Registra o fontkit e embute as 4 variantes da Raleway no documento (com subset). */
export async function embedReportFonts(doc: PDFDocument): Promise<ReportFonts> {
  doc.registerFontkit(fontkit);
  const f = await loadBytes();
  return {
    regular: await doc.embedFont(f.r, { subset: true }),
    bold: await doc.embedFont(f.b, { subset: true }),
    italic: await doc.embedFont(f.i, { subset: true }),
    boldItalic: await doc.embedFont(f.bi, { subset: true }),
  };
}
