import { applyReadingRules, closestReadingLine, ocrReadingLines, ReadAloud, toKikuBlocks } from './reading.mjs';
import { createOcrWorker, pageRaster, recognizePage } from './ocr.mjs';
import { onScreen } from './geometry.mjs';
import { kikuWorkflow } from './kiku-frame.mjs';
import { exportReading, readingFilename } from './reading-export.mjs';
import { icon } from './icons.mjs';

const highlightColors=[['青緑','#009eb6'],['黄色','#c79d00'],['オレンジ','#d77916'],['赤','#cf4545'],
  ['ピンク','#cc4b91'],['紫','#8852bd'],['青','#387cce'],['水色','#35a8cf'],['緑','#31965f'],['灰色','#72828e']];

export function wireReading({pickMode,readSaved,readMarks,saveLines,confirmOcr,bookTitle,redraw,notify}) {
  const $=id=>document.getElementById(id);
  const panel=$('read-panel'), open=$('read-open'), play=$('read-play');
  const openLabel=$('read-open-label'), settings=$('read-settings');
  const speed=$('read-speed'), highlight=$('reading-line');
  const saveDialog=$('save-reading-dialog'), saveStatus=$('save-reading-status');
  const saveLink=$('save-reading-download');
  const saveFormat=$('save-reading-format');
  const readProgress=$('read-progress'), readProgressBar=$('read-progress-bar'), readPercent=$('read-percent');
  let saveJob=null;
  let current=null, playing=null, editing=false, job=null, message='', progress=0;
  const reader=new ReadAloud(window.speechSynthesis,window.SpeechSynthesisUtterance,(index,error)=>{
    playing=index;
    if (error) { message=error; if (panel.hidden) notify(error); }
    update();
    redraw();
  });
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) reader.markInterruption(); });
  window.addEventListener('pageshow',event=>{ if (event.persisted) reader.markInterruption(); });

  for (const value of [.5,.65,.8,.9,1,1.1,1.25,1.5,1.75,2]) {
    speed.add(new Option(value+'倍',value,false,value===1));
  }
  const speedKey='yomimemo-plus/speech-rate';
  try {
    const saved=localStorage.getItem(speedKey);
    if ([...speed.options].some(option=>option.value===saved)) speed.value=saved;
  } catch (_error) { /* Playback works with default preferences. */ }
  const colorKey='yomimemo-plus/speech-highlight';
  let savedColor;
  try { savedColor=localStorage.getItem(colorKey); } catch (_error) { /* Use the default color. */ }
  const colors=$('read-colors');
  for (const [name,color] of highlightColors) {
    const button=document.createElement('button');
    button.type='button';
    button.className='swatch';
    button.dataset.color=color;
    button.title=name;
    button.setAttribute('aria-label',name);
    const chip=document.createElement('span');
    chip.style.setProperty('--swatch',color);
    button.append(chip);
    button.onclick=()=>{
      setHighlightColor(color);
      try { localStorage.setItem(colorKey,color); } catch (_error) { /* The current color still applies. */ }
    };
    colors.append(button);
  }
  function setHighlightColor(color) {
    highlight.style.setProperty('--read-color',color);
    for (const button of colors.children) button.setAttribute('aria-pressed',String(button.dataset.color===color));
  }
  setHighlightColor(highlightColors.find(([,color])=>color===savedColor)?.[1] ?? '#c79d00');

  function update() {
    const hasLines=Boolean(current?.lines?.length);
    const ready=Array.isArray(current?.lines);
    play.textContent=playing===null ? '先頭から' : '停止';
    openLabel.textContent=playing===null ? '読み上げ' : '停止';
    const symbol=playing===null ? 'play' : 'stop';
    if (open.dataset.icon!==symbol) {
      open.dataset.icon=symbol;
      open.firstElementChild.outerHTML=icon(symbol);
    }
    play.disabled=!hasLines || Boolean(job) || !window.speechSynthesis;
    $('read-edit').hidden=!ready;
    $('read-edit').disabled=editing || Boolean(job);
    $('read-ocr').textContent=hasLines || current?.recognized ? 'このページを読み取り直す' : '文字認識';
    $('read-ocr').hidden=!ready || Boolean(job);
    $('read-ocr-all').hidden=!ready || current.source.count<2 || Boolean(job);
    $('read-cancel').hidden=!job;
    $('save-reading-open').disabled=!ready || Boolean(job) || editing;
    const status=$('read-status');
    if (status.textContent!==message) status.textContent=message;
    status.hidden=!message;
    readProgress.hidden=!job;
    if (job) {
      readProgressBar.value=progress;
      const percent=Math.floor(progress*100)+'%';
      if (readPercent.textContent!==percent) readPercent.textContent=percent;
    }
  }
  function visible(show) {
    panel.hidden=!show;
    settings.setAttribute('aria-expanded',String(show));
    update();
  }
  function start(index) {
    if (job || !current?.lines?.length) return;
    message='';
    if (!reader.begin(current.lines,index,Number(speed.value),current.width,current.height)) {
      message='端末内の読み上げ音声が見つかりません。';
      update();
      if (panel.hidden) notify(message);
      return false;
    }
    return true;
  }
  open.onclick=()=>{
    visible(false);
    if (playing!==null) { reader.stop(); return; }
    window.speechSynthesis?.getVoices();
    pickMode();
  };
  settings.onclick=()=>visible(panel.hidden);
  $('read-close').onclick=()=>{ visible(false); settings.focus({preventScroll:true}); };
  play.onclick=()=>{
    if (playing!==null) reader.stop();
    else if (start(0)) visible(false);
  };
  speed.onchange=()=>{
    try { localStorage.setItem(speedKey,speed.value); } catch (_error) { /* The current rate still applies. */ }
    if (playing!==null) start(playing);
  };

  async function load(source,id,page) {
    if (current?.source===source && current.page===page) return current.ready;
    if (current?.source===source && current.id===id) {
      reader.stop();
    } else reset();
    const entry={source,id,page,lines:null};
    current=entry;
    if (!job) message='文字を確認中…';
    update();
    entry.ready=loadLines(entry);
    return entry.ready;
  }
  async function pageReading(source,id,page) {
    const saved=await readSaved(id,page);
    if (saved && !Array.isArray(saved)) return saved;
    if (!saved) {
      const attached=await source.readingContent?.(page);
      if (attached) return attached;
    }
    const [paper,lines]=await Promise.all([source.page(page,0),saved ?? source.readingLines?.(page) ?? []]);
    return {lines,ignoredLines:[],width:paper.width,height:paper.height};
  }
  async function loadLines(entry) {
    try {
      const data=await pageReading(entry.source,entry.id,entry.page);
      if (current!==entry || entry.lines!==null) return;
      Object.assign(entry,data);
      if (!job) message=entry.lines.length ? '' : '画像の文字を読むには「文字認識」を押してください。初回は約170 MBを取得します。';
    } catch (_error) {
      if (current!==entry || entry.lines!==null) return;
      entry.lines=[];
      if (!job) message='文字を読み込めませんでした。';
    }
    update();
  }
  function reset() {
    current=null;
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
    const stillOpen=()=>job===controller && current?.id===entry.id && current.source===entry.source;
    job=controller;
    progress=0;
    reader.stop();
    message='文字認識を準備中…';
    update();
    let worker, completed=0;
    try {
      worker=createOcrWorker();
      for (let n=0;n<pageCount;n++) {
        const page=batch ? n+1 : entry.page;
        message=(batch ? page+'/'+pageCount+'ページ　' : '')+'文字認識を準備中…';
        update();
        const result=await recognizePage(worker,entry.source,page,controller.signal,(status,fraction)=>{
          if (!stillOpen()) return;
          if (fraction!==null) progress=Math.max(progress,(n+Math.min(.99,fraction))/pageCount);
          message=(batch ? page+'/'+pageCount+'ページ　' : '')+status;
          update();
        });
        if (!stillOpen()) return;
        progress=(n+1)/pageCount;
        update();
        if (!result.lines.length) {
          const previous=await pageReading(entry.source,entry.id,page);
          if (!stillOpen()) return;
          controller.signal.throwIfAborted();
          if (previous.lines.length || previous.ignoredLines?.length) continue;
        } else completed++;
        result.recognized=true;
        if (page===current.page) Object.assign(current,result);
        saveLines(entry.id,page,result);
      }
      message=completed ? (batch ? pageCount+'ページ中'+completed+'ページを読み取りました。' : '読み取りが完了しました。')
        : '読み上げる文字が見つかりませんでした。';
    } catch (error) {
      if (!stillOpen()) return;
      if (controller.signal.aborted) message='文字認識を中止しました。';
      else if (!('Worker' in window) || !('OffscreenCanvas' in window)) message=error.message;
      else message='文字認識に失敗しました。通信環境を確認して、もう一度お試しください。';
      if (completed) message+=completed+'ページの読み取り結果を保存しました。';
    } finally {
      worker?.terminate();
      if (job===controller) { job=null; update(); }
    }
  }
  function requestOcr(all) {
    const entry=current;
    if (!Array.isArray(entry?.lines) || job) return;
    const run=()=>{ if (current===entry) recognize(all ? entry.source.count : 1); };
    if (all || entry.lines.length || entry.recognized) confirmOcr(all,run);
    else run();
  }
  $('read-ocr').onclick=()=>requestOcr(false);
  $('read-ocr-all').onclick=()=>requestOcr(true);
  $('read-cancel').onclick=()=>job?.abort();

  function saveMessage(text) {
    saveStatus.textContent=text;
    saveStatus.hidden=!text;
  }
  function setSaving(busy) {
    for (const id of ['save-reading-name','save-reading-format','save-reading-current','save-reading-go']) {
      $(id).disabled=busy;
    }
    $('save-reading-close').textContent=busy ? '中止' : '閉じる';
  }
  function clearDownload() {
    const url=saveLink.getAttribute('href');
    if (url) setTimeout(()=>URL.revokeObjectURL(url),60_000);
    saveLink.removeAttribute('href');
    saveLink.hidden=true;
    $('save-reading-go').hidden=false;
    $('save-reading-name').readOnly=false;
    $('save-reading-format').disabled=false;
    $('save-reading-current').disabled=false;
  }
  $('save-reading-open').onclick=()=>{
    if (!current || job || editing) return;
    clearDownload();
    $('save-reading-name').value=readingFilename(bookTitle()) || '読み取った資料';
    saveFormat.value='both';
    $('save-reading-current').checked=false;
    $('save-reading-scope').hidden=current.source.count<2;
    saveMessage('');
    saveDialog.showModal();
    $('save-reading-name').select();
  };
  $('save-reading-close').onclick=()=>{
    if (saveJob) saveJob.abort();
    else saveDialog.close();
  };
  saveDialog.addEventListener('cancel',event=>{
    if (saveJob) { event.preventDefault(); saveJob.abort(); }
  });
  saveDialog.addEventListener('close',()=>{
    if (!saveDialog.open) clearDownload();
  });
  $('save-reading-form').onsubmit=async event=>{
    event.preventDefault();
    if (!current || saveJob) return;
    const {source,id,page}=current;
    const choice=saveFormat.value;
    const format=choice==='txt' ? 'txt' : 'pdf';
    const include=format==='pdf' ? choice : undefined;
    const title=readingFilename($('save-reading-name').value);
    if (!title) { $('save-reading-name').focus(); return; }
    const number=$('save-reading-current').checked ? page : undefined;
    const controller=new AbortController();
    saveJob=controller;
    setSaving(true);
    saveMessage('書き出しの準備中…');
    try {
      const blob=await exportReading({source,number,format,include,title,signal:controller.signal,
        readPage:n=>pageReading(source,id,n),
        readMarks:n=>readMarks(id,n),
        onProgress:(n,count)=>saveMessage(n+' / '+count+'ページを書き出し中…')
      });
      saveLink.href=URL.createObjectURL(blob);
      saveLink.download=title+'.'+format;
      saveLink.hidden=false;
      $('save-reading-go').hidden=true;
      saveMessage('');
    } catch (error) {
      saveMessage(controller.signal.aborted ? '書き出しを中止しました。' : error.message || 'ファイルを書き出せませんでした。');
    } finally {
      saveJob=null;
      setSaving(false);
      const ready=!saveLink.hidden;
      $('save-reading-name').readOnly=ready;
      $('save-reading-format').disabled=ready;
      $('save-reading-current').disabled=ready;
    }
  };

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
      if (index>=0 && start(index)) visible(false);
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
