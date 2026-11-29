import { ocrReadingLines } from './reading.mjs';

const status={
  initializing:'文字認識を起動中',loading_models:'文字認識モデルを取得中',
  initializing_models:'文字認識を準備中',layout_detection:'行の位置を検出中',
  text_recognition:'文字を読み取り中',reading_order:'読み順を整理中',
  generating_output:'読み上げを準備中'
};
const recognizing=new Set(['layout_detection','text_recognition','reading_order','generating_output']);

export function ocrProgressFraction(stage,value) {
  if (!Number.isFinite(value)) return null;
  const fraction=Math.max(0,Math.min(1,value));
  // Reserve the start of a page for setup. Worker progress restarts at layout detection.
  return recognizing.has(stage) ? .2+.8*fraction : .2*fraction;
}

export async function pageRaster(source,number,signal) {
  signal?.throwIfAborted();
  const page=await source.page(number,0);
  signal?.throwIfAborted();
  const scale=source.imagePages
    ? Math.min(1,2200/Math.max(page.width,page.height))
    : Math.min(2,3200/Math.max(page.width,page.height),Math.sqrt(8_000_000/(page.width*page.height)));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.ceil(page.width*scale));
  canvas.height=Math.max(1,Math.ceil(page.height*scale));
  const context=canvas.getContext('2d',{willReadFrequently:true});
  const task=page.start(context,scale,0,0);
  const cancelRender=()=>task.cancel();
  signal?.addEventListener('abort',cancelRender,{once:true});
  try {
    await task.promise;
    signal?.throwIfAborted();
    return {canvas,context};
  } catch (error) {
    canvas.width=canvas.height=1;
    throw error;
  } finally {
    signal?.removeEventListener('abort',cancelRender);
  }
}

export function createOcrWorker() {
  if (!('Worker' in window) || !('OffscreenCanvas' in window)) {
    throw new Error('このブラウザは文字認識に対応していません。');
  }
  return new Worker(new URL('./ocr-worker.js',import.meta.url),{name:'yomimemo-ocr'});
}

export async function recognizePage(worker,source,number,signal,onProgress) {
  const {canvas,context}=await pageRaster(source,number,signal);
  let image;
  try { image=context.getImageData(0,0,canvas.width,canvas.height); }
  finally { canvas.width=canvas.height=1; }
  signal.throwIfAborted();
  const {width,height}=image;
  return new Promise((resolve,reject)=>{
    let timeout;
    const finish=(error,lines)=>{
      clearTimeout(timeout);
      worker.onmessage=worker.onerror=null;
      signal.removeEventListener('abort',abort);
      if (error) reject(error);
      else resolve(lines);
    };
    const abort=()=>finish(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    const refreshTimeout=()=>{
      clearTimeout(timeout);
      timeout=setTimeout(()=>finish(new Error('文字認識の応答がありません。')),180_000);
    };
    refreshTimeout();
    worker.onmessage=({data})=>{
      if (data.type==='OCR_PROGRESS') {
        refreshTimeout();
        onProgress(status[data.stage] || '文字認識中',ocrProgressFraction(data.stage,data.progress));
      }
      if (data.type==='OCR_COMPLETE') {
        try {
          const ordered=[...data.textBlocks].sort((a,b)=>a.readingOrder-b.readingOrder);
          finish(null,{width,height,lines:ocrReadingLines(ordered,width,height),
            ignoredLines:ocrReadingLines(data.ignoredBlocks || [],width,height)});
        }
        catch (error) { finish(error); }
      }
      if (data.type==='OCR_ERROR') finish(new Error(data.error || '文字認識に失敗しました。'));
    };
    worker.onerror=event=>finish(new Error(event.message || '文字認識に失敗しました。'));
    const request={type:'OCR_PROCESS',id:number,imageData:image,startTime:Date.now()};
    try { worker.postMessage(request,[image.data.buffer]); }
    catch (_error) {
      try { worker.postMessage(request); }
      catch (error) { finish(error); }
    }
  });
}
