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
export function drawPhoto(ctx,image,photo,rotation,w,h) {
  const [cx,cy]=turned(photo.at,rotation);
  const sideways=rotation%180!==0;
  const width=photo.size[0]*(sideways ? h : w), height=photo.size[1]*(sideways ? w : h);
  ctx.save();
  ctx.translate(cx*w,cy*h);
  ctx.rotate(rotation*Math.PI/180);
  ctx.drawImage(image,-width/2,-height/2,width,height);
  ctx.restore();
}
