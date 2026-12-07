// Browser-only: draws the original SVG pages into a vector PDF.
import { jsPDF } from 'jspdf';
import { svg2pdf } from 'svg2pdf.js';

const A4_WIDTH_PT = 595.28;

export async function svgPagesToPdf(svgs: string[], title: string, author?: string): Promise<Blob> {
  let doc: jsPDF | null = null;
  for (const text of svgs) {
    const el = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
    const w = parseFloat(el.getAttribute('width') ?? '595.28');
    const h = parseFloat(el.getAttribute('height') ?? '841.89');
    // MuseScore pages are A4 in points, sometimes at 5x: scale to A4 width
    const s = A4_WIDTH_PT / w;
    const size: [number, number] = [w * s, h * s];
    // without a viewBox svg2pdf draws at the SVG's own size instead of scaling
    if (!el.getAttribute('viewBox')) el.setAttribute('viewBox', `0 0 ${w} ${h}`);
    el.setAttribute('width', String(size[0]));
    el.setAttribute('height', String(size[1]));
    if (!doc) doc = new jsPDF({ unit: 'pt', compress: true, format: size, orientation: size[0] > size[1] ? 'landscape' : 'portrait' });
    else doc.addPage(size, size[0] > size[1] ? 'landscape' : 'portrait');
    // svg2pdf measures the element, so it has to be in the document
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;';
    host.appendChild(el);
    document.body.appendChild(host);
    try {
      await svg2pdf(el, doc, { x: 0, y: 0, width: size[0], height: size[1] });
    } finally {
      host.remove();
    }
  }
  if (!doc) throw new Error('No hay páginas');
  doc.setProperties({ title, author: author ?? '', creator: 'PianoTabs' });
  return doc.output('blob');
}
