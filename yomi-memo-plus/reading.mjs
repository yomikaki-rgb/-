import { clamp } from './geometry.mjs';

export function pdfReadingLines({lines,width,height}) {
  const result=[];
  let last=null;
  for (const {text,font,start,end,rect,endsLine} of lines) {
    const angle=Math.atan2(end[1]-start[1],end[0]-start[0]);
    const dx=Math.cos(angle), dy=Math.sin(angle);
    const x=last ? start[0]-last.end[0] : 0, y=last ? start[1]-last.end[1] : 0;
    const gap=x*dx+y*dy;
    const same=last && !last.endsLine && Math.abs(Math.sin(last.angle-angle))<.08 &&
      Math.abs(x*dy-y*dx)<font*.38 && gap>=-font*.65 && gap<font*1.6;
    if (same) {
      const latin=/[\p{Script=Latin}\d]$/u.test(last.text) && /^[\p{Script=Latin}\d]/u.test(text);
      last.text+=(latin && gap>font*.13 ? ' ' : '')+text;
      last.rect=[Math.min(last.rect[0],rect[0]),Math.min(last.rect[1],rect[1]),
        Math.max(last.rect[2],rect[2]),Math.max(last.rect[3],rect[3])];
      Object.assign(last,{end,endsLine});
    } else {
      last={text,rect,end,angle,endsLine};
      result.push(last);
    }
  }
  return result.map(({text,rect})=>({text,rect:rect.map((n,i)=>clamp(n/(i%2 ? height : width),0,1))}));
}

export function ocrReadingLines(blocks,width,height) {
  return [...blocks].sort((a,b)=>a.readingOrder-b.readingOrder).flatMap(block=>{
    const {x,y,width:w,height:h}=block;
    const text=block.text?.trim();
    if (!text || ![x,y,w,h].every(Number.isFinite) || w<=0 || h<=0) return [];
    return [{text,rect:[x/width,y/height,(x+w)/width,(y+h)/height].map(n=>clamp(n,0,1))}];
  });
}

export function closestReadingLine(lines,[x,y],cam) {
  let best=24, selected=-1;
  lines.forEach(({rect},index)=>{
    const dx=Math.max(rect[0]-x,0,x-rect[2])*cam.w;
    const dy=Math.max(rect[1]-y,0,y-rect[3])*cam.h;
    const distance=Math.hypot(dx,dy);
    if (distance<best) { best=distance; selected=index; }
  });
  return selected;
}

export class ReadAloud {
  constructor(engine, utterance, onChange) {
    this.engine=engine;
    this.utterance=utterance;
    this.onChange=onChange;
    this.session=null;
  }
  begin(lines,index,rate) {
    const voices=this.engine?.getVoices().filter(voice=>voice.localService===true) || [];
    this.stop();
    if (!voices.length) return false;
    this.session={lines,index,rate,voices};
    this.next();
    return true;
  }
  stop() {
    if (!this.session) return;
    this.session=null;
    clearTimeout(this.timer);
    this.engine.cancel();
    this.onChange(null);
  }
  next() {
    const session=this.session;
    const line=session?.lines[session.index];
    if (!line) { this.stop(); return; }
    const text=line.spoken?.trim() || line.text.trim();
    if (!text) { session.index++; this.next(); return; }
    const lang=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'ja' : 'en';
    const voice=session.voices.find(option=>option.lang.toLowerCase().split(/[-_]/)[0]===lang) ||
      session.voices.find(option=>option.lang.toLowerCase().startsWith('ja')) || session.voices[0];
    const phrase=new this.utterance(text);
    const current=()=>this.session===session && this.phrase===phrase;
    this.phrase=phrase;
    phrase.voice=voice;
    phrase.lang=voice.lang;
    phrase.rate=session.rate;
    const failed=()=>{
      if (!current()) return;
      this.stop();
      this.onChange(null,'音声を再生できませんでした。');
    };
    phrase.onstart=()=>{ if (current()) clearTimeout(this.timer); };
    phrase.onend=()=>{
      if (!current()) return;
      clearTimeout(this.timer);
      session.index++;
      this.next();
    };
    phrase.onerror=failed;
    this.onChange(session.index);
    this.timer=setTimeout(failed,9000);
    try { this.engine.speak(phrase); } catch (_error) { failed(); }
  }
}
