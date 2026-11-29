import { applyReadingRules, closestReadingLine, ocrReadingLines, ReadAloud, toKikuBlocks } from './reading.mjs';
import { pageRaster, recognizePage } from './ocr.mjs';
import { onScreen } from './geometry.mjs';
import { kikuWorkflow } from './kiku-frame.mjs';

export function wireReading({pickedMode,leaveMode,readSaved,saveLines,redraw,notify}) {
  const $=id=>document.getElementById(id);
  const panel=$('read-panel'), open=$('read-open'), play=$('read-play');
  const speed=$('read-speed'), highlight=$('reading-line');
  let current=null, selected=0, playing=null, editing=false, job=null, message='';
  const reader=new ReadAloud(window.speechSynthesis,window.SpeechSynthesisUtterance,(index,error)=>{
    playing=index;
    if (error) { message=error; if (panel.hidden) notify(error); }
    update();
    redraw();
  });

  for (const value of [.5,.65,.8,.9,1,1.1,1.25,1.5,1.75,2]) {
    speed.add(new Option(value+'倍',value,false,value===1));
  }
  const speedKey='yomimemo-plus/speech-rate';
  try {
    const saved=localStorage.getItem(speedKey);
    if ([...speed.options].some(option=>option.value===saved)) speed.value=saved;
  } catch (_error) { /* Playback works with default preferences. */ }

  function update() {
    const hasLines=Boolean(current?.lines?.length);
    play.textContent=playing===null ? '再生' : '停止';
    play.disabled=!hasLines || Boolean(job) || !window.speechSynthesis;
    $('read-open-label').textContent=playing!==null && panel.hidden ? '停止' : '読み上げ';
    $('read-edit').hidden=!hasLines && !current?.recognized && !current?.ignoredLines?.length;
    $('read-edit').disabled=editing || Boolean(job);
    $('read-ocr').hidden=!current || current.lines===null || hasLines || Boolean(job);
    $('read-cancel').hidden=!job;
    const status=$('read-status');
    status.textContent=message;
    status.hidden=!message;
  }
  function visible(show) {
    panel.hidden=!show;
    open.setAttribute('aria-expanded',String(show));
    update();
  }
  function start(index) {
    if (!current?.lines?.length) return;
    selected=index;
    message='';
    if (!reader.begin(current.lines,selected,Number(speed.value),current.width,current.height)) {
      message='端末内の読み上げ音声が見つかりません。';
      update();
    }
  }
  open.onclick=()=>{
    if (!panel.hidden) { visible(false); leaveMode(); return; }
    if (playing!==null) { reader.stop(); return; }
    window.speechSynthesis?.getVoices();
    pickedMode();
    visible(true);
  };
  $('read-close').onclick=()=>{ visible(false); leaveMode(); open.focus({preventScroll:true}); };
  play.onclick=()=>playing===null ? start(selected) : reader.stop();
  speed.onchange=()=>{
    try { localStorage.setItem(speedKey,speed.value); } catch (_error) { /* The current rate still applies. */ }
    if (playing!==null) start(playing);
  };

  async function load(source,id,page) {
    if (current?.source===source && current.page===page) return current.ready;
    reset();
    const entry={source,id,page,lines:null};
    current=entry;
    message='文字を確認中…';
    update();
    entry.ready=loadLines(entry);
    return entry.ready;
  }
  async function pageReading(source,id,page) {
    const saved=await readSaved(id,page);
    if (saved && !Array.isArray(saved)) return saved;
    const [paper,lines]=await Promise.all([source.page(page,0),saved ?? source.readingLines?.(page) ?? []]);
    return {lines,ignoredLines:[],width:paper.width,height:paper.height};
  }
  async function loadLines(entry) {
    try {
      const data=await pageReading(entry.source,entry.id,entry.page);
      if (current!==entry) return;
      Object.assign(entry,data);
      message=entry.lines.length ? '' : '画像の文字を読むには「文字認識」を押してください。初回は約170 MBを取得します。';
    } catch (_error) {
      if (current!==entry) return;
      entry.lines=[];
      message='文字を読み込めませんでした。';
    }
    update();
  }
  function reset() {
    current=null;
    selected=0;
    message='';
    job?.abort();
    job=null;
    reader.stop();
    update();
    redraw();
  }
  async function recognize(pageCount=1) {
    if (!current || job) return;
    const entry=current, controller=new AbortController();
    const batch=pageCount>1;
    job=controller;
    message='文字認識を準備中…';
    update();
    try {
      let found=0;
      for (let n=0;n<pageCount;n++) {
        const page=batch ? n+1 : entry.page;
        const result=await recognizePage(entry.source,page,controller.signal,status=>{
          if (job!==controller) return;
          message=(batch ? page+'/'+pageCount+'ページ　' : '')+status;
          update();
        });
        if (job!==controller || current!==entry) return;
        result.recognized=true;
        if (page===entry.page) Object.assign(entry,result);
        saveLines(entry.id,page,result);
        found+=result.lines.length;
      }
      message=found ? '' : '読み上げる文字が見つかりませんでした。';
    } catch (error) {
      if (job!==controller || current!==entry) return;
      if (controller.signal.aborted) message='文字認識を中止しました。';
      else if (!('Worker' in window) || !('OffscreenCanvas' in window)) message=error.message;
      else message='文字認識に失敗しました。通信環境を確認して、もう一度お試しください。';
    } finally {
      if (job===controller) { job=null; update(); }
    }
  }
  $('read-ocr').onclick=()=>recognize();
  $('read-cancel').onclick=()=>job?.abort();

  $('read-edit').onclick=async()=>{
    if (!current || editing) return;
    reader.stop();
    const entry=current;
    editing=true;
    update();
    let url;
    try {
      const {canvas}=await pageRaster(entry.source,entry.page);
      const {width,height}=canvas;
      let blob;
      try { blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9)); }
      finally { canvas.width=canvas.height=1; }
      if (current!==entry) return;
      if (!blob) throw new Error('紙面を開けませんでした。');
      url=URL.createObjectURL(blob);
      const page={id:entry.id,name:entry.page+'ページ',status:'ready',image:url,width,height,
        source:entry.source.imagePages?'OCR':'PDF',lines:toKikuBlocks(entry.lines,width,height),
        ignoredLines:toKikuBlocks(entry.ignoredLines || [],width,height)};
      const result=await kikuWorkflow('edit',page);
      if (result==='unavailable') throw new Error('文字の編集画面を開けませんでした。');
      if (!result || current!==entry) return;
      const saved={width,height,recognized:true,lines:ocrReadingLines(result.page.lines,width,height),
        ignoredLines:ocrReadingLines(result.page.ignoredLines || [],width,height)};
      Object.assign(entry,saved);
      selected=0;
      saveLines(entry.id,entry.page,saved);
      if (result.rules?.length) {
        for (let pageNumber=1;pageNumber<=entry.source.count;pageNumber++) {
          if (pageNumber===entry.page) continue;
          if (!current || current.id!==entry.id) break;
          const other=await pageReading(entry.source,entry.id,pageNumber);
          if (!current || current.id!==entry.id) break;
          const lines=applyReadingRules(other.lines,result.rules);
          if (lines.some((line,index)=>line!==other.lines[index])) {
            const content={...other,lines};
            saveLines(entry.id,pageNumber,content);
            if (current.page===pageNumber) Object.assign(current,content);
          }
        }
      }
    } catch (error) { notify(error.message); }
    finally { if (url) URL.revokeObjectURL(url); editing=false; update(); redraw(); }
  };

  return {load,reset,recognize,visible,isOpen:()=>!panel.hidden,
    tap(target,at) {
      if (target.number!==current?.page || !current.lines?.length) return;
      const index=closestReadingLine(current.lines,at,target.cam);
      if (index>=0) start(index);
    },
    draw(rows,rotation) {
      const row=rows.find(({number})=>number===current?.page);
      const rect=playing===null ? null : current?.lines?.[playing]?.rect;
      highlight.hidden=!row || !rect;
      if (!row || !rect) return;
      const a=onScreen(rect.slice(0,2),rotation,row.cam), b=onScreen(rect.slice(2),rotation,row.cam);
      const width=Math.max(1,Math.abs(a[0]-b[0])), height=Math.max(1,Math.abs(a[1]-b[1]));
      Object.assign(highlight.style,{left:Math.min(a[0],b[0])+'px',top:Math.min(a[1],b[1])+'px',
        width:width+'px',height:height+'px'});
    }
  };
}
