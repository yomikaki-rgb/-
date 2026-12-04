import {clamp} from './geometry.mjs';
import {cropPhoto} from './photos.mjs';

export function wirePhotoCrop(dialog,edit) {
  const surface=dialog.querySelector('.crop-surface');
  const sheet=dialog.querySelector('.crop-sheet');
  const selection=dialog.querySelector('.crop-selection');
  const image=sheet.querySelector('img');
  const handles=[...selection.querySelectorAll('button')];
  let draft=null, drag=null;
  function showSelection() {
    const [left,top,right,bottom]=draft.crop;
    Object.assign(selection.style,{left:left*100+'%',top:top*100+'%',
      width:(right-left)*100+'%',height:(bottom-top)*100+'%'});
  }
  function layout() {
    if (!draft || !image.naturalWidth) return;
    const {clientWidth:w,clientHeight:h}=surface;
    const c=Math.abs(Math.cos(draft.radians)), s=Math.abs(Math.sin(draft.radians));
    const width=image.naturalWidth,height=image.naturalHeight;
    const scale=Math.min((w-40)/(c*width+s*height),(h-40)/(s*width+c*height));
    Object.assign(sheet.style,{width:width*scale+'px',height:height*scale+'px',
      transform:'translate(-50%,-50%) rotate('+draft.radians+'rad)'});
    showSelection();
  }
  function adjust(index,dx,dy) {
    const {radians,crop}=draft;
    const c=Math.cos(radians),s=Math.sin(radians);
    const x=index%2===0 ? 0 : 2, y=index<2 ? 1 : 3;
    crop[x]=clamp(crop[x]+(dx*c+dy*s)/sheet.clientWidth,x===0 ? 0 : crop[0]+.06,x===0 ? crop[2]-.06 : 1);
    crop[y]=clamp(crop[y]+(-dx*s+dy*c)/sheet.clientHeight,y===1 ? 0 : crop[1]+.06,y===1 ? crop[3]-.06 : 1);
    showSelection();
  }
  for (const [index,handle] of handles.entries()) {
    handle.onpointerdown=event=>{
      if (drag || event.button!==0) return;
      handle.setPointerCapture(event.pointerId);
      drag={id:event.pointerId,x:event.clientX,y:event.clientY};
    };
    handle.onpointermove=event=>{
      if (event.pointerId!==drag?.id) return;
      adjust(index,event.clientX-drag.x,event.clientY-drag.y);
      drag.x=event.clientX;
      drag.y=event.clientY;
    };
    handle.onlostpointercapture=()=>{ drag=null; };
    handle.onkeydown=event=>{
      const delta={ArrowLeft:[-2,0],ArrowRight:[2,0],ArrowUp:[0,-2],ArrowDown:[0,2]}[event.key];
      if (!delta) return;
      event.preventDefault();
      adjust(index,...delta);
    };
  }
  new ResizeObserver(layout).observe(surface);
  image.onload=layout;
  dialog.querySelector('#photo-crop-reset').onclick=()=>{ draft.crop=[0,0,1,1]; showSelection(); };
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if (!image.naturalWidth) return;
    const {photo,rotation,cam,page,crop}=draft;
    if (crop.some((v,i)=>v!==(photo.crop || [0,0,1,1])[i])) edit(photo,cropPhoto(photo,rotation,cam,crop),page);
    dialog.close();
  };
  dialog.querySelector('#photo-crop-cancel').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if (!draft || dialog.open) return;
    URL.revokeObjectURL(draft.url);
    image.removeAttribute('src');
    draft=drag=null;
  };
  return (photo,rotation,cam,page)=>{
    if (dialog.open) return;
    const url=URL.createObjectURL(photo.blob);
    draft={photo,rotation,cam,page,url,crop:[...(photo.crop || [0,0,1,1])],
      radians:((photo.rotation||0)+rotation)*Math.PI/180};
    image.src=url;
    dialog.showModal();
    layout();
  };
}
