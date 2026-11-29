import { closestReadingLine, ReadAloud } from './reading.mjs';
import { recognizePage } from './ocr.mjs';
import { onScreen } from './geometry.mjs';

export function wireReading({pickedMode,leaveMode,readSaved,saveLines,redraw,notify}) {
  const $=id=>document.getElementById(id);
  const panel=$('read-panel'), open=$('read-open'), play=$('read-play'), dialog=$('read-edit-dialog');
  const speed=$('read-speed'), highlight=$('reading-line');
  let current=null, selected=0, playing=null, edit=null, editIndex=0, job=null, message='';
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
    $('read-edit').hidden=!hasLines;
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
    if (!reader.begin(current.lines,selected,Number(speed.value))) {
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
    if (current?.source===source && current.page===page) return;
    reset();
    const entry={source,id,page,lines:null};
    current=entry;
    message='文字を確認中…';
    update();
    try {
      const saved=await readSaved(id,page);
      const lines=saved ?? await source.readingLines?.(page) ?? [];
      if (current!==entry) return;
      entry.lines=lines;
      message=lines.length ? '' : '画像の文字を読むには「文字認識」を押してください。初回は約170 MBを取得します。';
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
  $('read-ocr').onclick=async()=>{
    if (!current || job) return;
    const entry=current, controller=new AbortController();
    job=controller;
    message='文字認識を準備中…';
    update();
    try {
      const lines=await recognizePage(entry.source,entry.page,controller.signal,status=>{
        if (job!==controller) return;
        message=status;
        update();
      });
      if (job!==controller || current!==entry) return;
      entry.lines=lines;
      if (lines.length) saveLines(entry.id,entry.page,lines);
      message=lines.length ? '' : '読み上げる文字が見つかりませんでした。';
    } catch (error) {
      if (job!==controller || current!==entry) return;
      if (controller.signal.aborted) message='文字認識を中止しました。';
      else if (!('Worker' in window) || !('OffscreenCanvas' in window)) message=error.message;
      else message='文字認識に失敗しました。通信環境を確認して、もう一度お試しください。';
    } finally {
      if (job===controller) { job=null; update(); }
    }
  };
  $('read-cancel').onclick=()=>job?.abort();

  const text=$('read-text'), pronunciation=$('read-pronunciation');
  function showEditLine() {
    const line=edit[editIndex];
    text.value=line.text;
    pronunciation.value=line.spoken || '';
    $('read-count').textContent=(editIndex+1)+' / '+edit.length;
    $('read-prev').disabled=$('read-earlier').disabled=editIndex===0;
    $('read-next').disabled=$('read-later').disabled=editIndex===edit.length-1;
  }
  function keepEditLine() {
    edit[editIndex].text=text.value.trim();
    edit[editIndex].spoken=pronunciation.value.trim();
  }
  function step(delta,swap=false) {
    keepEditLine();
    const next=editIndex+delta;
    if (swap) [edit[editIndex],edit[next]]=[edit[next],edit[editIndex]];
    editIndex=next;
    showEditLine();
  }
  $('read-edit').onclick=()=>{
    reader.stop();
    edit=current.lines.map(line=>({...line}));
    editIndex=selected;
    showEditLine();
    dialog.showModal();
  };
  $('read-prev').onclick=()=>step(-1);
  $('read-next').onclick=()=>step(1);
  $('read-earlier').onclick=()=>step(-1,true);
  $('read-later').onclick=()=>step(1,true);
  $('read-edit-close').onclick=()=>dialog.close();
  $('read-edit-save').onclick=()=>{
    keepEditLine();
    current.lines=edit.filter(line=>line.text || line.spoken);
    selected=0;
    saveLines(current.id,current.page,current.lines);
    dialog.close();
    update();
  };

  return {load,reset,visible,isOpen:()=>!panel.hidden,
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
