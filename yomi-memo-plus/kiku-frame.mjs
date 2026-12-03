const dialog=document.getElementById('kiku-dialog');
const frame=document.getElementById('kiku-frame');
const header=document.getElementById('kiku-header');
const fallback=document.getElementById('kiku-fallback');
let active=null;

function finish(result) {
  if (!active) return;
  const {resolve,timeout}=active;
  // A file's asynchronous methods belong to its creating window.
  // Keep files and editor data in the reader's window before unloading the frame.
  if (Array.isArray(result)) {
    result=Array.from(result,file=>new File([file],file.name,{type:file.type,lastModified:file.lastModified}));
  } else if (result && typeof result==='object') result=structuredClone(result);
  active=null;
  clearTimeout(timeout);
  try { frame.contentWindow?.yomimemoKiku?.close(); } catch (_error) { /* The frame has already unloaded. */ }
  frame.removeAttribute('src');
  if (dialog.open) dialog.close();
  resolve(result);
}
dialog.addEventListener('cancel',event=>{ event.preventDefault(); finish(null); });
dialog.addEventListener('close',()=>{ if (!dialog.open) finish(null); });
document.getElementById('kiku-close').onclick=()=>finish(null);
fallback.onclick=()=>finish('pick-photo');
frame.onload=()=>{
  if (!active) return;
  if (!frame.contentWindow?.location.pathname.endsWith('/kiku-frame.html')) return;
  const workflow=frame.contentWindow?.yomimemoKiku;
  if (!workflow) { finish('unavailable'); return; }
  clearTimeout(active.timeout);
  if (active.mode==='camera' || active.mode==='insert') workflow.camera(finish,active.mode==='insert');
  else if (active.mode==='crop') workflow.crop(active.payload,finish);
  else {
    workflow.edit(active.payload,finish);
    header.hidden=true;
  }
};

export function kikuWorkflow(mode,payload) {
  if (active) return Promise.resolve(null);
  return new Promise(resolve=>{
    active={mode,payload,resolve,timeout:setTimeout(()=>finish('unavailable'),15_000)};
    const labels={camera:'撮影',insert:'写真を撮影',crop:'写真の補正',edit:'読み順・読み方'};
    header.hidden=false;
    document.getElementById('kiku-title').textContent=labels[mode];
    frame.title=labels[mode];
    fallback.hidden=mode!=='camera' && mode!=='insert';
    document.getElementById('kiku-model-info').hidden=mode==='edit' || mode==='insert';
    frame.src='./kiku-frame.html';
    dialog.showModal();
  });
}
