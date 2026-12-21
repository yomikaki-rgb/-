import { boundPoint, clamp, onPage, onScreen, segmentDistance } from './geometry.mjs';

export const NOTE_SIZE = .024;
export const NOTE_COLOR = '#243444';
export const noteSize = value => Number.isFinite(value) ? clamp(value,.008,.12) : NOTE_SIZE;
export const noteColor = value => /^#[a-f0-9]{6}$/i.test(value) ? value.toLowerCase() : NOTE_COLOR;
export const notePixels = (value,cam) => noteSize(value)*Math.min(cam.w,cam.h);
export const noteDirection = value => value==='vertical' ? 'vertical' : 'horizontal';
export const noteLength = value => Number.isFinite(value) ? clamp(value,.04,2) : null;

export function sizeNoteText(input,vertical,pixels,inlineSize,maxBlock,measure=input) {
  // Use the same metrics for editing and saved vertical text. A 16px
  // logical font also prevents Safari from zooming on input focus.
  const font=Math.max(16,pixels), scale=pixels/font;
  const inlineDimension=vertical ? 'height' : 'width';
  const blockDimension=vertical ? 'width' : 'height';
  input.style.fontSize=font+'px';
  input.style[inlineDimension]=inlineSize/scale+'px';
  input.style.transform=scale<1 ? 'scale('+scale+')' : '';
  if (measure!==input) {
    measure.value=input.value;
    measure.style.fontSize=input.style.fontSize;
    measure.style[inlineDimension]=input.style[inlineDimension];
  }
  measure.style[blockDimension]=font*1.25+'px';
  const measured=(vertical ? measure.scrollWidth : measure.scrollHeight)*scale;
  const blockSize=clamp(measured,pixels*1.25,maxBlock);
  input.style[blockDimension]=blockSize/scale+'px';
  return blockSize;
}

export function noteInlineSize(length,pixels,remaining,shortSide,viewportExtent,autoFit=false) {
  const custom=noteLength(length);
  if (autoFit) return Math.max(pixels,Math.min(custom===null ? Infinity : custom*shortSide,remaining));
  if (custom!==null) return Math.max(pixels,custom*shortSide);
  return Math.min(24*pixels,Math.max(6*pixels,remaining),Math.max(24,viewportExtent-8));
}

let noteMeasureContext;
export function growingNoteInlineSize(input,vertical,pixels,limit) {
  const ctx=noteMeasureContext ??= document.createElement('canvas').getContext('2d');
  ctx.font=pixels+'px '+getComputedStyle(input).fontFamily;
  const measure=line=>vertical ? Array.from(line).reduce((sum,char)=>sum+
    (/^[\x21-\x7e]$/.test(char) ? ctx.measureText(char).width : pixels),0) : ctx.measureText(line).width;
  const content=Math.max(0,...input.value.split('\n').map(measure));
  return Math.min(limit,Math.max(3*pixels,content+pixels*.4+2));
}

export function nearbyNoteDirection(lines,at,width,height,rotation=0) {
  const [x,y]=[at[0]*width,at[1]*height];
  let best=Infinity, direction;
  for (const line of lines) {
    const [x1,y1,x2,y2]=line.rect.map((n,i)=>n*(i%2 ? height : width));
    const distance=Math.hypot(Math.max(x1-x,0,x-x2),Math.max(y1-y,0,y-y2));
    if (distance>Math.min(width,height)*.06 || distance>=best) continue;
    best=distance;
    const vertical=line.vertical ?? y2-y1>(x2-x1)*1.3;
    direction=vertical!==(rotation%180!==0) ? 'vertical' : 'horizontal';
  }
  return direction;
}

export function resizeNoteLength(displayLength,delta,shortSide) {
  return noteLength((displayLength+delta)/shortSide);
}

export function moveNote(at,rotation,cam,dx,dy) {
  const [x,y]=onScreen(at,rotation,cam);
  return boundPoint(onPage([x+dx,y+dy],rotation,cam));
}

export function noteSheetOffset(x,y,width,height,stageWidth,top,bottom) {
  const right=Math.max(4,stageWidth-width-4);
  const low=Math.max(top+4,bottom-height-4);
  return [clamp(x,4,right)-x,clamp(y,top+4,low)-y];
}

export function pageTextGeometry(content, viewport) {
  const [a,b,c,d]=viewport.transform;
  const unit=Math.hypot(a,b);
  const lines=[];
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const [xx,xy,yx,yy,x,y]=item.transform;
    const font=Math.hypot(a*yx+c*yy,b*yx+d*yy);
    const vertical=content.styles[item.fontName]?.vertical;
    const length=Math.abs(vertical ? item.height : item.width)*unit;
    if (!(font>0 && length>0)) continue;
    const angle=Math.atan2(b*xx+d*xy,a*xx+c*xy)+(vertical ? Math.PI/2 : 0);
    const dx=Math.cos(angle), dy=Math.sin(angle);
    const origin=viewport.convertToViewportPoint(x,y);
    // Measure from within the glyph band rather than from the baseline.
    const start=[origin[0]+dy*font*.35,origin[1]-dx*font*.35];
    const end=[start[0]+dx*length,start[1]+dy*length];
    const spread=[Math.abs(dy)*font*.62,Math.abs(dx)*font*.62];
    const rect=[Math.min(start[0],end[0])-spread[0],Math.min(start[1],end[1])-spread[1],
      Math.max(start[0],end[0])+spread[0],Math.max(start[1],end[1])+spread[1]];
    lines.push({font,start,end,rect,text:item.str.trim(),endsLine:item.hasEOL});
  }
  return {lines,width:viewport.width,height:viewport.height};
}

export function nearbyTextSize({lines,width,height}, at) {
  const shortSide=Math.min(width,height);
  const point=[at[0]*width,at[1]*height];
  let best=Infinity, size;
  for (const {font,start,end} of lines) {
    const distance=segmentDistance(point,start,end);
    if (distance<best && distance<=Math.min(font*2.2,shortSide*.055)) {
      best=distance;
      size=noteSize(font/shortSide);
    }
  }
  return size;
}
