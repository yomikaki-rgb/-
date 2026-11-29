import { noteColor, noteDirection, noteInlineSize, notePixels } from './note-style.mjs';
import { paintExportStroke } from './render.mjs';

const segmenter=typeof Intl.Segmenter==='function' ? new Intl.Segmenter('ja',{granularity:'grapheme'}) : null;
const sideways=/^[\x21-\x7e\p{Script=Latin}]$/u;
const verticalForms={'、':'︑','。':'︒','（':'︵','）':'︶','「':'﹁','」':'﹂','『':'﹃','』':'﹄','ー':'︱'};

function wrapNote(text,limit,advance) {
  const lines=[];
  for (const paragraph of text.split('\n')) {
    const chars=segmenter ? Array.from(segmenter.segment(paragraph),item=>item.segment) : Array.from(paragraph);
    let row=[], length=0;
    for (const char of chars) {
      const size=advance(char);
      if (row.length && length+size>limit) {
        lines.push({row,length});
        row=[];
        length=0;
      }
      row.push(char);
      length+=size;
    }
    lines.push({row,length});
  }
  return lines;
}

function paintNote(context,note,w,h) {
  const x=note.at[0]*w, y=note.at[1]*h;
  const size=notePixels(note.size,{w,h});
  const lineHeight=size*1.25;
  const vertical=noteDirection(note.direction)==='vertical';
  const limit=noteInlineSize(note.length,size,vertical ? h-y : w-x,Math.min(w,h),vertical ? h : w);
  context.font=size+'px '+getComputedStyle(document.body).fontFamily;
  context.textBaseline='middle';
  context.textAlign=vertical ? 'center' : 'left';
  const rows=wrapNote(note.text,limit,vertical ? ()=>size : char=>context.measureText(char).width);
  const inline=Math.max(0,...rows.map(row=>row.length));
  const extent=rows.length*lineHeight;
  context.fillStyle='#ffffffeb';
  context.fillRect(vertical ? x-extent : x,y,vertical ? extent : inline,vertical ? inline : extent);
  context.fillStyle=noteColor(note.color);
  if (!vertical) {
    rows.forEach(({row},i)=>context.fillText(row.join(''),x,y+(i+.5)*lineHeight));
    return;
  }
  rows.forEach(({row},i)=>{
    const column=x-(i+.5)*lineHeight;
    row.forEach((char,j)=>{
      const top=y+(j+.5)*size;
      if (sideways.test(char)) {
        context.save();
        context.translate(column,top);
        context.rotate(Math.PI/2);
        context.fillText(char,0,0);
        context.restore();
      } else context.fillText(verticalForms[char] || char,column,top);
    });
  });
}

export function paintReadingMarks(context,items,w,h) {
  context.save();
  context.setTransform(1,0,0,1,0,0);
  context.save();
  for (const item of items) {
    if (item.type==='stroke' && item.points.length) paintExportStroke(context,item,w,h);
  }
  context.restore();
  for (const item of items) {
    if (item.type==='note' && item.text) paintNote(context,item,w,h);
  }
  context.restore();
}
