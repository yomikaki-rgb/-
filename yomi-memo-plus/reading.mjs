import { clamp } from './geometry.mjs';
import { kikuSpeech } from './kiku-speech.mjs';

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
  return blocks.flatMap(block=>{
    const {x,y,width:w,height:h,text,classId,confidence,vertical,manual,readingGroup,joinPrevious,readings,underlineCount}=block;
    if (typeof text!=='string' || ![x,y,w,h].every(Number.isFinite) || w<=0 || h<=0) return [];
    return [{text,rect:[x/width,y/height,(x+w)/width,(y+h)/height].map(n=>clamp(n,0,1)),
      classId,confidence,vertical,manual,readingGroup,joinPrevious,readings,underlineCount}];
  });
}

export function toKikuBlocks(lines,width,height) {
  return lines.map(({rect,spoken,...line},index)=>{
    const [x1,y1,x2,y2]=rect;
    const readings=line.readings ?? (spoken ? [{start:0,end:line.text.length,original:line.text,reading:spoken}] : []);
    return {...line,x:x1*width,y:y1*height,width:Math.max(1,(x2-x1)*width),height:Math.max(1,(y2-y1)*height),
      classId:line.classId??1,confidence:line.confidence??1,readingOrder:index+1,readings};
  });
}

export function applyReadingRules(lines,rules) {
  return lines.map(line=>{
    let readings=line.readings ?? (line.spoken ?
      [{start:0,end:line.text.length,original:line.text,reading:line.spoken}] : []);
    const existing=readings;
    for (const [original,reading] of rules) {
      if (!original) continue;
      let start=line.text.indexOf(original);
      while (start>=0) {
        const end=start+original.length;
        readings=[...readings.filter(item=>item.start>=end || item.end<=start),{start,end,original,reading}];
        start=line.text.indexOf(original,end);
      }
    }
    return readings===existing ? line : {...line,readings:readings.sort((a,b)=>a.start-b.start)};
  });
}

export function closestReadingLine(lines,[x,y],cam) {
  let best=Infinity, selected=-1;
  lines.forEach(({rect},index)=>{
    const dx=Math.max(rect[0]-x,0,x-rect[2])*cam.w;
    const dy=Math.max(rect[1]-y,0,y-rect[3])*cam.h;
    const distance=Math.hypot(dx,dy);
    if (distance<best) { best=distance; selected=index; }
  });
  return selected;
}

const CANCEL_GRACE_MS=300;
const CANCEL_WAIT_LIMIT_MS=1200;

export class ReadAloud {
  constructor(engine, utterance, onChange) {
    this.engine=engine;
    this.utterance=utterance;
    this.onChange=onChange;
    this.session=null;
    this.cancelledAt=-Infinity;
  }
  begin(lines,index,rate,width,height) {
    const active=Boolean(this.session);
    const stale=this.engine?.speaking || this.engine?.pending || this.engine?.paused;
    this.stop();
    if (!active && stale && Date.now()-this.cancelledAt>=CANCEL_WAIT_LIMIT_MS) this.resetEngine();
    const voices=this.engine?.getVoices().filter(voice=>voice.localService===true) || [];
    if (!voices.length) return false;
    const phrases=kikuSpeech(toKikuBlocks(lines,width,height),false,index,false);
    this.session={phrases,index:0,rate,voices,preferred:new Map()};
    const elapsed=Date.now()-this.cancelledAt;
    if (phrases.length && (elapsed<CANCEL_GRACE_MS || (elapsed<CANCEL_WAIT_LIMIT_MS && stale))) this.onChange(phrases[0].line);
    this.afterCancel(()=>this.next());
    return true;
  }
  resetEngine() {
    this.cancelledAt=Date.now();
    this.engine?.cancel();
    if (this.engine?.paused) this.engine.resume?.();
  }
  afterCancel(start) {
    const session=this.session;
    const elapsed=Date.now()-this.cancelledAt;
    const busy=this.engine?.speaking || this.engine?.pending || this.engine?.paused;
    if (elapsed<CANCEL_GRACE_MS || (elapsed<CANCEL_WAIT_LIMIT_MS && busy)) {
      const delay=elapsed<CANCEL_GRACE_MS ? CANCEL_GRACE_MS-elapsed : 50;
      this.timer=setTimeout(()=>{ if (this.session===session) this.afterCancel(start); },delay);
    } else start();
  }
  stop() {
    if (!this.session) return;
    this.session=null;
    clearTimeout(this.timer);
    if (this.phrase) this.resetEngine();
    this.phrase=null;
    this.onChange(null);
  }
  next(retried=false,unavailable=null) {
    const session=this.session;
    const segment=session?.phrases[session.index];
    if (!segment) { this.stop(); return; }
    const text=segment.text;
    const lang=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'ja' : 'en';
    const language=option=>option.lang.toLowerCase().split(/[-_]/)[0];
    const identity=option=>option.voiceURI || option.name || option.lang;
    const preferred=session.preferred.get(lang);
    const matching=session.voices.filter(option=>language(option)===lang);
    const fallback=session.voices.filter(option=>language(option)==='ja');
    const options=matching.length ? matching : fallback.length ? fallback : session.voices;
    const usable=options.filter(option=>identity(option)!==unavailable);
    const candidates=usable.length ? usable : options;
    const voice=candidates.find(option=>identity(option)===preferred) ||
      candidates.find(option=>option.default) || candidates[0];
    const phrase=new this.utterance(text);
    const current=()=>this.session===session && this.phrase===phrase;
    this.phrase=phrase;
    phrase.voice=voice;
    phrase.lang=voice.lang;
    phrase.rate=session.rate;
    phrase.volume=1;
    const failed=code=>{
      if (!current()) return;
      this.stop();
      const message=code==='not-allowed' ? '読み上げを始められませんでした。紙面をもう一度タップしてください。'
        : code==='start-timeout' ? '読み上げ音声が始まりませんでした。'
        : code==='stalled' ? '読み上げ音声が途中で止まりました。'
        : '音声を再生できませんでした'+(code ? '（'+code+'）' : '。');
      this.onChange(null,message);
    };
    const recover=(code,tryDifferent=false)=>{
      if (!current()) return;
      if (retried) { failed(code); return; }
      clearTimeout(this.timer);
      this.phrase=null;
      this.resetEngine();
      const voices=this.engine.getVoices().filter(option=>option.localService===true);
      if (voices.length) session.voices=voices;
      this.afterCancel(()=>this.next(true,tryDifferent ? identity(voice) : null));
    };
    const advance=()=>{
      if (!current()) return;
      clearTimeout(this.timer);
      this.phrase=null;
      session.index++;
      // Let the browser finish updating its speech queue after the end event.
      this.timer=setTimeout(()=>this.next(),40);
    };
    let started=false, idleChecks=0, lastBoundary=-1, deadline=0;
    function progressAt(index) {
      const remaining=text.slice(index);
      const units=lang==='ja' ? remaining.length/3 : Math.max(remaining.length/11,remaining.trim().split(/\s+/).length/2);
      deadline=Date.now()+Math.max(4500,5500+1000*units/session.rate);
    }
    const checkPlayback=()=>{
      if (!current()) return;
      const idle=this.engine.speaking===false && this.engine.pending===false && !this.engine.paused;
      idleChecks=idle ? idleChecks+1 : 0;
      if (idleChecks===2) advance();
      else if (Date.now()>deadline) recover('stalled');
      else this.timer=setTimeout(checkPlayback,350);
    };
    const startedPlaying=()=>{
      if (!current() || started) return;
      started=true;
      session.preferred.set(lang,identity(voice));
      clearTimeout(this.timer);
      progressAt(0);
      this.timer=setTimeout(checkPlayback,350);
    };
    phrase.onstart=startedPlaying;
    phrase.onboundary=event=>{
      const pos=segment.positions[event.charIndex];
      if (current()) {
        startedPlaying();
        if (Number.isInteger(event.charIndex) && event.charIndex>lastBoundary && event.charIndex<text.length) {
          lastBoundary=event.charIndex;
          progressAt(lastBoundary);
        }
        if (pos) this.onChange(pos.line);
      }
    };
    phrase.onend=advance;
    phrase.onerror=event=>{
      const code=event?.error;
      if (['voice-unavailable','language-unavailable','synthesis-failed','synthesis-unavailable'].includes(code)) {
        recover(code,true);
      } else if (['canceled','interrupted','audio-busy'].includes(code)) {
        recover(code);
      } else failed(code);
    };
    this.onChange(segment.line);
    this.timer=setTimeout(()=>recover('start-timeout',true),9000);
    try {
      if (this.engine.paused) this.engine.resume?.();
      this.engine.speak(phrase);
      if (current() && this.engine.paused) this.engine.resume?.();
    } catch (error) { recover(error?.name); }
  }
}
