import { pageRaster } from './ocr.mjs';
import { toKikuBlocks } from './reading.mjs';
import { createReadingPdf } from './reading-pdf.mjs';

export function readingFilename(value) {
  return (value || '').trim().replace(/\.(pdf|txt|jpe?g|png)$/i,'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim();
}

export async function exportReading({source,number,readPage,format,title,signal,onProgress}) {
  const first=number ?? 1, last=number ?? source.count;
  if (format==='txt') {
    const sections=[];
    for (let page=first;page<=last;page++) {
      signal.throwIfAborted();
      onProgress(page-first+1,last-first+1);
      const {lines}=await readPage(page);
      sections.push(lines.map(line=>line.text).join('\r\n'));
    }
    signal.throwIfAborted();
    return new Blob(['\uFEFF',sections.join('\r\n\r\n')],{type:'text/plain;charset=utf-8'});
  }
  signal.throwIfAborted();
  const writer=await createReadingPdf(title);
  const pages=[];
  for (let page=first;page<=last;page++) {
    signal.throwIfAborted();
    onProgress(page-first+1,last-first+1);
    const content=await readPage(page);
    signal.throwIfAborted();
    const {canvas}=await pageRaster(source,page,signal);
    const {width,height}=canvas;
    let blob;
    try { blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png')); }
    finally { canvas.width=canvas.height=1; }
    signal.throwIfAborted();
    if (!blob) throw new Error('PDFに入れる紙面を作成できませんでした。');
    const lines=toKikuBlocks(content.lines,width,height);
    const ignoredLines=toKikuBlocks(content.ignoredLines || [],width,height);
    pages.push({width,height,lines,ignoredLines,status:'ready'});
    await writer.addPage({image:await blob.arrayBuffer(),width,height,lines});
  }
  signal.throwIfAborted();
  const metadata=new TextEncoder().encode(JSON.stringify({format:'pitatto-reader',version:1,pages}));
  const bytes=await writer.save(metadata);
  signal.throwIfAborted();
  return new Blob([bytes],{type:'application/pdf'});
}

