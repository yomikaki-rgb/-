import {clamp,onScreen,turned} from './geometry.mjs';

export async function decodePhoto(blob) {
  const url=URL.createObjectURL(blob);
  try {
    const image=new Image();
    image.src=url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

export async function preparePhoto(file) {
  const image=await decodePhoto(file);
  const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const aspect=canvas.width/canvas.height;
  try {
    const ctx=canvas.getContext('2d',{alpha:false});
    ctx.fillStyle='white';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));
    if (!blob) throw new Error('写真を保存できませんでした。');
    return {blob,aspect};
  } finally { canvas.width=canvas.height=1; image.removeAttribute('src'); }
}

export function fitPhoto(at,size) {
  return at.map((v,i)=>clamp(v,size[i]/2,1-size[i]/2));
}
export function photoBounds(photo,rotation,cam) {
  const [x,y]=onScreen(photo.at,rotation,cam);
  const sideways=rotation%180!==0;
  const width=photo.size[sideways ? 1 : 0]*cam.w;
  const height=photo.size[sideways ? 0 : 1]*cam.h;
  return {x:x-width/2,y:y-height/2,width,height};
}
function photoFrame(photo,ratio) {
  if (photo.frame) return photo.frame;
  const [width,height]=photo.size;
  return (photo.rotation||0)%180 ? [height/ratio,width*ratio] : photo.size;
}
export function cropPhoto(photo,rotation,cam,crop) {
  const sideways=rotation%180!==0;
  const ratio=sideways ? cam.h/cam.w : cam.w/cam.h;
  const old=photo.crop || [0,0,1,1];
  const full=photoFrame(photo,ratio).map((v,i)=>v/(old[i+2]-old[i]));
  const frame=full.map((v,i)=>v*(crop[i+2]-crop[i]));
  const angle=photo.rotation||0;
  const radians=angle*Math.PI/180, c=Math.cos(radians), s=Math.sin(radians);
  const [dx,dy]=full.map((v,i)=>v*(crop[i]+crop[i+2]-old[i]-old[i+2])/2);
  const at=[photo.at[0]+c*dx-s*dy/ratio,photo.at[1]+s*dx*ratio+c*dy];
  return rotatePhoto({...photo,frame,at,crop},rotation,cam,angle);
}
export function rotatePhoto(photo,rotation,cam,angle) {
  const sideways=rotation%180!==0;
  const ratio=sideways ? cam.h/cam.w : cam.w/cam.h;
  const [fw,fh]=photoFrame(photo,ratio);
  const radians=angle*Math.PI/180;
  const c=Math.abs(Math.cos(radians)), s=Math.abs(Math.sin(radians));
  const width=fw*c+fh*s/ratio, height=fw*s*ratio+fh*c;
  const scale=Math.min(1,1/width,1/height);
  const size=[width*scale,height*scale];
  return {...photo,size,at:fitPhoto(photo.at,size),rotation:angle,frame:[fw*scale,fh*scale]};
}
export function drawPhoto(ctx,image,photo,rotation,w,h) {
  const [cx,cy]=turned(photo.at,rotation);
  const sideways=rotation%180!==0;
  const pageWidth=sideways ? h : w, pageHeight=sideways ? w : h;
  const [fw,fh]=photoFrame(photo,pageWidth/pageHeight);
  const angle=photo.rotation||0;
  const imageWidth=fw*pageWidth, imageHeight=fh*pageHeight;
  ctx.save();
  ctx.translate(cx*w,cy*h);
  ctx.rotate((rotation+angle)*Math.PI/180);
  const [left,top,right,bottom]=photo.crop || [0,0,1,1];
  ctx.drawImage(image,left*image.naturalWidth,top*image.naturalHeight,
    (right-left)*image.naturalWidth,(bottom-top)*image.naturalHeight,
    -imageWidth/2,-imageHeight/2,imageWidth,imageHeight);
  ctx.restore();
}
