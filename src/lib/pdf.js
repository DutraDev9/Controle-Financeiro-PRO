// Extrai o texto de um PDF preservando as LINHAS (agrupa pelo eixo Y).
// Carrega o pdf.js do cdnjs apenas quando o usuário envia uma fatura.
const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const loadPdfJs = () =>
  new Promise((resolve, reject) => {
    if (window.pdfjsLib) return resolve(window.pdfjsLib);
    const script = document.createElement('script');
    script.src = PDFJS_URL;
    script.onload = () => {
      if (!window.pdfjsLib) return reject(new Error('pdfjs-unavailable'));
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_URL;
      resolve(window.pdfjsLib);
    };
    script.onerror = () => reject(new Error('pdfjs-unavailable'));
    document.body.appendChild(script);
  });

export async function extractPdfText(file) {
  const pdfjsLib = await loadPdfJs();
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let text = '';

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rows = [];

    content.items.forEach((item) => {
      if (!item.str || !item.str.trim()) return;
      const x = item.transform[4];
      const y = item.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x, str: item.str });
    });

    rows
      .sort((a, b) => b.y - a.y)
      .forEach((row) => {
        row.items.sort((a, b) => a.x - b.x);
        text += row.items.map((i) => i.str).join(' ') + '\n';
      });
  }
  return text;
}
