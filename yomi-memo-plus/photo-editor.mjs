import {clamp,onPage} from './geometry.mjs';
import {fitPhoto,photoBounds,rotatePhoto} from './photos.mjs';
import {icon} from './icons.mjs';

export function photoEditor(layer,panel,invalidate,edit) {
  const nodes=new Map();
  const angle=panel.querySelector('input');
  const value=panel.querySelector('output');
  let selected=null,drag=null,anglePreview=null;
  function closeAngle() {
    panel.hidden=true;
    anglePreview=null;
    invalidate();
  }
  function select(id) {
    if (selected!==id && !panel.hidden) closeAngle();
    selected=id;
    invalidate();
  }
  function resize(photo,factor,size) {
    const frame=photo.frame?.map(n=>n*factor);
    return {...photo,size,at:fitPhoto(photo.at,size),...(frame ? {frame} : {})};
  }
  panel.querySelector('button').onclick=()=>{
    nodes.get(selected)?.querySelector('.photo-rotate').focus();
    closeAngle();
  };
  angle.oninput=()=>{
    const node=nodes.get(selected);
    if (!node) return;
    anglePreview=rotatePhoto(node.item,node.rotation,node.cam,Number(angle.value));
    value.textContent=angle.value+'°';
    invalidate();
  };
  angle.onchange=()=>{
    const node=nodes.get(selected);
    if (!node || !anglePreview) return;
    edit(node.item,anglePreview,node.page);
    anglePreview=null;
    invalidate();
  };
  function resetDrag() { drag=null; invalidate(); }
  function control(label,className,html) {
    const button=document.createElement('button');
    button.type='button';
    button.className=className;
    button.setAttribute('aria-label',label);
    button.title=label;
    button.innerHTML=html;
    return button;
  }
  function create(photo) {
    const node=document.createElement('div');
    node.className='photo-outline';
    const move=control('写真を移動','photo-move','');
    const size=control('写真の大きさを変える','photo-size','⤡');
    const remove=control('写真を削除','photo-remove',icon('trash'));
    const rotate=control('写真の角度を調整','photo-rotate',icon('rotate'));
    rotate.setAttribute('aria-controls',panel.id);
    const actions=document.createElement('div');
    actions.className='photo-edit-actions';
    actions.append(rotate,remove);
    node.append(move,size,actions);
    rotate.onclick=()=>{
      if (!panel.hidden && selected===node.item.id) { closeAngle(); return; }
      select(node.item.id);
      panel.hidden=false;
      invalidate();
    };
    remove.onclick=()=>{ edit(node.item,null,node.page); select(null); };
    move.onclick=()=>select(photo.id);
    node.onpointerdown=event=>{
      if (drag || event.button!==0 || ![move,size].includes(event.target)) return;
      event.preventDefault();
      select(photo.id);
      node.setPointerCapture(event.pointerId);
      const {width,height}=photoBounds(node.item,node.rotation,node.cam);
      drag={id:event.pointerId,start:node.item,page:node.page,x:event.clientX,y:event.clientY,
        cam:node.cam,rotation:node.rotation,resize:event.target===size,width,height};
    };
    node.onpointermove=event=>{
      if (drag?.id!==event.pointerId || !node.hasPointerCapture(event.pointerId)) return;
      const {start,cam,rotation,width,height}=drag;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if (drag.resize) {
        const factor=clamp(1+2*(dx*width+dy*height)/(width*width+height*height),
          Math.min(1,38/Math.max(width,height)),1/Math.max(...start.size));
        const size=start.size.map(n=>n*factor);
        drag.preview=resize(start,factor,size);
      } else {
        const origin=onPage([0,0],rotation,cam), point=onPage([dx,dy],rotation,cam);
        drag.preview={...start,at:fitPhoto(start.at.map((n,i)=>n+point[i]-origin[i]),start.size)};
      }
      invalidate();
    };
    node.onpointerup=event=>{
      if (drag?.id!==event.pointerId) return;
      const {start,preview,page}=drag;
      resetDrag();
      if (preview) edit(start,preview,page);
    };
    node.onlostpointercapture=node.onpointercancel=event=>{ if (drag?.id===event.pointerId) resetDrag(); };
    node.onkeydown=event=>{
      if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const item=node.item, cam=node.cam;
      const dx=event.key==='ArrowLeft' ? -8 : event.key==='ArrowRight' ? 8 : 0;
      const dy=event.key==='ArrowUp' ? -8 : event.key==='ArrowDown' ? 8 : 0;
      const factor=clamp(dx||dy ? 1 : event.key==='-' ? .92 : 1.08,
        Math.min(1,.03/Math.max(...item.size)),1/Math.max(...item.size));
      const size=item.size.map(n=>n*factor);
      const a=onPage([0,0],node.rotation,cam), b=onPage([dx,dy],node.rotation,cam);
      const updated=resize(item,factor,size);
      edit(item,{...updated,at:fitPhoto(item.at.map((n,i)=>n+b[i]-a[i]),size)},node.page);
      select(item.id);
    };
    layer.append(node);
    return node;
  }
  function draw(rows,view,mode) {
    const seen=new Set();
    if (mode==='photo') for (const {number,cam,entry} of rows) for (const item of entry.items||[]) {
      if (item.type!=='photo') continue;
      seen.add(item.id);
      const node=nodes.get(item.id) || create(item);
      nodes.set(item.id,node);
      Object.assign(node,{item,cam,rotation:view.rotation,page:number});
      const preview=drag?.preview || anglePreview;
      const {x,y,width,height}=photoBounds(preview?.id===item.id ? preview : item,view.rotation,cam);
      Object.assign(node.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
      node.toggleAttribute('data-selected',selected===item.id);
      node.querySelector('.photo-rotate').setAttribute('aria-expanded',String(!panel.hidden && selected===item.id));
      if (!panel.hidden && selected===item.id && !anglePreview) {
        const rotation=item.rotation||0;
        angle.value=rotation>180 ? rotation-360 : rotation;
        value.textContent=angle.value+'°';
      }
    }
    for (const [id,node] of nodes) if (!seen.has(id)) { nodes.delete(id); node.remove(); }
    if (!seen.has(selected)) {
      selected=null;
      if (!panel.hidden) closeAngle();
    }
    if (drag && !seen.has(drag.start.id)) drag=null;
  }
  return {draw,select,closeAngle,get preview(){return drag?.preview || anglePreview;}};
}
