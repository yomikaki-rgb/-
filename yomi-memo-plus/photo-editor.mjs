import {clamp,onPage} from './geometry.mjs';
import {fitPhoto,photoBounds} from './photos.mjs';
import {icon} from './icons.mjs';

export function photoEditor(layer,invalidate,edit) {
  const nodes=new Map();
  let selected=null,drag=null;
  function select(id) { selected=id; invalidate(); }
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
    node.append(move,size,remove);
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
        drag.preview={...start,size,at:fitPhoto(start.at,size)};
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
      edit(item,{...item,size,at:fitPhoto(item.at.map((n,i)=>n+b[i]-a[i]),size)},node.page);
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
      const {x,y,width,height}=photoBounds(drag?.preview?.id===item.id ? drag.preview : item,view.rotation,cam);
      Object.assign(node.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
      node.toggleAttribute('data-selected',selected===item.id);
    }
    for (const [id,node] of nodes) if (!seen.has(id)) { nodes.delete(id); node.remove(); }
    if (!seen.has(selected)) selected=null;
    if (drag && !seen.has(drag.start.id)) drag=null;
  }
  return {draw,select,get preview(){return drag?.preview;}};
}
