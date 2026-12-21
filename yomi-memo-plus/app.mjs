import { icon } from './icons.mjs';
import { bookmarkSpot, boundPoint, centerAfter, clamp, mod, newView, onPage, onScreen,
  onPaper, parsePageNumber, revealPoint, trackBox, TRACK_DEFAULT, turned, viewAfterSwipe, writingOrientation } from './geometry.mjs';
import { PageRenderer } from './render.mjs';
import { wireGestures } from './gestures.mjs';
import { fileKind, openSource, validateSize } from './source.mjs';
import * as db from './storage.mjs';
import { PageRail } from './page-rail.mjs';
import { wireSettingsCard } from './settings-card.mjs';
import { VerticalPages } from './vertical-pages.mjs';
import { noteRows, paintPrintNotes, saveTextNotes } from './note-export.mjs';
import { moveNote, noteColor, noteDirection, noteInlineSize, noteLength, notePixels,
  noteSheetOffset, noteSize, resizeNoteLength, sizeNoteText, growingNoteInlineSize, nearbyNoteDirection } from './note-style.mjs';
import { insideLasso, lassoItems, lassoShift, shiftedLassoItems } from './lasso.mjs';
import { wireReading } from './reading-ui.mjs';
import { kikuWorkflow } from './kiku-frame.mjs';
import {preparePhoto,fitPhoto} from './photos.mjs';
import {photoEditor} from './photo-editor.mjs';
import {wirePhotoCrop} from './photo-crop.mjs';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const uid = () => crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint32Array(4))].map(n=>n.toString(16)).join('-');
const copy = value => structuredClone(value);
const trackerColors = [['青緑','#49c7b7'],['黄色','#ffdf45'],['水色','#57bbf4'],['ピンク','#f585ad'],['緑','#83cf80'],['グレー','#52656a']];
const markerColors = [['黄色','#fbd323'],['ピンク','#f16d9d'],['水色','#42acf0'],['緑','#65c762'],
  ['オレンジ','#ffa341'],['紫','#b392f4'],['青','#8296f7'],['ミント','#55d7ba']];
const penColors = [['黒','#20232a'],['青','#1759a8'],['赤','#bd263d'],['緑','#19755b'],
  ['紫','#6940a2'],['オレンジ','#a54c16'],['ピンク','#a6336a'],['灰色','#525b61']];
const inkStyles = {
  marker:{color:markerColors[0][1],width:13,min:5,max:30,step:1},
  pen:{color:penColors[0][1],width:2.5,min:1,max:9,step:.5}
};
let books=[], book=null, source=null, view=null, mode='track', items=[], stroke=null, erased=null;
let previewPage=null;
let defaults=TRACK_DEFAULT, inkKind='marker';
let opening=false, importing=false, deleting=false, loading=false, pageToken=0;
let undo=[], redo=[], historyBusy=false, alertKind, toastTimer, seekTimer;
let dialogAction=null, dialogDismiss=null, priorFocus=null;
const pending=new Map(), failed=new Map();
let saving=null, activeWrite=null, saveTimer;
const noteNodes=new Map();
let noteDraft=null;
let noteDrag=null;
let noteCaretFrame=0, noteComposing=false;
const noteCaretLayout=$('note-caret-layout');
const beforeNoteCaret=document.createTextNode('');
const afterNoteCaret=document.createTextNode('');
const noteCaretAnchor=document.createElement('span');
noteCaretLayout.append(beforeNoteCaret,noteCaretAnchor,afterNoteCaret);
const noteDirectionKey='yomimemo-plus/note-direction';
const noteColorKey='yomimemo-plus/note-color';
const noteSizeKey='yomimemo-plus/note-size';
const noteModeKey=kind=>'yomimemo-plus/note-'+kind+'-mode';
const noteModes={size:'auto',color:'fixed'};
let preferredNoteSize;
let preferredNoteDirection='horizontal';
let preferredNoteDirectionMode='auto';
let preferredNoteColor=noteColor();
try {
  preferredNoteDirection=noteDirection(localStorage.getItem(noteDirectionKey));
  const savedDirectionMode=localStorage.getItem(noteDirectionKey+'-mode');
  preferredNoteDirectionMode=savedDirectionMode || (localStorage.getItem(noteDirectionKey) ? preferredNoteDirection : 'auto');
  preferredNoteColor=noteColor(localStorage.getItem(noteColorKey));
  const savedSize=localStorage.getItem(noteSizeKey);
  if (savedSize) preferredNoteSize=noteSize(Number(savedSize));
  for (const kind of Object.keys(noteModes)) {
    const saved=localStorage.getItem(noteModeKey(kind));
    if (saved==='auto' || saved==='fixed') noteModes[kind]=saved;
  }
} catch (_error) { /* Use the default note preferences. */ }
let lasso=null;
let highlightedNote=null, highlightTimer;
let notesSnapshot=null, notesRequest=0;
let railNoteScan=null;
const narrowRail=matchMedia('(max-width:759px), (max-width:1100px) and (orientation:portrait), (max-height:500px) and (pointer:coarse)');

for (const node of all('[data-icon]')) node.insertAdjacentHTML('afterbegin',icon(node.dataset.icon));
wireSettingsCard($('stage'),$('settings'),$('settings-drag'));
wireSettingsCard($('stage'),$('ink-panel'),$('ink-drag'));
const photos=photoEditor($('photo-layer'),()=>renderer.invalidate(),applyEdit,wirePhotoCrop($('photo-crop'),applyEdit));
const renderer=new PageRenderer($('scene'),()=>({view,mode,items,stroke,erased,previewPage,lasso,photoPreview:photos.preview}),showNotes,(_error,label)=>{
  if (label==='base') pageMessage('このページを表示できませんでした。');
  if (label==='photo') notify('写真を表示できませんでした。');
});
const reading=wireReading({
  bookTitle:()=>book?.name,
  readMarks:(id,page)=>(book?.id===id ? itemsFor(page) : null) ?? loadMarks(id,page),
  pickMode:(forceRead=false)=>{
    const next=forceRead || mode!=='read' ? 'read' : 'track';
    if (next!==mode) setMode(next);
  },
  readSaved:(id,page)=>{
    const key='reading/'+id+'/'+page;
    const local=pending.get(key) || (activeWrite?.key===key ? activeWrite : null) || failed.get(key);
    return local ? local.value : db.readReading(id,page);
  },
  saveLines:(id,page,value)=>enqueue({key:'reading/'+id+'/'+page,value,run:()=>db.saveReading(id,page,value)}),
  confirmOcr:(all,run)=>showDialog({
    title:all ? '全ページを読み取り直す' : 'このページを読み取り直す',
    body:'文字が見つかったページは、読み上げる文字・読み方・読み順が新しい認識結果に置き換わります。初回は約170 MBの通信が必要です。',
    ok:'読み取り直す',cancel:'キャンセル',
    onAction:()=>{ closeDialog('done'); run(); }
  }),
  redraw:()=>renderer.invalidate(),notify
});
const rail=new PageRail($('rail-scroll'),$('rail-pages'),number=>{
  if (narrowRail.matches) toggleRail(false,true);
  goTo(number);
});
const cancelGesture=wireGestures($('stage'),renderer,{
  state:()=>({view,mode,items}), canInteract:()=>Boolean(book && !loading && !historyBusy && !hasModal() && !railOverlay()),
  ink:()=>({kind:inkKind,color:inkStyles[inkKind].color,width:inkStyles[inkKind].width}),
  swipeAxis,id:uid,
  continuous:()=>Boolean(renderer.stack),
  targetAt:annotationTarget,
  eraseTargets,
  stackAnchor:point=>renderer.stack?.anchor(view,renderer.size,point),
  pan:(from,to)=>moveStack(renderer.stack?.anchor(view,renderer.size,from),to,view.zoom),
  zoomAt:moveStack,
  view:setView, settled:()=>{ queuePosition(false,0); renderer.scheduleDetail(); },
  preview:(next,erasing,page)=>{ stroke=next; erased=erasing; previewPage=page; renderer.invalidate(); },
  stroke:(value,page)=>applyEdit(null,value,page),
  erase:applyErasure,
  note:openNote,
  readLine:reading.tap,
  lassoStart,lassoUpdate,lassoFinish,lassoCancel,
  turn:turnBySwipe
});
$('stage').addEventListener('pointerdown',event=>{
  if (event.target===renderer.canvas && !$('ink-panel').hidden) toggleInk(false);
  if (reading.isOpen() && (event.target===renderer.canvas || event.target.closest('.note-icon'))) reading.visible(false);
},{capture:true});
const reader=$('reader');
for (const event of ['selectstart','contextmenu','dragstart']) {
  reader.addEventListener(event,action=>{
    if (action.target!==$('note-text')) action.preventDefault();
  });
}
document.addEventListener('selectionchange',()=>{
  if (reader.hidden) return;
  if (document.activeElement===$('note-text')) { scheduleNoteCaret(); return; }
  const selection=document.getSelection();
  if (selection && !selection.isCollapsed &&
      ![selection.anchorNode,selection.focusNode].every(node=>$('note-text').contains(node)) &&
      (reader.contains(selection.anchorNode) || reader.contains(selection.focusNode))) {
    selection.removeAllRanges();
  }
});

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent=message;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>{ $('toast').hidden=true; },2300);
}
function alertUser(message,kind='general') {
  if (alertKind==='save' && kind==='general') { notify(message); return; }
  alertKind=kind;
  $('alert-text').textContent=message;
  $('retry').hidden=kind!=='save' && kind!=='init';
  $('dismiss-alert').hidden=kind==='save';
  $('alert').hidden=false;
}
$('dismiss-alert').onclick=()=>{ $('alert').hidden=true; alertKind=null; };
$('retry').onclick=()=>{
  if (alertKind==='init') { init(); return; }
  for (const [key,entry] of failed) if (!pending.has(key)) pending.set(key,entry);
  failed.clear();
  flush();
};

function enqueue(entry,delay=0) {
  pending.set(entry.key,entry);
  if (!delay) {
    clearTimeout(saveTimer);
    saveTimer=null;
    flush();
  } else if (!saveTimer) {
    saveTimer=setTimeout(()=>{ saveTimer=null; flush(); },delay);
  }
}
function flush() {
  if (saving) return saving;
  saving=(async()=>{
    while (pending.size) {
      const [key,entry]=pending.entries().next().value;
      pending.delete(key);
      activeWrite=entry;
      try {
        await entry.run();
        failed.delete(key);
      } catch (error) {
        failed.set(key,entry);
        alertUser(db.storageMessage(error) + ' 編集中の内容はこの画面に保持しています。','save');
      } finally { activeWrite=null; }
    }
    if (!failed.size && alertKind==='save') {
      $('alert').hidden=true;
      alertKind=null;
      notify('保存しました');
    }
  })().finally(()=>{ saving=null; if (pending.size) flush(); });
  return saving;
}
function queuePosition(touch=false, delay=200) {
  if (!book || !view) return;
  book={...book,last:copy(view),updated:touch ? Date.now() : book.updated};
  books=books.map(item=>item.id===book.id ? book : item);
  const value=book;
  enqueue({key:'book/'+value.id,run:()=>db.saveBook(value)},delay);
}
function queueMarks(page,value) {
  if (!book) return;
  const id=book.id;
  enqueue({key:'marks/'+id+'/'+page,value,run:()=>db.saveMarks(id,page,value)});
}
async function loadMarks(id,page) {
  const key='marks/'+id+'/'+page;
  const local=pending.get(key) || (activeWrite?.key===key ? activeWrite : null) || failed.get(key);
  return local ? local.value : db.readMarks(id,page);
}
function setView(next, detail=true) {
  const changedPage=next.page!==view.page;
  view=next;
  if (changedPage) {
    refreshPageControls();
    pageMessage('');
    reading.load(source,book.id,view.page);
  }
  renderer.invalidate();
  if (detail) renderer.scheduleDetail();
  queuePosition();
}
function moveStack(anchor,point,ratio) {
  const stack=renderer.stack;
  if (!stack || !anchor) return false;
  setView(stack.place(view,renderer.size,anchor,point,ratio));
  return true;
}
function itemsFor(page=view?.page) {
  if (renderer.stack) return renderer.stack.pages.get(page)?.items ?? null;
  return page===view?.page && renderer.base ? items : null;
}
function annotationTarget(point,number) {
  if (!renderer.stack) return {number:view.page,cam:renderer.cam,items};
  const row=renderer.stackRows().find(({number:page,cam,entry})=>entry.base && entry.items &&
    (number ? number===page : onPaper(onPage(point,view.rotation,cam))));
  return row && {number:row.number,cam:row.cam,items:row.entry.items};
}
function eraseTargets() {
  if (!renderer.stack) return [{number:view.page,cam:renderer.cam,items}];
  return renderer.stackRows().filter(({cam,entry})=>
    entry.base && entry.items && cam.y<renderer.size[1] && cam.y+cam.h>0
  ).map(({number,cam,entry})=>({number,cam,items:entry.items}));
}
function setTracker(changes) {
  const t={...view.tracker,orientation:writingOrientation(view.tracker),...changes};
  setView({...view,tracker:t});
  const value={...t,anchor:[.5,.44]};
  defaults=value;
  enqueue({key:'settings',run:()=>db.saveTracker(value)},200);
  refreshTools();
}
function pageMessage(message) {
  $('page-state').textContent=message;
  $('page-state').hidden=!message;
}
function refreshPageControls() {
  if (!book) return;
  $('page-status').textContent=view.page+' / '+book.count;
  $('page-status').setAttribute('aria-label',view.page+' / '+book.count+' ページ');
  $('progress').max=book.count;
  $('progress').value=view.page;
  $('progress').disabled=book.count===1;
  $('progress').setAttribute('aria-valuetext',view.page+' / '+book.count+' ページ');
  $('prev').disabled=view.page<=1;
  $('next').disabled=view.page>=book.count;
  $('swipe-direction').disabled=book.count===1;
  const vertical=swipeAxis()==='vertical';
  $('swipe-symbol').textContent=vertical ? '↕' : '↔';
  $('swipe-label').textContent=vertical ? '上下' : '左右';
  $('swipe-direction').setAttribute('aria-label',vertical ?
    'ページ送りは上下。左右に切り替える' : 'ページ送りは左右。上下に切り替える');
  const mark=book.bookmark;
  $('bookmark-toggle').toggleAttribute('data-bookmarked',Boolean(mark));
  $('bookmark-toggle').setAttribute('aria-label',mark ? 'しおり、'+mark.page+'ページ' : 'しおり');
  $('set-bookmark-label').textContent=mark ? 'しおりをつけなおす' : 'しおりをつける';
  $('bookmark-info').hidden=!mark;
  $('bookmark-info').textContent=mark ? mark.page+'ページ' : '';
  $('goto-bookmark').disabled=$('clear-bookmark').disabled=!mark;
  $('set-bookmark').disabled=loading || !renderer.base;
  $('jump-open').disabled=book.count===1;
  rail.update(view.page,mark?.page,view.rotation);
}
function refreshTools() {
  $('stage').dataset.mode=mode;
  $('read-open').setAttribute('aria-pressed',String(mode==='read'));
  for (const button of all('[data-mode].mode')) button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
  $('undo').disabled=!undo.length || loading || historyBusy;
  $('redo').disabled=!redo.length || loading || historyBusy;
  refreshInk();
  if (!view) return;
  const t=view.tracker;
  $('visibility').setAttribute('aria-pressed',String(t.visible));
  $('visibility').innerHTML=icon(t.visible?'eye':'eyeOff')+(t.visible?'表示中':'非表示');
  for (const b of all('[data-shape]')) b.setAttribute('aria-pressed',String(b.dataset.shape===t.shape));
  for (const b of all('[data-angle]')) b.setAttribute('aria-pressed',String(Number(b.dataset.angle)===writingOrientation(t)));
  for (const b of all('#tracker-colors button')) b.setAttribute('aria-pressed',String(b.dataset.color===t.color));
  const units={length:'',width:'',angle:'°',opacity:'%',magnification:'倍'};
  for (const [name,unit] of Object.entries(units)) {
    $(name).value=t[name];
    $(name+'-val').textContent=t[name]+unit;
    $(name).setAttribute('aria-valuetext',t[name]+unit);
  }
  $('magnification-row').hidden=t.shape!=='lens';
}
function showNotes(cam,state,stackRows) {
  const marker=$('line-bookmark');
  const bookmark=book?.bookmark;
  let markerVisible=false;
  const rows=stackRows || (cam && state.view ? [{number:state.view.page,cam,entry:{items:state.items}}] : []);
  photos.draw(rows,state.view,state.mode);
  reading.draw(rows,state.view?.rotation);
  const savedRow=rows.find(row=>row.number===bookmark?.page);
  if (savedRow) {
    const at=bookmarkSpot(bookmark);
    if (at) {
      const [x,y]=onScreen(at,state.view.rotation,savedRow.cam);
      const [w,h]=renderer.size;
      if (x>=0 && x<=w && y>=0 && y<=h) {
        marker.style.left=clamp(x,11,w-11)+'px';
        marker.style.top=clamp(y,24,h)+'px';
        markerVisible=true;
      }
    }
  }
  marker.hidden=!markerVisible;
  const seen=new Set();
  for (const row of rows) for (const item of row.entry.items||[]) {
    const note=lasso?.page===row.number ? lasso.preview?.get(item.id) || item : item;
    if (note.type!=='note') continue;
    seen.add(note.id);
    let button=noteNodes.get(note.id);
    if (!button) {
      button=document.createElement('div');
      button.className='note-icon';
      button.setAttribute('role','button');
      button.append(document.createElement('span'));
      button.dataset.id=note.id;
      button.dataset.page=row.number;
      button.onclick=event=>{ if (event.detail===0 && (mode==='track'||mode==='note')) openNote(note.id,undefined,row.number); };
      button.onkeydown=event=>{
        if (event.key!=='Enter' && event.key!==' ') return;
        event.preventDefault();
        button.click();
      };
      $('note-layer').append(button);
      noteNodes.set(note.id,button);
    }
    const point=onScreen(note.at,state.view.rotation,row.cam);
    const pixels=notePixels(note.size,row.cam);
    if (button.firstElementChild.textContent!==note.text) {
      button.firstElementChild.textContent=note.text;
      button.setAttribute('aria-label',note.text);
    }
    button.style.left=point[0]+'px';
    button.style.top=point[1]+'px';
    const vertical=noteDirection(note.direction)==='vertical';
    button.style.fontSize=pixels+'px';
    button.style.color=noteColor(note.color);
    button.toggleAttribute('data-vertical',vertical);
    const axis=vertical ? 1 : 0;
    const edge=vertical ? row.cam.y+row.cam.h : row.cam.x+row.cam.w;
    const length=noteInlineSize(note.length,pixels,edge-point[axis],Math.min(row.cam.w,row.cam.h),renderer.size[axis],note.autoFit);
    button.style.setProperty('--note-length',length+'px');
    const beyondSide=vertical ? point[0]<0 : point[0]>renderer.size[0];
    button.hidden=noteDraft?.existing?.id===note.id || beyondSide || point[1]>renderer.size[1];
    if (!button.hidden) {
      if (vertical) {
        let text=button.querySelector('textarea');
        if (!text) {
          text=document.createElement('textarea');
          text.className='note-text-layout';
          text.rows=1;
          text.readOnly=true;
          text.tabIndex=-1;
          text.setAttribute('aria-hidden','true');
          button.append(text);
        }
        const inlineSize=note.autoFit ? length : Math.min(length,Math.max(pixels*1.25,renderer.size[1]-16));
        const maxBlock=Math.max(pixels*1.25,renderer.size[0]-18);
        const layout=[pixels,inlineSize,maxBlock].join('/');
        if (!button.style.width || text.value!==note.text || text.dataset.layout!==layout) {
          text.value=note.text;
          const blockSize=sizeNoteText(text,true,pixels,inlineSize,maxBlock);
          text.scrollLeft=0;
          const measure=button.firstElementChild;
          measure.style.fontSize=text.style.fontSize;
          measure.style.transform=text.style.transform;
          measure.style.maxInlineSize=text.style.height;
          const contentHeight=Math.min(inlineSize,Math.max(pixels,measure.getBoundingClientRect().height));
          button.style.width=blockSize+'px';
          button.style.height=contentHeight+'px';
          text.dataset.layout=layout;
        }
      } else {
        button.style.width='';
        button.style.height='';
      }
    }
    button.tabIndex=['mark','erase','lasso'].includes(state.mode) ? -1 : 0;
    button.classList.toggle('is-target',note.id===highlightedNote);
    if (note.id===highlightedNote && !button.hidden && !highlightTimer) {
      highlightTimer=setTimeout(()=>{
        highlightedNote=null;
        highlightTimer=null;
        renderer.invalidate();
      },3000);
    }
  }
  for (const [id,node] of noteNodes) if (!seen.has(id)) {
    node.remove();
    noteNodes.delete(id);
  }
  if (noteDraft) refreshNoteStyle(rows.find(row=>row.number===noteDraft.page)?.cam);
}

async function displayPage(focusAt) {
  const token=++pageToken, currentSource=source, desired=copy(view);
  reading.load(currentSource,book.id,desired.page);
  cancelGesture();
  toggleInk(false);
  togglePhotoActions(false);
  renderer.clear();
  items=[];
  loading=true;
  rail.setReady(false);
  refreshPageControls();
  refreshTools();
  pageMessage('読み込み中…');
  try {
    const results=await Promise.allSettled([currentSource.page(desired.page,desired.rotation),loadMarks(book.id,desired.page)]);
    if (token!==pageToken) return;
    if (results[1].status==='rejected') {
      pageMessage('書き込みを読み込めませんでした。本棚から開き直してください。');
      return;
    }
    if (results[0].status==='rejected') throw results[0].reason;
    items=results[1].value;
    const page=results[0].value;
    if (swipeAxis()==='vertical' && book.count>1) {
      const id=book.id;
      if (focusAt) { view={...view,center:boundPoint(focusAt)}; queuePosition(false,0); }
      const stack=new VerticalPages(currentSource,desired.rotation,number=>loadMarks(id,number),()=>{
        if (renderer.stack!==stack || token!==pageToken) return;
        const active=stack.pages.get(view.page);
        if (active?.base) pageMessage('');
        else if (active?.baseFailed) pageMessage('このページを表示できませんでした。');
        $('set-bookmark').disabled=!renderer.base;
        renderer.invalidate();
        renderer.scheduleDetail();
      });
      stack.seed(desired.page,page,items);
      renderer.attachStack(stack);
      return;
    }
    if (focusAt) {
      const {width,height}=renderer.canvas.getBoundingClientRect();
      const adjusted=revealPoint(view,page,[width,height],focusAt);
      if (adjusted!==view) { view=adjusted; queuePosition(false,0); }
    }
    if (await renderer.load(page) && token===pageToken) pageMessage('');
  } catch (_error) {
    if (token===pageToken) pageMessage('このページを表示できませんでした。');
  } finally {
    if (token===pageToken) {
      loading=false;
      rail.setReady(true);
      refreshPageControls();
      refreshTools();
    }
  }
}
function goTo(page,restore,focusAt) {
  if (!book || !source || historyBusy || noteDraft) return;
  const n=clamp(page,1,book.count);
  if (n===view.page && !restore) { refreshPageControls(); return; }
  clearTimeout(seekTimer);
  $('seek-value').hidden=true;
  const next=restore ? copy(restore) : newView(view.tracker,n,view.rotation);
  // Keep the line guide near the same place when turning a page.
  if (!restore) next.tracker.anchor=copy(view.tracker.anchor);
  view=next;
  queuePosition(true,0);
  displayPage(focusAt);
}
function swipeAxis() {
  return book?.swipeAxis==='vertical' ? 'vertical' : 'horizontal';
}
function turnBySwipe(delta,axis) {
  if (!book || !view || loading) return;
  const page=view.page+delta;
  if (page<1 || page>book.count) return;
  goTo(page,viewAfterSwipe(view,page,axis,delta));
}
function zoom(next) {
  if (!renderer.cam || !renderer.base || loading) return;
  const at=renderer.size.map(n=>n/2);
  if (next===1) { setView({...view,zoom:1,center:[.5,.5]}); return; }
  if (renderer.stack && moveStack(renderer.stack.anchor(view,renderer.size,at),at,clamp(next,1,8))) return;
  setView(centerAfter(view,renderer.page,renderer.size,onPage(at,view.rotation,renderer.cam),at,clamp(next,1,8)));
}
function rotatePage() {
  if (!view || !source || historyBusy) return;
  view={...view,rotation:mod(view.rotation+90,360)};
  queuePosition(true,0);
  displayPage();
}
function toggleSettings(open) {
  $('settings').hidden=!open;
  $('track').setAttribute('aria-expanded',String(open));
}
function toggleInk(open) {
  $('ink-panel').hidden=!open;
  $('write').setAttribute('aria-expanded',String(open));
}
function refreshInk() {
  const pen=inkKind==='pen';
  $('custom-pen').hidden=!pen;
  $('pen-color').value=inkStyles.pen.color;
  const {color,width,min,max,step}=inkStyles[inkKind];
  $('mark-colors').hidden=pen;
  $('pen-colors').hidden=!pen;
  for (const button of all('[data-ink]')) {
    button.setAttribute('aria-pressed',String(button.dataset.ink===inkKind));
  }
  for (const button of all('#pen-colors button,#mark-colors button')) {
    button.setAttribute('aria-pressed',String(button.dataset.color===color));
  }
  const slider=$('ink-width');
  slider.min=min;
  slider.max=max;
  slider.step=step;
  slider.value=width;
  slider.setAttribute('aria-valuetext',String(width));
  $('ink-width-value').textContent=width;
}
function hasModal() {
  return Boolean(noteDraft) || ['dialog','jump-dialog','notes-dialog','kiku-dialog','save-reading-dialog','photo-crop'].some(id=>$(id).open);
}
function railOverlay() {
  return narrowRail.matches && rail.open;
}
function syncRailOverlay() {
  $('rail-shade').hidden=!railOverlay();
  $('stage').inert=railOverlay();
}
function toggleRail(open,restoreFocus=false) {
  if (open) cancelGesture();
  $('page-rail').hidden=!open;
  $('rail-toggle').setAttribute('aria-expanded',String(open));
  rail.setOpen(open);
  syncRailOverlay();
  if (open) {
    loadRailNotePages();
    $('rail-close').focus({preventScroll:true});
  }
  if (!open && restoreFocus) $('rail-toggle').focus({preventScroll:true});
}
function setMode(next) {
  cancelGesture();
  mode=next;
  if (next!=='track') toggleSettings(false);
  if (next!=='mark') toggleInk(false);
  if (next!=='photo') togglePhotoActions(false);
  if (next!=='read') {
    reading.stop();
    reading.visible(false);
  }
  refreshTools();
  renderer.invalidate();
  renderer.scheduleDetail();
}

function editPage(before,after,index,page=view.page) {
  const id=(before||after).id;
  const current=itemsFor(page);
  if (!current) return;
  const remaining=current.filter(item=>item.id!==id);
  if (after) remaining.splice(index,0,after);
  updatePageItems(page,remaining,before?.type==='note' || after?.type==='note');
}
function updatePageItems(page,remaining,noteChanged=false,persist=true) {
  const entry=renderer.stack?.pages.get(page);
  if (entry) entry.items=remaining;
  if (page===view.page) items=remaining;
  if (noteChanged) {
    const present=remaining.some(item=>item.type==='note');
    railNoteScan?.changes?.set(page,present);
    rail.setNotePage(page,present);
  }
  if (persist) queueMarks(page,remaining);
  renderer.invalidate();
}
function applyEdit(before,after,page=view?.page) {
  if (!book || loading || historyBusy || !(before||after)) return;
  const current=itemsFor(page);
  if (!current) return;
  const index=before ? current.findIndex(item=>item.id===before.id) : current.length;
  if (index<0) return;
  editPage(before,after,index,page);
  recordUndo({page,before,after,index});
}
function lassoCancel() {
  if (!lasso) return;
  lasso=null;
  $('lasso-delete').hidden=true;
  renderer.invalidate();
}
function lassoStart(target,anchor) {
  if (lasso?.page===target.number && lasso.selected?.length && insideLasso(anchor,lasso.path)) {
    return {target,anchor,selection:lasso};
  }
  $('lasso-delete').hidden=true;
  lasso={page:target.number,path:[anchor]};
  renderer.invalidate();
  return {target,anchor,path:lasso.path};
}
function lassoUpdate(session,point) {
  const {target,anchor,selection,path}=session;
  const next=boundPoint(onPage(point,view.rotation,target.cam));
  if (selection) {
    const delta=lassoShift(selection.selected,next.map((n,i)=>n-anchor[i]));
    const selected=delta.some(Boolean) ? shiftedLassoItems(selection.selected,delta) : selection.selected;
    lasso={page:target.number,selected,path:selection.path.map(p=>p.map((n,i)=>n+delta[i])),
      preview:new Map(selected.map(item=>[item.id,item])),moved:delta.some(Boolean)};
  } else {
    const prev=onScreen(path.at(-1),view.rotation,target.cam);
    if (Math.hypot(point[0]-prev[0],point[1]-prev[1])>=3 &&
        (next[0]!==path.at(-1)[0] || next[1]!==path.at(-1)[1])) path.push(next);
  }
  renderer.invalidate();
}
function lassoFinish(session) {
  const {target,selection,path}=session;
  if (selection) {
    if (lasso.moved) {
      replaceLassoItems(target.number,lasso.selected);
      recordUndo({page:target.number,beforeGroup:selection.selected,afterGroup:lasso.selected});
    }
    delete lasso.preview;
    delete lasso.moved;
    return;
  }
  if (path.length<3) { lassoCancel(); return; }
  const stage=$('stage').getBoundingClientRect();
  const selected=lassoItems(itemsFor(target.number)||[],path,note=>{
    const button=noteNodes.get(note.id);
    if (!button || button.hidden) return null;
    const rect=button.getBoundingClientRect();
    return onPage([rect.left+rect.width/2-stage.left,rect.top+rect.height/2-stage.top],view.rotation,target.cam);
  });
  if (!selected.length) { lassoCancel(); return; }
  lasso={page:target.number,path,selected};
  $('lasso-delete').hidden=false;
  renderer.invalidate();
}
const deleteLasso=$('lasso-delete');
deleteLasso.onclick=()=>{
  if (!lasso?.selected?.length || lasso.preview || !book || loading || historyBusy) return;
  const {page,selected}=lasso;
  lassoCancel();
  applyErasure(new Map([[page,new Set(selected.map(item=>item.id))]]));
  document.querySelector('[data-mode="lasso"]').focus({preventScroll:true});
};
function replaceLassoItems(page,replacements) {
  const byId=new Map(replacements.map(item=>[item.id,item]));
  updatePageItems(page,itemsFor(page).map(item=>byId.get(item.id)||item));
}
function recordUndo(action) {
  undo.push(action);
  if (undo.length>80) undo.shift();
  redo=[];
  refreshTools();
}
function applyErasure(byPage) {
  if (!book || loading || historyBusy) return;
  const erasures=[];
  for (const [page,ids] of byPage) {
    const current=itemsFor(page);
    if (!current) continue;
    const removed=[];
    const remaining=current.filter((item,index)=>{
      if (!ids.has(item.id)) return true;
      removed.push({item,index});
      return false;
    });
    if (!removed.length) continue;
    erasures.push({page,removed});
    updatePageItems(page,remaining,removed.some(({item})=>item.type==='note'));
  }
  if (erasures.length) recordUndo({erasures});
}
async function applyEraseHistory(action,reverse,id,currentSource) {
  const stored=await Promise.all(action.erasures.map(({page})=>itemsFor(page) ?? loadMarks(id,page)));
  if (source!==currentSource) return false;
  action.erasures.forEach(({page,removed},i)=>{
    const current=itemsFor(page) ?? stored[i];
    const ids=new Set(removed.map(entry=>entry.item.id));
    const next=current.filter(item=>!ids.has(item.id));
    if (reverse) for (const {item,index} of removed) next.splice(index,0,item);
    updatePageItems(page,next,removed.some(({item})=>item.type==='note'));
  });
  return true;
}
async function historyAction(reverse) {
  const from=reverse?undo:redo, to=reverse?redo:undo;
  if (!book || loading || historyBusy || !from.length) return;
  lassoCancel();
  const action=from.pop(), id=book.id;
  if (action.erasures) {
    const currentSource=source;
    historyBusy=true;
    refreshTools();
    try {
      if (await applyEraseHistory(action,reverse,id,currentSource)) to.push(action);
    } catch (_error) {
      if (source===currentSource) {
        from.push(action);
        alertUser('書き込みを読み込めませんでした。');
      }
    } finally {
      historyBusy=false;
      refreshTools();
    }
    return;
  }
  if (view.page!==action.page && !itemsFor(action.page)) {
    view={...newView(view.tracker,action.page,view.rotation),tracker:copy(view.tracker)};
    queuePosition(true,0);
    await displayPage();
  }
  if (book?.id!==id || !itemsFor(action.page)) {
    if (book?.id===id) from.push(action);
    refreshTools();
    return;
  }
  if (action.beforeGroup) replaceLassoItems(action.page,reverse?action.beforeGroup:action.afterGroup);
  else editPage(reverse?action.after:action.before,reverse?action.before:action.after,action.index,action.page);
  to.push(action);
  refreshTools();
}

function showDialog({title,body='',ok='閉じる',cancel='閉じる',onAction=null,onDismiss=null}) {
  if ($('dialog').open) return false;
  priorFocus=document.activeElement;
  dialogAction=onAction;
  dialogDismiss=onDismiss;
  $('dialog-title').textContent=title;
  $('dialog-body').textContent=body;
  $('dialog-body').hidden=!body;
  $('dialog-ok').textContent=ok;
  $('dialog-cancel').hidden=!onAction && !onDismiss;
  $('dialog-cancel').textContent=cancel;
  $('dialog').showModal();
  $('dialog-ok').focus();
  return true;
}
function closeDialog(result='dismiss') {
  if (!$('dialog').open) return;
  const dismiss=dialogDismiss, focus=priorFocus;
  dialogAction=dialogDismiss=priorFocus=null;
  $('dialog').close(result);
  if (result==='dismiss') dismiss?.();
  if (focus?.isConnected) focus.focus({preventScroll:true});
}
$('dialog-form').onsubmit=event=>{
  event.preventDefault();
  if (!dialogAction) closeDialog('done');
  else dialogAction();
};
$('dialog-cancel').onclick=()=>closeDialog();
$('dialog').addEventListener('cancel',event=>{ event.preventDefault(); closeDialog(); });
async function askPassword(retry) {
  return new Promise(resolve=>{
    const field=document.createElement('input');
    field.type='password';
    field.autocomplete='off';
    field.setAttribute('aria-label','パスワード');
    field.style.cssText='width:100%;padding:10px;border:1px solid #9bb8b5;border-radius:8px;margin-top:10px;font-size:1rem';
    const opened=showDialog({
      title:'PDFのパスワード',body:retry?'パスワードを確認してください。':'このPDFにはパスワードが必要です。',
      ok:'開く',cancel:'中止',
      onAction:()=>{
        if (!field.value) { field.focus(); return; }
        const value=field.value;
        field.remove();
        closeDialog('done');
        resolve(value);
      },
      onDismiss:()=>{ field.remove(); resolve(null); }
    });
    if (!opened) { resolve(null); return; }
    $('dialog-body').after(field);
    field.focus();
  });
}
function noteCamera(page) {
  if (renderer.stack) return renderer.stackRows().find(row=>row.number===page)?.cam;
  return page===view.page ? renderer.cam : null;
}
function scheduleNoteCaret() {
  if (noteCaretFrame) return;
  noteCaretFrame=requestAnimationFrame(()=>{
    noteCaretFrame=0;
    const input=$('note-text'), box=$('note-box'), caret=$('note-caret');
    const show=noteDraft?.direction==='vertical' && document.activeElement===input &&
      !input.readOnly && !noteComposing && input.selectionStart===input.selectionEnd;
    noteCaretLayout.hidden=!show;
    caret.hidden=true;
    box.removeAttribute('data-drawn-caret');
    if (!show) return;
    const position=input.selectionStart;
    beforeNoteCaret.data=input.value.slice(0,position);
    afterNoteCaret.data=input.value.slice(position);
    for (const property of ['fontSize','width','height','transform']) {
      noteCaretLayout.style[property]=input.style[property];
    }
    noteCaretLayout.scrollLeft=input.scrollLeft;
    noteCaretLayout.scrollTop=input.scrollTop;
    const target=noteCaretAnchor.getBoundingClientRect();
    const bounds=box.getBoundingClientRect();
    if (!target.width || target.right<=bounds.left || target.left>=bounds.right ||
        target.top<bounds.top-1 || target.top>bounds.bottom+1) return;
    const length=Math.min(target.width,bounds.width);
    const thickness=Math.max(1.5,length*.1);
    Object.assign(caret.style,{
      left:clamp(target.left-bounds.left,0,bounds.width-length)+'px',
      top:clamp(target.top-bounds.top-thickness/2,0,Math.max(0,bounds.height-thickness))+'px',
      width:length+'px',height:thickness+'px',color:input.style.color
    });
    caret.hidden=false;
    box.setAttribute('data-drawn-caret','');
  });
}
function refreshNoteStyle(cam=noteCamera(noteDraft.page)) {
  if (!cam) return;
  const stage=$('stage').getBoundingClientRect();
  const viewport=window.visualViewport;
  const visibleTop=viewport ? Math.max(0,viewport.offsetTop-stage.top) : 0;
  const visibleBottom=viewport ? Math.min(stage.height,viewport.offsetTop+viewport.height-stage.top) : stage.height;
  const [anchorX,y]=onScreen(noteDraft.at,view.rotation,cam);
  const vertical=noteDraft.direction==='vertical';
  const pixels=notePixels(noteDraft.size,cam);
  const input=$('note-text'), box=$('note-box'), toolbar=$('note-tools');
  const gap=toolbar.offsetHeight+6;
  const lineHeight=pixels*1.25;
  const clipped=visibleTop>1 || visibleBottom<stage.height-1;
  const heightForText=vertical && !clipped ? stage.height : visibleBottom-visibleTop-gap;
  const visibleHeight=Math.max(lineHeight,heightForText-16);
  const visibleWidth=Math.max(lineHeight,stage.width-18);
  const extent=vertical ? stage.height : stage.width;
  const remaining=vertical ? cam.y+cam.h-y : cam.x+cam.w-anchorX;
  const natural=noteInlineSize(noteDraft.length,pixels,remaining,Math.min(cam.w,cam.h),extent,noteDraft.autoFit);
  const resizeLimit=noteDraft.autoFit ? Math.max(pixels,remaining) : vertical ? visibleHeight : visibleWidth;
  const inlineSize=noteDraft.autoFit && noteDraft.length===null
    ? growingNoteInlineSize(input,vertical,pixels,natural)
    : noteDraft.autoFit ? natural : Math.min(natural,resizeLimit);
  noteDraft.displayLength=inlineSize;
  noteDraft.resizeLimit=resizeLimit;
  box.toggleAttribute('data-vertical',vertical);
  const measure=$('note-measure');
  measure.hidden=!vertical;
  const scroll=input.scrollTop;
  input.style.color=$('note-color').value;
  const blockSize=sizeNoteText(input,vertical,pixels,inlineSize,vertical ? visibleWidth : visibleHeight,
    vertical ? measure : input);
  if (!vertical) input.scrollTop=scroll;
  const width=vertical ? blockSize : inlineSize;
  const height=vertical ? inlineSize : blockSize;
  const x=vertical ? anchorX-width : anchorX;
  $('note-size').setAttribute('aria-valuetext',Math.round(pixels)+'ピクセル');
  const grip=vertical ? 9 : 0;
  const placeAbove=y+height+grip+gap>visibleBottom-4 &&
    y-visibleTop>=visibleBottom-(y+height+grip);
  const offset=noteDrag?.offset || noteDraft.dragOffset || (clipped
    ? noteSheetOffset(x,y,width+(vertical ? 0 : 9),height+grip,stage.width,
      visibleTop+(placeAbove ? gap : 0),visibleBottom-(placeAbove ? 0 : gap))
    : [0,0]);
  noteDraft.offset=offset;
  $('note-sheet').style.transform=offset.some(Boolean) ? 'translate('+offset[0]+'px,'+offset[1]+'px)' : '';
  const left=x+offset[0], top=y+offset[1];
  Object.assign(box.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
  const toolsHeight=toolbar.offsetHeight;
  const above=top-toolsHeight-6;
  const below=top+height+grip+6;
  const toolLeft=vertical ? anchorX+offset[0]-toolbar.offsetWidth : left;
  const [fixedLeft,fixedTop]=noteDraft.sizeDrag?.position || [];
  toolbar.style.left=(fixedLeft ?? clamp(toolLeft,4,Math.max(4,stage.width-toolbar.offsetWidth-4)))+'px';
  toolbar.style.top=(fixedTop ?? clamp(below+toolsHeight<=visibleBottom-4 ||
    (above<visibleTop+4 && !placeAbove) ? below : above,
    visibleTop+4,Math.max(visibleTop+4,visibleBottom-toolsHeight-4)))+'px';
  scheduleNoteCaret();
}
const noteDirectionButtons=all('[data-note-direction]');
function refreshNoteDirection() {
  const vertical=noteDraft.direction==='vertical';
  for (const button of noteDirectionButtons) {
    button.setAttribute('aria-pressed',String(button.dataset.noteDirection===noteDraft.directionMode));
  }
  $('note-resize').setAttribute('aria-label',vertical ? 'メモの高さを調整' : 'メモの幅を調整');
  refreshNoteStyle();
}
function setNoteEditing(editing) {
  $('note-layer').inert=editing;
  $('note-editor').hidden=!editing;
}
function openNote(id,at,page=view?.page) {
  if (!book || loading || hasModal()) return;
  const current=itemsFor(page);
  if (!current) return;
  const existing=id ? current.find(item=>item.id===id && item.type==='note') : null;
  if (!existing && (!at || id)) return;
  const draft={existing,page,at:existing?.at || boundPoint(at),
    size:noteSize(existing ? existing.size : noteModes.size==='fixed' ? preferredNoteSize : undefined),
    direction:existing ? noteDirection(existing.direction) : preferredNoteDirection,
    directionMode:existing ? existing.directionMode || noteDirection(existing.direction) : preferredNoteDirectionMode,
    autoFit:existing ? Boolean(existing.autoFit) : true,
    length:noteLength(existing?.length),modes:{...noteModes}};
  noteDraft=draft;
  clearTimeout(seekTimer);
  refreshPageControls();
  $('seek-value').hidden=true;
  toggleSettings(false);
  toggleInk(false);
  $('note-text').value=existing?.text || '';
  $('note-text').readOnly=Boolean(existing);
  $('note-box').toggleAttribute('data-move-surface',Boolean(existing));
  $('note-size').value=draft.size;
  $('note-color').value=existing ? noteColor(existing.color) : preferredNoteColor;
  if (!existing && noteModes.color==='auto') $('note-color').value=automaticNoteColor(draft);
  $('note-settings').hidden=true;
  $('note-settings-toggle').setAttribute('aria-expanded','false');
  updateNoteSettings();
  $('note-delete').hidden=!existing;
  setNoteEditing(true);
  refreshNoteDirection();
  (existing ? $('note-drag') : $('note-text')).focus({preventScroll:true});
  renderer.invalidate();
  if (!existing && noteModes.size==='auto') applyAutomaticNoteSize(draft);
  if (!existing && draft.directionMode==='auto') applyAutomaticNoteDirection(draft);
}
async function applyAutomaticNoteDirection(draft) {
  const request={};
  draft.directionRequest=request;
  const rotation=view.rotation, cam=noteCamera(draft.page);
  if (!cam) return;
  try {
    const saved=await db.readReading(book.id,draft.page) ?? await source.readingContent?.(draft.page);
    const lines=saved?.lines || await source.readingLines?.(draft.page) || [];
    const sideways=rotation%180!==0;
    const suggested=nearbyNoteDirection(lines,draft.at,sideways ? cam.h : cam.w,sideways ? cam.w : cam.h,rotation);
    if (noteDraft!==draft || draft.directionMode!=='auto' || draft.directionRequest!==request || !suggested || noteComposing || noteDrag) return;
    draft.direction=preferredNoteDirection=suggested;
    try { localStorage.setItem(noteDirectionKey,suggested); } catch (_) {}
    refreshNoteDirection();
  } catch (_) { /* Retain the last direction when text geometry is unavailable. */ }
}
function automaticNoteColor(draft) {
  const surface=renderer.stack ? renderer.stack.pages.get(draft.page)?.base : renderer.base;
  if (!surface) return noteColor();
  const {canvas}=surface;
  const [x,y]=turned(draft.at,view.rotation);
  const left=clamp(Math.floor(x*canvas.width)-4,0,Math.max(0,canvas.width-9));
  const top=clamp(Math.floor(y*canvas.height)-4,0,Math.max(0,canvas.height-9));
  const {data}=canvas.getContext('2d').getImageData(left,top,Math.min(9,canvas.width),Math.min(9,canvas.height));
  const luminances=[];
  for (let i=0;i<data.length;i+=4) luminances.push(.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]);
  luminances.sort((a,b)=>a-b);
  return luminances[Math.floor(luminances.length/2)]<128 ? '#ffffff' : noteColor();
}
async function applyAutomaticNoteSize(draft) {
  const request={};
  draft.sizeRequest=request;
  const suggested=await source.noteSizeAt?.(draft.page,draft.at).catch(()=>undefined);
  if (noteDraft!==draft || draft.modes.size!=='auto' || draft.sizeRequest!==request) return;
  draft.size=noteSize(suggested);
  $('note-size').value=draft.size;
  refreshNoteStyle();
}
function updateNoteSettings() {
  for (const kind of ['size','color']) {
    const mode=noteDraft.modes[kind];
    $(`note-${kind}`).hidden=mode!=='fixed';
    for (const button of all(`[data-note-${kind}-mode]`)) {
      button.setAttribute('aria-pressed',String(button.dataset[kind==='size' ? 'noteSizeMode' : 'noteColorMode']===mode));
    }
  }
}
$('note-settings-toggle').onclick=()=>{
  const settings=$('note-settings');
  settings.hidden=!settings.hidden;
  $('note-settings-toggle').setAttribute('aria-expanded',String(!settings.hidden));
  refreshNoteStyle();
};
for (const kind of ['size','color']) for (const button of all(`[data-note-${kind}-mode]`)) {
  button.onclick=()=>{
    const mode=button.getAttribute(`data-note-${kind}-mode`);
    if (noteDraft.modes[kind]===mode) return;
    noteModes[kind]=noteDraft.modes[kind]=mode;
    try { localStorage.setItem(noteModeKey(kind),mode); }
    catch (_error) { /* Keep the preference for this session. */ }
    if (kind==='size' && mode==='auto') applyAutomaticNoteSize(noteDraft);
    else if (kind==='size') {
      preferredNoteSize ??= noteDraft.size;
      $('note-size').value=noteDraft.size=preferredNoteSize;
      try { localStorage.setItem(noteSizeKey,preferredNoteSize); }
      catch (_error) { /* Keep the preference for this session. */ }
    } else $('note-color').value=mode==='auto' ? automaticNoteColor(noteDraft) : preferredNoteColor;
    updateNoteSettings();
    refreshNoteStyle();
  };
}
let pendingNoteAction=null, committingNote=false;
let noteBackgroundTap=null;
function closeNote() {
  pendingNoteAction=null;
  noteBackgroundTap=null;
  noteDrag=null;
  noteDraft=null;
  noteComposing=false;
  $('note-sheet').style.transform='';
  setNoteEditing(false);
  document.querySelector('[data-mode].mode[aria-pressed="true"]')?.focus({preventScroll:true});
  scheduleNoteCaret();
  renderer.invalidate();
}
async function finishNote(action) {
  if (!noteDraft || committingNote) return;
  if (noteComposing) { pendingNoteAction ??= action; return; }
  pendingNoteAction=null;
  const text=$('note-text').value;
  const {existing,page,at,size,direction,length,autoFit,directionMode}=noteDraft;
  const color=$('note-color').value;
  const same=existing?.text===text && noteSize(existing.size)===size && noteColor(existing.color)===color &&
      noteDirection(existing.direction)===direction && noteLength(existing.length)===length &&
      existing.at.every((n,i)=>n===at[i]) && (existing.directionMode||noteDirection(existing.direction))===directionMode;
  if (text.trim() && !same) {
    committingNote=true;
    $('note-editor').inert=true;
    try {
      await flush();
      const next=itemsFor(page).slice();
      const index=existing ? next.findIndex(item=>item.id===existing.id) : next.length;
      if (index<0) throw new Error('メモを保存できませんでした。');
      const after={type:'note',id:existing?.id||uid(),at,text,size,color,direction,length,autoFit,directionMode};
      next.splice(index,existing ? 1 : 0,after);
      await db.saveMarks(book.id,page,next);
      failed.delete('marks/'+book.id+'/'+page);
      updatePageItems(page,next,true,false);
      recordUndo({page,before:existing,after,index});
    } catch (error) {
      notify(db.storageMessage(error));
      refreshPageControls();
      return;
    } finally { committingNote=false; $('note-editor').inert=false; }
  }
  closeNote();
  action();
}
const noteActionControl=target=>target.closest('.tools button,.reader-foot button,.reader-foot summary,#page-rail button,#rail-shade');
document.addEventListener('pointerdown',event=>{
  if (noteDraft && event.target===renderer.canvas && event.button===0) {
    noteBackgroundTap={id:event.pointerId,x:event.clientX,y:event.clientY};
    event.preventDefault();
    return;
  }
  if (noteDraft && (noteActionControl(event.target) || event.target.closest('#note-editor [type="submit"]'))) event.preventDefault();
},true);
document.addEventListener('pointermove',event=>{
  if (noteBackgroundTap?.id===event.pointerId &&
      Math.hypot(event.clientX-noteBackgroundTap.x,event.clientY-noteBackgroundTap.y)>10) noteBackgroundTap=null;
},true);
document.addEventListener('pointercancel',event=>{
  if (noteBackgroundTap?.id===event.pointerId) noteBackgroundTap=null;
},true);
document.addEventListener('pointerup',event=>{
  if (noteBackgroundTap?.id!==event.pointerId) return;
  noteBackgroundTap=null;
  if (noteDraft && event.target===renderer.canvas) {
    event.preventDefault();
    finishNote(()=>{});
  }
},true);
document.addEventListener('click',event=>{
  const control=noteDraft && noteActionControl(event.target);
  if (!control) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  finishNote(()=>{ control.focus({preventScroll:true}); control.click(); });
},true);
$('note-editor').onsubmit=event=>{
  event.preventDefault();
  finishNote(()=>{});
};
for (const button of noteDirectionButtons) {
  button.onpointerdown=event=>{
    if (document.activeElement===$('note-text')) event.preventDefault();
  };
  button.onclick=()=>{
    const direction=button.dataset.noteDirection;
    if (!noteDraft || noteDrag || noteDraft.directionMode===direction) return;
    noteDraft.directionMode=preferredNoteDirectionMode=direction;
    if (direction!=='auto') noteDraft.direction=preferredNoteDirection=direction;
    try { localStorage.setItem(noteDirectionKey,preferredNoteDirection); localStorage.setItem(noteDirectionKey+'-mode',direction); }
    catch (_error) { /* Keep the preference for this session. */ }
    refreshNoteDirection();
    if (direction==='auto') applyAutomaticNoteDirection(noteDraft);
  };
}
$('note-size').oninput=event=>{
  preferredNoteSize=noteDraft.size=noteSize(Number(event.target.value));
  try { localStorage.setItem(noteSizeKey,preferredNoteSize); }
  catch (_error) { /* Keep the preference for this session. */ }
  refreshNoteStyle();
};
$('note-size').addEventListener('pointerdown',event=>{
  if (noteDraft?.direction!=='vertical') return;
  const toolbar=$('note-tools');
  noteDraft.sizeDrag={id:event.pointerId,position:[toolbar.offsetLeft,toolbar.offsetTop]};
});
for (const event of ['pointerup','pointercancel']) document.addEventListener(event,action=>{
  if (noteDraft?.sizeDrag?.id!==action.pointerId) return;
  noteDraft.sizeDrag=null;
  refreshNoteStyle();
});
$('note-color').oninput=$('note-color').onchange=event=>{
  if (!noteDraft) return;
  const color=noteColor(event.target.value);
  if (color!==preferredNoteColor) {
    preferredNoteColor=color;
    try { localStorage.setItem(noteColorKey,color); }
    catch (_error) { /* Keep the preference for this session. */ }
  }
  refreshNoteStyle();
};
function enableNoteText() {
  $('note-text').readOnly=false;
  $('note-box').removeAttribute('data-move-surface');
}
$('note-text').onfocus=()=>{ enableNoteText(); scheduleNoteCaret(); };
$('note-text').onblur=scheduleNoteCaret;
$('note-text').onselect=scheduleNoteCaret;
$('note-text').onscroll=scheduleNoteCaret;
$('note-text').onkeyup=scheduleNoteCaret;
$('note-text').addEventListener('compositionstart',()=>{ noteComposing=true; scheduleNoteCaret(); });
$('note-text').addEventListener('compositionend',()=>{
  noteComposing=false;
  scheduleNoteCaret();
  const action=pendingNoteAction;
  if (action) setTimeout(()=>{ if (pendingNoteAction===action) finishNote(action); },0);
});
$('note-text').oninput=()=>refreshNoteStyle();
$('note-delete').onclick=()=>{
  const {existing,page}=noteDraft;
  closeNote();
  if (existing) applyEdit(existing,null,page);
};
for (const event of ['resize','scroll']) window.visualViewport?.addEventListener(event,()=>{
  if (noteDraft) {
    noteDraft.dragOffset=null;
    refreshNoteStyle();
  }
});

function wireNoteDrag(control,resize,toolbar=false) {
  let moved=false;
  const adjust=(start,dx,dy)=>{
    if (resize) {
      const delta=noteDraft.direction==='vertical' ? dy : dx;
      const change=Math.min(delta,start.resizeLimit-start.displayLength);
      noteDraft.length=change ? resizeNoteLength(start.displayLength,change,Math.min(start.cam.w,start.cam.h)) : start.length;
    } else {
      noteDraft.at=dx||dy ? moveNote(start.at,start.rotation,start.cam,dx,dy) : start.at;
    }
    refreshNoteStyle(start.cam);
  };
  control.onpointerdown=event=>{
    if (!noteDraft || noteDrag || event.button!==0) return;
    const cam=noteCamera(noteDraft.page);
    if (!cam) return;
    event.preventDefault();
    moved=false;
    const capture=toolbar ? event.target.closest('button') || control : control;
    capture.setPointerCapture(event.pointerId);
    noteDrag={...noteDraft,id:event.pointerId,control,x:event.clientX,y:event.clientY,cam,rotation:view.rotation};
  };
  control.onpointermove=event=>{
    if (event.pointerId!==noteDrag?.id || noteDrag.control!==control) return;
    const dx=event.clientX-noteDrag.x, dy=event.clientY-noteDrag.y;
    if (!resize && !moved && Math.hypot(dx,dy)<(toolbar ? 7 : 3)) return;
    moved=true;
    adjust(noteDrag,dx,dy);
  };
  control.onpointerup=control.onpointercancel=control.onlostpointercapture=event=>{
    if (event.pointerId!==noteDrag?.id || noteDrag.control!==control) return;
    const released=event.type==='pointerup';
    if (released) {
      control.onpointermove(event);
      if (!resize && moved) noteDraft.dragOffset=noteDrag.offset;
    }
    else {
      noteDraft.at=noteDrag.at;
      noteDraft.length=noteDrag.length;
    }
    noteDrag=null;
    refreshNoteStyle();
    if (!resize && !toolbar && released && !moved) {
      enableNoteText();
      $('note-text').focus({preventScroll:true});
    }
  };
  control.onkeydown=event=>{
    if (toolbar) return;
    const step=event.shiftKey ? 10 : 2;
    const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[event.key];
    if (!delta || !noteDraft || noteDrag) return;
    const cam=noteCamera(noteDraft.page);
    if (!cam) return;
    event.preventDefault();
    adjust({...noteDraft,cam,rotation:view.rotation},...delta);
  };
  if (toolbar) control.addEventListener('click',event=>{
    if (moved && event.detail!==0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      moved=false;
    }
  },true);
  else if (!resize) control.onclick=event=>{
    if (event.detail===0) {
      enableNoteText();
      $('note-text').focus({preventScroll:true});
    }
  };
}
wireNoteDrag($('note-drag'),false);
wireNoteDrag($('note-resize'),true);
wireNoteDrag(document.querySelector('.note-tool-row'),false,true);

function notesOverrides(id) {
  const pages=new Map();
  const prefix='marks/'+id+'/';
  for (const entry of [...failed.values(),activeWrite,...pending.values()]) {
    if (entry?.key.startsWith(prefix)) {
      pages.set(Number(entry.key.slice(prefix.length)),entry.value);
    }
  }
  if (!loading && renderer.base && itemsFor()) pages.set(view.page,itemsFor());
  return pages;
}

async function loadRailNotePages() {
  if (!book || railNoteScan) return;
  const id=book.id;
  const scan={changes:new Map()};
  railNoteScan=scan;
  for (const [page,marks] of notesOverrides(id)) {
    scan.changes.set(page,marks.some(item=>item.type==='note'));
  }
  try {
    const pages=await db.readNotePages(id);
    if (railNoteScan!==scan) return;
    for (const [page,present] of scan.changes) {
      if (present) pages.add(page);
      else pages.delete(page);
    }
    scan.changes=null;
    rail.setNotePages(pages);
  } catch (_error) {
    if (railNoteScan!==scan) return;
    railNoteScan=null;
    if (rail.open) notify('メモの印を読み込めませんでした。');
  }
}

async function openNotesList() {
  if (!book || hasModal()) return;
  cancelGesture();
  const {id,name}=book;
  const request=++notesRequest;
  const local=notesOverrides(id);
  notesSnapshot=null;
  $('notes-book').textContent=name;
  $('notes-status').textContent='読み込み中…';
  $('notes-list').replaceChildren();
  $('notes-save').disabled=$('notes-print-button').disabled=true;
  $('notes-dialog').showModal();
  const stillOpen=()=>notesRequest===request && $('notes-dialog').open && book?.id===id;
  try {
    const byPage=await db.readBookNotes(id);
    if (!stillOpen()) return;
    for (const [page,notes] of local) byPage.set(page,notes);
    const rows=noteRows(byPage);
    notesSnapshot={name,rows};
    $('notes-status').textContent=rows.length ? '' : 'この本にメモはありません。';
    $('notes-save').disabled=$('notes-print-button').disabled=!rows.length;
    const content=document.createDocumentFragment();
    for (const note of rows) {
      const row=document.createElement('li');
      const header=document.createElement('div');
      header.className='note-row-head';
      const label=document.createElement('strong');
      label.textContent=note.page+'ページ';
      const go=document.createElement('button');
      go.type='button';
      go.className='button';
      go.textContent='本文へ';
      go.setAttribute('aria-label',note.page+'ページのメモの位置へ');
      go.onclick=()=>jumpToNote(note);
      header.append(label,go);
      const text=document.createElement('p');
      text.textContent=note.text;
      row.append(header,text);
      content.append(row);
    }
    $('notes-list').append(content);
  } catch (_error) {
    if (stillOpen()) $('notes-status').textContent='メモを読み込めませんでした。';
  }
}

function jumpToNote(note) {
  $('notes-dialog').close();
  if (railOverlay()) toggleRail(false);
  if (mode==='mark' || mode==='erase') setMode('track');
  toggleSettings(false);
  highlightedNote=note.id;
  clearTimeout(highlightTimer);
  highlightTimer=null;
  const next={...copy(view),page:note.page,center:boundPoint(note.at)};
  goTo(note.page,next,note.at);
}

$('notes-open').onclick=openNotesList;
$('notes-close').onclick=()=>$('notes-dialog').close();
$('notes-dialog').addEventListener('close',()=>{
  if ($('notes-dialog').open) return;
  ++notesRequest;
  notesSnapshot=null;
  document.documentElement.classList.remove('print-notes');
  $('notes-print').replaceChildren();
  $('notes-print').hidden=true;
});
$('notes-save').onclick=()=>{
  if (notesSnapshot?.rows.length) saveTextNotes(notesSnapshot.name,notesSnapshot.rows);
};
$('notes-print-button').onclick=()=>{
  if (!notesSnapshot?.rows.length) return;
  const print=$('notes-print');
  paintPrintNotes(print,notesSnapshot.name,notesSnapshot.rows);
  print.hidden=false;
  document.documentElement.classList.add('print-notes');
  window.print();
};

let folders=[], activeFolder=null, folderBusy=false;
function folderAvailable() { return !opening && !importing && !deleting && !folderBusy; }
function shelfButton(symbol,label,action,danger=false) {
  const button=document.createElement('button');
  button.type='button';
  button.className='button'+(danger?' danger':'');
  button.innerHTML=icon(symbol);
  button.title=label;
  button.setAttribute('aria-label',label);
  button.onclick=action;
  return button;
}
function renderShelf() {
  const folder=folders.find(item=>item.id===activeFolder);
  if (!folder) activeFolder=null;
  const sorted=books.filter(item=>(item.folderId||null)===activeFolder ||
    (!activeFolder && !folders.some(folder=>folder.id===item.folderId))).sort((a,b)=>b.updated-a.updated);
  $('shelf-title').textContent=folder?.name || '本棚';
  $('shelf-empty-title').textContent=folder ? 'フォルダは空です' : '本棚は空です';
  $('folder-back').hidden=!folder;
  $('folder-add').hidden=Boolean(folder);
  $('empty').hidden=sorted.length>0 || (!folder && folders.length>0);
  $('books').replaceChildren();
  if (!folder) for (const item of [...folders].sort((a,b)=>a.name.localeCompare(b.name,'ja'))) {
    const row=document.createElement('li');
    row.className='book folder-row';
    const open=document.createElement('button');
    open.type='button';
    open.className='book-open';
    const art=document.createElement('span');
    art.className='book-art folder-art';
    art.innerHTML=icon('folder');
    const detail=document.createElement('span');
    detail.className='book-detail';
    const title=document.createElement('strong');
    title.textContent=item.name;
    const count=document.createElement('small');
    count.textContent=books.filter(book=>book.folderId===item.id).length+'冊';
    detail.append(title,count);
    open.append(art,detail);
    open.onclick=()=>{ if (folderAvailable()) { activeFolder=item.id; renderShelf(); } };
    row.append(open,shelfButton('edit',item.name+'の名前を変更',()=>openFolderDialog('rename',item)),
      shelfButton('trash',item.name+'を削除',()=>confirmFolderDelete(item),true));
    $('books').append(row);
  }
  for (const item of sorted) {
    const row=document.createElement('li');
    row.className='book';
    row.dataset.bookId=item.id;
    const open=document.createElement('button');
    open.type='button';
    open.className='book-open';
    const art=document.createElement('span');
    art.className='book-art';
    art.innerHTML=icon('file');
    art.append(item.kind==='jpeg'?'JPEG':item.kind.toUpperCase());
    const detail=document.createElement('span');
    detail.className='book-detail';
    const title=document.createElement('strong');
    title.textContent=item.name;
    title.title=item.name;
    const pages=document.createElement('small');
    pages.textContent=item.last.page+' / '+item.count+' ページ'+(item.bookmark ? '　·　しおりあり':'');
    detail.append(title,pages);
    open.append(art,detail);
    open.onclick=()=>openBook(item.id);
    const rename=document.createElement('button');
    rename.type='button';
    rename.className='button book-rename';
    rename.innerHTML=icon('edit');
    rename.setAttribute('aria-label',item.name+'のタイトルを変更');
    rename.setAttribute('aria-haspopup','dialog');
    rename.title='タイトルを変更';
    rename.onclick=()=>editBookTitle(item);
    const remove=document.createElement('button');
    remove.className='button danger';
    remove.innerHTML=icon('trash');
    remove.setAttribute('aria-label',item.name+'を本棚から削除');
    remove.title='本棚から削除';
    remove.onclick=()=>confirmDelete(item);
    const move=shelfButton('folder-move',item.name+'を移動',()=>openFolderDialog('move',item));
    row.append(open,move,rename,remove);
    $('books').append(row);
  }
}
const folderDialog=$('folder-dialog');
let folderTask=null;
function openFolderDialog(kind,item=null) {
  if (!folderAvailable() || folderDialog.open) return;
  folderTask={kind,item};
  const moving=kind==='move';
  $('folder-dialog-title').textContent=moving ? '本を移動' : kind==='rename' ? 'フォルダ名を変更' : 'フォルダを作成';
  $('folder-name-row').hidden=moving;
  $('folder-name').required=!moving;
  $('folder-name').value=kind==='rename' ? item.name : '';
  $('folder-target-row').hidden=!moving;
  $('folder-target').replaceChildren(new Option('本棚',''),...folders.map(folder=>new Option(folder.name,folder.id)));
  $('folder-target').value=item?.folderId || '';
  $('folder-error').hidden=true;
  $('folder-save').textContent=moving ? '移動' : '保存';
  folderDialog.showModal();
  (moving ? $('folder-target') : $('folder-name')).focus();
}
$('folder-add').onclick=()=>openFolderDialog('add');
$('folder-back').onclick=()=>{ if (folderAvailable()) { activeFolder=null; renderShelf(); } };
$('folder-cancel').onclick=()=>folderDialog.close();
folderDialog.addEventListener('cancel',event=>{ if (folderBusy) event.preventDefault(); });
$('folder-form').onsubmit=async event=>{
  event.preventDefault();
  if (!folderTask || !folderAvailable()) return;
  const {kind,item}=folderTask, name=$('folder-name').value.trim();
  if (kind!=='move' && !name) { $('folder-name').focus(); return; }
  folderBusy=true;
  $('folder-save').disabled=$('folder-cancel').disabled=true;
  try {
    if (kind==='move') await db.moveBook(item.id,$('folder-target').value||null);
    else await db.saveFolder({id:item?.id||uid(),name});
    [books,folders]=await Promise.all([db.listBooks(),db.listFolders()]);
    folderDialog.close();
    renderShelf();
  } catch (error) {
    $('folder-error').textContent=db.storageMessage(error);
    $('folder-error').hidden=false;
  } finally {
    folderBusy=false;
    $('folder-save').disabled=$('folder-cancel').disabled=false;
  }
};
function confirmFolderDelete(folder) {
  if (!folderAvailable()) return;
  showDialog({title:'フォルダを削除',body:folder.name+'\n中の本は本棚へ戻ります。',ok:'削除',cancel:'キャンセル',
    onAction:async()=>{
      if (folderBusy) return;
      folderBusy=true;
      closeDialog('done');
      try {
        await db.deleteFolder(folder.id);
        [books,folders]=await Promise.all([db.listBooks(),db.listFolders()]);
        renderShelf();
      } catch (error) { alertUser(db.storageMessage(error)); }
      finally { folderBusy=false; }
    }});
}
const renameDialog=$('rename-book'), renameField=$('rename-book-name');
const renameSave=$('rename-book-save'), renameCancel=$('rename-book-cancel'), renameError=$('rename-book-error');
let renameTarget=null;
function editBookTitle(item) {
  if (!folderAvailable() || renameDialog.open) return;
  renameTarget=item;
  renameField.value=item.name;
  renameField.setCustomValidity('');
  renameError.hidden=true;
  renameDialog.showModal();
  renameField.select();
}
renameCancel.onclick=()=>renameDialog.close();
renameDialog.addEventListener('cancel',event=>{ if (renameSave.disabled) event.preventDefault(); });
renameField.oninput=()=>renameField.setCustomValidity('');
$('rename-book-form').onsubmit=async event=>{
  event.preventDefault();
  if (!renameTarget || renameSave.disabled) return;
  const {id,name:previous}=renameTarget;
  const name=renameField.value.trim();
  if (!name) {
    renameField.setCustomValidity('本のタイトルを入力してください。');
    renameField.reportValidity();
    return;
  }
  if (previous===name) { renameDialog.close(); return; }
  renameSave.disabled=renameCancel.disabled=renameField.disabled=true;
  renameError.hidden=true;
  try {
    const changed=await db.renameBook(id,name);
    books=changed ? books.map(item=>item.id===id ? {...item,name} : item) : books.filter(item=>item.id!==id);
    renameDialog.close();
    renderShelf();
    const row=all('.book').find(node=>node.dataset.bookId===id);
    (row?.querySelector('.book-rename') || $('add')).focus({preventScroll:true});
    notify(changed ? 'タイトルを変更しました' : '本棚にこの本がありません');
  } catch (error) {
    renameError.textContent=db.storageMessage(error);
    renameError.hidden=false;
  } finally {
    renameSave.disabled=renameCancel.disabled=renameField.disabled=false;
  }
};
async function openBook(id) {
  if (!folderAvailable() || source) return;
  const item=books.find(candidate=>candidate.id===id);
  if (!item) return;
  opening=true;
  notify('本を開いています…');
  try {
    const blob=await db.original(id);
    if (!blob) throw new Error('原本が見つかりません。本を追加し直してください。');
    source=await openSource(blob,item.kind,askPassword);
    rail.setSource(source);
    book=item;
    view=copy(item.last);
    mode='track';
    undo=[];
    redo=[];
    $('library').hidden=true;
    $('reader').hidden=false;
    $('toast').hidden=true;
    queuePosition(true,0);
    await displayPage();
  } catch (error) {
    if (error.name!=='AbortError') alertUser(error.message || '本を開けませんでした。');
  } finally { opening=false; }
}
async function closeBook() {
  if (!source) return;
  clearTimeout(seekTimer);
  $('seek-value').hidden=true;
  const current=source;
  queuePosition(false,0);
  ++pageToken;
  cancelGesture();
  reading.reset();
  reading.visible(false);
  for (const menu of all('.action-menu[open]')) closeToolMenu(menu);
  const idle=renderer.clear();
  clearTimeout(highlightTimer);
  highlightedNote=highlightTimer=null;
  toggleRail(false);
  railNoteScan=null;
  rail.setSource(null);
  source=book=view=null;
  items=[];
  toggleSettings(false);
  togglePhotoActions(false);
  $('reader').hidden=true;
  $('library').hidden=false;
  renderShelf();
  try { await idle; await current.close(); }
  catch (_error) { /* The previous worker may already have closed. */ }
  $('add').focus({preventScroll:true});
}
function confirmDelete(item) {
  if (!folderAvailable()) return;
  showDialog({
    title:'本棚から削除',body:item.name+'\nこの本のしおりと書き込みも削除します。',ok:'削除',cancel:'キャンセル',
    onAction:async()=>{
      deleting=true;
      closeDialog('done');
      try {
        await flush();
        await db.deleteBook(item.id);
        failed.delete('book/'+item.id);
        for (const key of failed.keys()) {
          if (key.startsWith('marks/'+item.id+'/') || key.startsWith('reading/'+item.id+'/')) failed.delete(key);
        }
        if (alertKind==='save' && !failed.size) { $('alert').hidden=true; alertKind=null; }
        books=books.filter(value=>value.id!==item.id);
        renderShelf();
        notify('本棚から削除しました');
      } catch (error) { alertUser(db.storageMessage(error)); }
      finally { deleting=false; }
    }
  });
}
async function importBooks(files,photoSet=false) {
  if (!files.length || !folderAvailable()) return [];
  const folderId=activeFolder;
  importing=true;
  $('add').disabled=$('capture').disabled=true;
  $('add').lastChild.textContent='読み込み中…';
  navigator.storage?.persist?.().catch(()=>{});
  const errors=[];
  const added=[];
  const inputs=photoSet ? [{files,name:'撮影 '+new Intl.DateTimeFormat('ja',{dateStyle:'short',timeStyle:'short'}).format(new Date())}] : files;
  for (const file of inputs) {
    let candidate;
    try {
      const kind=photoSet ? 'photos' : await fileKind(file);
      if (!photoSet) validateSize(file,kind);
      candidate=await openSource(file,kind,askPassword);
      const count=candidate.count;
      if (!Number.isSafeInteger(count) || count<1) throw new Error('ページのないファイルです。');
      const entry={id:uid(),name:file.name||'名前のない本',kind,count,folderId,
        last:newView(defaults),bookmark:null,updated:Date.now()};
      try { await db.addBook(entry,file); }
      catch (error) { throw new Error(db.storageMessage(error),{cause:error}); }
      books.push(entry);
      added.push(entry);
    } catch (error) {
      if (error.name!=='AbortError') errors.push(file.name+' — '+error.message);
    } finally {
      if (candidate) await candidate.close().catch(()=>{});
    }
  }
  $('add').lastChild.textContent='本を追加';
  $('add').disabled=$('capture').disabled=false;
  importing=false;
  renderShelf();
  if (added.length) notify(added.length+'冊を本棚に追加しました');
  if (errors.length) alertUser(errors.slice(0,3).join('　')+(errors.length>3 ? '　ほか'+(errors.length-3)+'件':''));
  return added;
}

async function openCapturedPhotos(photos) {
  const [entry]=await importBooks(photos,true);
  if (!entry) return;
  await openBook(entry.id);
  if (book?.id!==entry.id) return;
  setMode('read');
  reading.visible(true);
  await reading.load(source,book.id,view.page);
  if (book?.id===entry.id) await reading.recognize(photos.length);
}
$('capture').onclick=async()=>{
  if (!folderAvailable()) return;
  const result=await kikuWorkflow('camera');
  if (result==='pick-photo') $('camera-file').click();
  else if (result==='unavailable') alertUser('撮影画面を開けませんでした。');
  else if (result?.length) await openCapturedPhotos(result);
};
$('camera-file').onchange=async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if (!file || importing || opening || deleting) return;
  const result=await kikuWorkflow('crop',file);
  if (result==='unavailable') alertUser('写真の補正画面を開けませんでした。');
  else if (result?.length) await openCapturedPhotos(result);
};

function palette(id,colors,handler) {
  for (const [name,color] of colors) {
    const button=document.createElement('button');
    button.className='swatch';
    button.dataset.color=color;
    button.title=name;
    button.setAttribute('aria-label',name);
    button.style.setProperty('--swatch',color);
    button.append(document.createElement('span'));
    button.onclick=()=>handler(color);
    $(id).append(button);
  }
}
palette('mark-colors',markerColors,color=>{ inkStyles.marker.color=color; refreshInk(); });
function setPenColor(color) {
  inkStyles.pen.color=color;
  try { localStorage.setItem('yomimemo-plus/pen-color',color); } catch (_) {}
  refreshInk();
}
try {
  const color=localStorage.getItem('yomimemo-plus/pen-color');
  if (/^#[0-9a-f]{6}$/i.test(color)) inkStyles.pen.color=color;
} catch (_) {}
palette('pen-colors',penColors,setPenColor);
$('pen-color').oninput=event=>setPenColor(event.target.value);
palette('tracker-colors',trackerColors,color=>setTracker({color}));
$('files').onchange=event=>{ importBooks([...event.target.files]); event.target.value=''; };
$('add').onclick=()=>{
  if (!folderAvailable()) return;
  navigator.storage?.persist?.().catch(()=>{});
  $('files').click();
};
$('back').onclick=closeBook;
$('fit').onclick=()=>zoom(1);
$('zoom-in').onclick=()=>zoom(view.zoom*1.28);
$('zoom-out').onclick=()=>zoom(Math.max(1,view.zoom/1.28));
$('rotate-page').onclick=rotatePage;
$('prev').onclick=()=>goTo(view.page-1);
$('next').onclick=()=>goTo(view.page+1);
$('swipe-direction').onclick=()=>{
  if (!book || historyBusy) return;
  const next=swipeAxis()==='vertical' ? 'horizontal' : 'vertical';
  cancelGesture();
  book={...book,swipeAxis:next};
  if (next==='horizontal') view={...view,center:boundPoint(view.center)};
  queuePosition(false,0);
  displayPage();
  notify(next==='vertical' ? 'ページ送り：上下' : 'ページ送り：左右');
};
$('rail-toggle').onclick=()=>toggleRail(!rail.open);
$('rail-close').onclick=$('rail-shade').onclick=()=>toggleRail(false,true);
narrowRail.addEventListener('change',syncRailOverlay);
$('jump-open').onclick=()=>{
  if (!book || hasModal()) return;
  cancelGesture();
  const input=$('page-number');
  input.value=String(view.page);
  $('jump-range').textContent='1〜'+book.count+'ページ';
  clearJumpError();
  $('jump-dialog').showModal();
  input.focus();
  input.select();
};
function clearJumpError() {
  $('jump-error').hidden=true;
  $('page-number').removeAttribute('aria-invalid');
}
$('page-number').oninput=clearJumpError;
$('jump-close').onclick=()=>$('jump-dialog').close();
$('page-form').onsubmit=event=>{
  event.preventDefault();
  if (!book) return;
  const input=$('page-number');
  const page=parsePageNumber(input.value,book.count);
  if (page===null) {
    $('jump-error').textContent='1〜'+book.count+'のページ番号を入力してください。';
    $('jump-error').hidden=false;
    input.setAttribute('aria-invalid','true');
    input.focus();
    input.select();
    return;
  }
  $('jump-dialog').close();
  if (railOverlay()) toggleRail(false);
  goTo(page);
};
$('progress').oninput=event=>{
  if (noteDraft) return;
  const n=Number(event.target.value);
  $('progress').setAttribute('aria-valuetext',n+' / '+book.count+' ページ');
  $('seek-value').textContent=n+' / '+book.count;
  $('seek-value').hidden=false;
  clearTimeout(seekTimer);
  seekTimer=setTimeout(()=>{ if (view) goTo(n); $('seek-value').hidden=true; },360);
};
$('progress').onchange=event=>{
  clearTimeout(seekTimer);
  $('seek-value').hidden=true;
  const page=Number(event.target.value);
  if (noteDraft) { finishNote(()=>goTo(page)); return; }
  goTo(page);
};
function closeToolMenu(menu,restoreFocus=false) {
  menu.open=false;
  if (restoreFocus) menu.querySelector('summary').focus({preventScroll:true});
}
const condensedFooter=matchMedia('(max-width:740px)');
const condensedSeek=matchMedia('(max-width:460px)');
const pageMore=$('page-more');
const pageMoreActions=$('page-more-actions');
const footerProgress=document.querySelector('.reader-progress');
const footerSeek=footerProgress.querySelector('.seek');
function syncFooter() {
  const compact=condensedFooter.matches;
  const foldSeek=condensedSeek.matches;
  const focused=document.activeElement;
  const exportButton=$('save-reading-open');
  const direction=$('swipe-direction');
  const menuToggle=pageMore.querySelector('summary');
  if (compact) pageMore.hidden=false;
  if (foldSeek && footerSeek.parentElement!==pageMoreActions) pageMoreActions.prepend(footerSeek);
  if (!foldSeek && footerSeek.parentElement!==footerProgress) footerProgress.prepend(footerSeek);
  footerProgress.hidden=foldSeek;
  if (compact && direction.parentElement!==pageMoreActions) pageMoreActions.append(exportButton,direction);
  if (!compact) {
    if (direction.parentElement!==footerProgress) {
      footerProgress.append(direction);
      $('bookmark-menu').before(exportButton);
    }
    closeToolMenu(pageMore);
    pageMore.hidden=true;
  }
  if (focused===menuToggle && !compact) $('bookmark-toggle').focus({preventScroll:true});
  else if ([exportButton,direction,$('progress')].includes(focused) && document.activeElement!==focused) {
    const target=pageMore.contains(focused) && !pageMore.open ? menuToggle : focused;
    target.focus({preventScroll:true});
  }
}
condensedFooter.addEventListener('change',syncFooter);
condensedSeek.addEventListener('change',syncFooter);
syncFooter();
pageMoreActions.addEventListener('click',event=>{
  if (event.target.closest('button')) closeToolMenu(pageMore,true);
},true);
for (const menu of all('.action-menu')) {
  menu.querySelector('summary').addEventListener('click',()=>{
    if (menu.open) return;
    for (const other of all('.action-menu[open]')) closeToolMenu(other);
  });
}
document.addEventListener('pointerdown',event=>{
  for (const menu of all('.action-menu[open]')) {
    if (!menu.contains(event.target)) closeToolMenu(menu);
  }
});
$('set-bookmark').onclick=()=>{
  if (!book || !view || loading || !renderer.base) return;
  closeToolMenu($('bookmark-menu'),true);
  if (mode!=='track' || !view.tracker.visible || (view.tracker.opacity===0 && view.tracker.shape!=='lens')) {
    setMode('track');
    setTracker({visible:true,...(view.tracker.opacity===0 ? {opacity:TRACK_DEFAULT.opacity} : {})});
    notify('読み終えた行にトラッカーを合わせて、もう一度押してください。');
    return;
  }
  const cam=renderer.cam;
  if (!cam) return;
  const box=trackBox(view.tracker,cam,view.rotation,renderer.size);
  const at=boundPoint(onPage([box.x,box.y],view.rotation,cam));
  const hadBookmark=Boolean(book.bookmark);
  const bookmark={...copy(view),at,tracker:{...copy(view.tracker),anchor:at}};
  book={...book,bookmark};
  queuePosition(false,0);
  refreshPageControls();
  renderer.invalidate();
  notify(hadBookmark ? 'しおりをつけなおしました' : 'しおりをつけました');
};
$('clear-bookmark').onclick=()=>{
  if (!book?.bookmark || hasModal()) return;
  closeToolMenu($('bookmark-menu'),true);
  const id=book.id;
  showDialog({
    title:'しおり '+book.bookmark.page+'ページ',body:'このしおりをはずしますか？',ok:'はずす',
    onAction:()=>{
      closeDialog('done');
      if (book?.id!==id) return;
      book={...book,bookmark:null};
      queuePosition(false,0);
      refreshPageControls();
      renderer.invalidate();
      $('bookmark-toggle').focus({preventScroll:true});
      notify('しおりをはずしました');
    }
  });
};
$('goto-bookmark').onclick=()=>{
  if (!book?.bookmark) return;
  closeToolMenu($('bookmark-menu'),true);
  const {at,...saved}=book.bookmark;
  if (railOverlay()) toggleRail(false);
  toggleSettings(false);
  setMode('track');
  goTo(saved.page,saved,at || bookmarkSpot(saved));
};
$('track').onclick=()=>{
  const open=$('settings').hidden;
  if (open && mode!=='track') setMode('track');
  toggleSettings(open);
};
$('close-settings').onclick=()=>{ toggleSettings(false); $('track').focus(); };
$('visibility').onclick=()=>setTracker({visible:!view.tracker.visible});
$('reset').onclick=()=>setTracker({...TRACK_DEFAULT,anchor:[...TRACK_DEFAULT.anchor]});
for (const button of all('[data-mode].mode:not(#write,#track,#photo-mode)')) button.onclick=()=>setMode(button.dataset.mode);
$('write').onclick=()=>{
  const writing=mode==='mark';
  const open=!writing || $('ink-panel').hidden;
  if (!writing) setMode('mark');
  toggleInk(open);
};
$('ink-close').onclick=()=>{ toggleInk(false); $('write').focus(); };
for (const button of all('[data-ink]')) button.onclick=()=>{
  cancelGesture();
  inkKind=button.dataset.ink;
  refreshInk();
};
function togglePhotoActions(open) {
  $('photo-actions').hidden=!open;
  $('photo-mode').setAttribute('aria-expanded',String(open));
}
$('photo-mode').onclick=()=>{
  const open=mode!=='photo' || $('photo-actions').hidden;
  if (mode!=='photo') setMode('photo');
  togglePhotoActions(open);
};
let insertingPhoto=false;
async function insertPhotos(files) {
  if (!files?.length || insertingPhoto || !renderer.cam || !book || mode!=='photo') return;
  const documentId=book.id, page=view.page;
  insertingPhoto=true;
  $('photo-pick').disabled=true;
  try {
    for (const file of files) {
      const {blob,aspect}=await preparePhoto(file);
      if (book?.id!==documentId || view.page!==page || mode!=='photo' || !itemsFor(page)) return;
      const cam=renderer.cam;
      const sideways=view.rotation%180!==0;
      const ratio=aspect*(sideways ? cam.w/cam.h : cam.h/cam.w);
      const visible=[Math.min(cam.w,renderer.size[0]),Math.min(cam.h,renderer.size[1])];
      const maxWidth=Math.min(.48,.8*(sideways ? visible[1]/cam.h : visible[0]/cam.w));
      const maxHeight=Math.min(.48,.8*(sideways ? visible[0]/cam.w : visible[1]/cam.h));
      const height=Math.min(maxHeight,maxWidth/ratio);
      const size=[height*ratio,height];
      const center=onPage([Math.max(0,cam.x)+Math.min(renderer.size[0],cam.x+cam.w),
        Math.max(0,cam.y)+Math.min(renderer.size[1],cam.y+cam.h)].map(n=>n/2),view.rotation,cam);
      const item={type:'photo',id:uid(),blob,size,at:fitPhoto(center,size)};
      applyEdit(null,item,page);
      photos.select(item.id);
      togglePhotoActions(false);
    }
  } catch (error) { alertUser('写真を挿入できませんでした。写真の形式と端末の空き容量を確認してください。'); }
  finally { insertingPhoto=false; $('photo-pick').disabled=false; }
}
$('photo-pick').onclick=()=>$('photo-file').click();
$('photo-file').onchange=event=>{
  const files=[...event.target.files];
  event.target.value='';
  insertPhotos(files);
};
$('ink-width').oninput=event=>{
  inkStyles[inkKind].width=Number(event.target.value);
  $('ink-width-value').textContent=event.target.value;
  event.target.setAttribute('aria-valuetext',event.target.value);
};
for (const button of all('[data-shape]')) button.onclick=()=>setTracker({shape:button.dataset.shape});
for (const button of all('[data-angle]')) button.onclick=()=>{
  const orientation=Number(button.dataset.angle);
  setTracker({angle:orientation,orientation});
};
for (const button of all('[data-reset]')) button.onclick=()=>{
  const key=button.dataset.reset;
  setTracker({[key]:key==='angle' ? writingOrientation(view.tracker) : TRACK_DEFAULT[key]});
};
for (const button of all('[data-angle-step]')) button.onclick=()=>setTracker({angle:clamp(view.tracker.angle+Number(button.dataset.angleStep),-180,180)});
for (const name of ['length','width','angle','opacity','magnification']) {
  $(name).oninput=event=>setTracker({[name]:Number(event.target.value)});
}
$('undo').onclick=()=>historyAction(true);
$('redo').onclick=()=>historyAction(false);
document.addEventListener('keydown',event=>{
  if (noteDraft && event.key==='Escape' && !event.isComposing) {
    event.preventDefault();
    if (committingNote || noteComposing) return;
    closeNote();
    return;
  }
  if (!book || hasModal() || event.target.matches('input,textarea,select')) return;
  if (event.key==='Escape') {
    const menu=event.target.closest('.action-menu[open]') || document.querySelector('.action-menu[open]');
    if (menu) closeToolMenu(menu,true);
    else if (lasso) lassoCancel();
    else if (reading.isOpen()) reading.visible(false);
    else if (!$('photo-actions').hidden) togglePhotoActions(false);
    else if (!$('ink-panel').hidden) toggleInk(false);
    else if (!$('settings').hidden) toggleSettings(false);
    else if (rail.open) toggleRail(false,true);
    return;
  }
  if ((event.metaKey||event.ctrlKey) && ['z','y'].includes(event.key.toLowerCase())) {
    event.preventDefault();
    historyAction(event.key.toLowerCase()==='z' && !event.shiftKey);
    return;
  }
  if (event.metaKey||event.ctrlKey||event.altKey) return;
  if (event.key==='ArrowLeft'||event.key==='ArrowRight') {
    event.preventDefault();
    goTo(view.page+(event.key==='ArrowRight'?1:-1));
  }
});

document.addEventListener('visibilitychange',()=>{ if (document.hidden) { queuePosition(false,0); flush(); } });
window.addEventListener('pagehide',()=>{ queuePosition(false,0); flush(); });

async function init() {
  $('add').disabled=$('capture').disabled=$('folder-add').disabled=true;
  try {
    [books,defaults,folders]=await Promise.all([db.listBooks(),db.readTracker(),db.listFolders()]);
    defaults={...TRACK_DEFAULT,...defaults,orientation:writingOrientation(defaults||TRACK_DEFAULT)};
    renderShelf();
    $('add').disabled=$('capture').disabled=$('folder-add').disabled=false;
    if (alertKind==='init') { $('alert').hidden=true; alertKind=null; }
  } catch (error) {
    alertUser(db.storageMessage(error),'init');
  }
}
init();
if ('serviceWorker' in navigator && !document.querySelector('meta[name="smooth-reader-preview"]')) {
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{});
}
