'use strict';
(() => {
 const $=id=>document.getElementById(id);
 const flashcardMode=document.body.dataset.mode==='flashcards';
 const key=flashcardMode?'kanji-yomiwake-practice-settings-v1':'kanji-yomiwake-v1';
 let roster=null;
 let hintFrame=0;
 const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const controls=['rubyTarget','rubyOther','rubyGrade','pictures','highlight','fontSize','direction','view','order','paper','perPage','imageSize'].filter(id=>$(id));
 const revealedHints=new Map();
 const hintRecords=new Map();
 let catalog=[],materials=[],byId=new Map(),gradeByKanji=new Map(),selected=[],sequence=[],index=0,previewSerial=0;
 let previewReturn=null;
 const kana=s=>s.normalize('NFKC').replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).toLowerCase();
 function settings(){return Object.fromEntries(controls.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));}
 function validSetting(id,value){
  const field=$(id);
  return field.type==='checkbox'
   ? typeof value==='boolean'
   : Array.from(field.options).some(option=>option.value===value);
 }
 function normalizeSettings(values,defaults){
  return Object.fromEntries(controls.map(id=>[id,validSetting(id,values?.[id])?values[id]:defaults[id]]));
 }
 function applySettings(values){
  for(const [id,value] of Object.entries(values)){
   const field=$(id);
   if(field.type==='checkbox')field.checked=value;
   else field.value=value;
  }
 }
 function save(){try{localStorage.setItem(key,JSON.stringify({selected:flashcardMode?[]:selected,settings:settings()}));}catch{}}
 function restore(){try{const s=JSON.parse(localStorage.getItem(key)||'null');if(!s)return;if(!flashcardMode)selected=[...new Set((s.selected||[]).filter(id=>byId.has(id)))];applySettings(normalizeSettings(s.settings,settings()));
  const oldMode=s.settings?.ruby;
  if(!flashcardMode&&typeof s.settings?.rubyTarget!=='boolean'&&typeof oldMode==='string'){
   $('rubyTarget').checked=['all','target'].includes(oldMode);
   $('rubyOther').checked=oldMode!=='target'&&oldMode!=='none';
   if([...$('rubyGrade').options].some(option=>option.value===oldMode))$('rubyGrade').value=oldMode;
  }
 }catch{}}
 function shuffle(arr){for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]];}return arr;}
 function syncSequence(force=false){const current=sequence[index];if($('order').value==='random'){sequence=force?shuffle([...selected]):sequence.filter(id=>selected.includes(id)).concat(shuffle(selected.filter(id=>!sequence.includes(id))));}else sequence=[...selected];index=Math.max(0,sequence.indexOf(current));}
 function filtered(){const q=kana($('search').value.trim()),grade=Number($('grade').value),registered=$('registered').checked;return catalog.filter(c=>(!grade||c.grade===grade)&&(!registered||materials.some(m=>m.kanji===c.kanji))&&(!q||kana([c.kanji,c.kana,...c.examples,...materials.filter(m=>m.kanji===c.kanji).flatMap(m=>[m.title,m.text,...m.readings])].join(' ')).includes(q))).sort((a,b)=>a.grade-b.grade||($('sort').value==='textbook'?(a.textbookRank??Infinity)-(b.textbookRank??Infinity):(a.kanaRank??Infinity)-(b.kanaRank??Infinity))||a.kana.localeCompare(b.kana,'ja'));}
 function renderCatalog(){const list=filtered(),scroll=$('catalog').scrollTop;$('resultCount').textContent=`${list.length}字を表示`;$('catalog').innerHTML=list.length?list.map(c=>{const ms=materials.filter(m=>m.kanji===c.kanji);return `<div class="kanji-choice ${ms.length?'registered':''}"><div><span class="glyph">${escape(c.kanji)}</span><span class="caption">${c.grade}年生</span></div><div class="caption">${escape(c.kana)} ／ ${ms.length?ms.length+'教材':'教材未登録'}</div>${ms.map(m=>`<label class="material-choice"><input type="checkbox" data-id="${escape(m.id)}" ${selected.includes(m.id)?'checked':''}><span>${escape(m.title)}</span></label>`).join('')}${!ms.length?`<p class="caption">${escape(c.examples.slice(0,3).join('・'))}</p>`:''}</div>`;}).join(''):'<div class="empty">見つかりませんでした。学年や検索条件を変えてください。</div>';$('catalog').scrollTop=scroll;}
 function renderSelection(){
  $('selectedCount').textContent=`${selected.length}教材`;
  $('selection').innerHTML=selected.map(id=>{
   const material=byId.get(id);
   const copies=materials.filter(item=>item.kanji===material.kanji);
   const label=material.kanji+(copies.length>1?' '+(copies.indexOf(material)+1):'');
   return `<li><button type="button" class="selected-chip" data-remove="${escape(id)}" title="${escape(material.title)}" aria-label="${escape(material.title)}を選択から外す">${escape(label)} <span aria-hidden="true">×</span></button></li>`;
  }).join('');
  $('selection').hidden=!selected.length;
  if(!flashcardMode)$('preview').disabled=!selected.length;
 }
 function picture(m){if(!$('pictures').checked||!m.image)return '';const c=m.imageCrop;const style=c?`style="--crop-w:${100/c.width}%;--crop-h:${100/c.height}%;--crop-x:${-100*c.x/c.width}%;--crop-y:${-100*c.y/c.height}%"`:'';return `<figure class="illustration ${c?'cropped':''}" ${style}><img src="${escape(m.image)}" alt="${escape(m.imageAlt)}"></figure>${m.imageNote?`<p class="image-note">${escape(m.imageNote)}</p>`:''}`;}
 function hintIdentity(material, position){
  const token=material.tokens[position];
  return JSON.stringify([material.id,position,token.ruby]);
 }

 function hintMarkup(material, token, position, className){
  if($('direction').value==='vertical')return `<span ${className} data-hint-anchor="${position}">${escape(token.text)}</span>`;
  const reading=[...token.ruby];
  const count=revealedHints.get(hintIdentity(material,position))??0;
  return `<span class="hint-token"><span ${className}>${escape(token.text)}</span><button type="button" class="hint-button" data-hint-position="${position}" aria-label="${escape(token.text)}の読みのヒント" ${count>=reading.length?'disabled':''}>?</button><span class="hint-reading">${escape(reading.slice(0,count).join(''))}</span></span>`;
 }

 function sentence(material, flashcard){
  const gradeOption=$('rubyGrade').value;
  const minimumGrade=gradeOption==='all'?0:Number(gradeOption.slice(6));
  return material.tokens.map((token, position)=>{
   if(!token.ruby)return escape(token.text);
   const target=token.text===material.kanji;
   const className=target?`class="target ${$('highlight').checked?'emphasis':''}"`:'';
   if(target&&flashcard)return hintMarkup(material,token,position,className);
   const show=target
    ? $('rubyTarget')?.checked
    : $('rubyOther').checked&&(!minimumGrade||[...token.text].some(character=>(gradeByKanji.get(character)??0)>=minimumGrade));
   const base=target?`<span class="target-base">${escape(token.text)}</span>`:escape(token.text);
   const rubyText=target?`<span class="target-ruby">${escape(token.ruby)}</span>`:escape(token.ruby);
   return `<ruby ${className}>${base}<rt ${show?'':'style="visibility:hidden" aria-hidden="true"'}>${rubyText}</rt></ruby>`;
  }).join('');
 }
 function card(material, forPrint=false){
  const flashcard=!forPrint&&flashcardMode;
  const grade=forPrint?'':`<span class="grade">${material.grade}年生</span>`;
  const direction=$('direction').value;
  const imageMarkup=picture(material);
  const sideImage=!forPrint&&direction==='vertical'&&imageMarkup;
  return `<article class="reading-card ${direction}${flashcard?' flashcard':''}" data-material="${escape(material.id)}">
   <div class="card-head"><span class="target-glyph">${escape(material.kanji)}</span>${grade}</div>
   <div class="reading-body${sideImage?' side-image':''}"><div class="text-wrap"><p class="sentence">${sentence(material,flashcard)}</p>${flashcard&&direction==='vertical'?'<div class="vertical-hints"></div>':''}</div>${sideImage?`<div class="side-illustration">${imageMarkup}</div>`:imageMarkup}</div>
  </article>`;
 }

 function positionVerticalHints(){
  const layer=$('cards').querySelector?.('.vertical-hints');
  if(!layer||!layer.getClientRects().length)return;
  const viewport=layer.getBoundingClientRect();
  const sentence=layer.previousElementSibling;
  const anchors=sentence.querySelectorAll('[data-hint-anchor]');
  const material=byId.get(layer.closest('article').dataset.material);
  if(!layer.children.length){
   for(const anchor of anchors){
    const position=Number(anchor.dataset.hintAnchor);
    const button=document.createElement('button');
    button.type='button';
    button.className='hint-button vertical-hint-button';
    button.dataset.hintPosition=String(position);
    layer.append(button);
    updateVerticalHint(button,material,position);
   }
  }
  for(const [i,anchor] of Array.from(anchors).entries()){
   const rect=anchor.getBoundingClientRect();
   const button=layer.children[i];
   button.style.left=`${rect.right-viewport.left+8}px`;
   button.style.top=`${(rect.top+rect.bottom)/2-viewport.top}px`;
   button.style.visibility=rect.right>=viewport.left&&rect.right+8+button.offsetWidth<=viewport.right+1?'visible':'hidden';
  }
 }

 function queueVerticalHints(){
  if(hintFrame)return;
  hintFrame=requestAnimationFrame(()=>{
   hintFrame=0;
   positionVerticalHints();
  });
 }

 function updateVerticalHint(button,material,position){
  const token=material.tokens[position];
  const letters=[...token.ruby];
  const count=revealedHints.get(hintIdentity(material,position))??0;
  const shown=letters.slice(0,count).join('');
  button.textContent=shown||'？';
  button.classList.toggle('has-reading',Boolean(shown));
  button.style.setProperty('--hint-length',String(count||1));
  button.setAttribute('aria-label',shown?`${token.text}のヒント ${shown}`:`${token.text}の読みのヒント`);
  button.disabled=count===letters.length;
 }

 function validHint(record){
  if(!record||!Number.isInteger(record.position))return false;
  const material=byId.get(record.materialId);
  const token=material?.tokens[record.position];
  return Boolean(token?.ruby&&token.text===material.kanji&&token.ruby===record.reading&&
   Number.isInteger(record.count)&&record.count>0&&record.count<=[...token.ruby].length);
 }

 function describeHint(record){
  const material=byId.get(record.materialId);
  const reading=readingDetails(record);
  const label=reading.type==='音読み'
   ? reading.label.replace(/[ぁ-ゖ]/g,character=>String.fromCharCode(character.charCodeAt(0)+96))
   : reading.label;
  return `<li>${escape(material.kanji)}（${escape(label)}）</li>`;
 }

 function readingDetails(record){
  const token=byId.get(record.materialId).tokens[record.position];
  const type=token.readingType==='on'?'音読み':token.readingType==='kun'?'訓読み':'読み';
  return { type, label:token.readingLabel||token.ruby };
 }

 function readingKey(record){
  const {type,label}=readingDetails(record);
  return JSON.stringify([byId.get(record.materialId).kanji,type,label]);
 }

 function groupHints(records){
  const grouped=new Map();
  for(const record of records){
   if(!validHint(record))continue;
   const key=readingKey(record);
   if(record.count>(grouped.get(key)?.count??0))grouped.set(key,record);
  }
  return [...grouped.values()];
 }

 function renderHintRecords(){
  const records=[...hintRecords.values()];
  $('hintRecordCount').textContent=`ヒントの記録（${records.length}件）`;
  $('hintRecords').innerHTML=records.length?records.map(describeHint).join(''):'<li>ヒントの記録はまだありません。</li>';
 }

 function revealHint(button){
  const material=byId.get(button.closest('article').dataset.material);
  const position=Number(button.dataset.hintPosition);
  const token=material.tokens[position];
  const identity=hintIdentity(material,position);
  const reading=[...token.ruby];
  const count=(revealedHints.get(identity)??0)+1;
  if(count>reading.length)return;
  const shown=reading.slice(0,count).join('');
  revealedHints.set(identity,count);
  if(button.classList?.contains('vertical-hint-button'))updateVerticalHint(button,material,position);
  else{
   button.nextElementSibling.textContent=shown;
   button.disabled=count===reading.length;
  }
  $('hintStatus').textContent=`${token.text}のヒント、${count}文字。 ${shown}`;
  const record={materialId:material.id,position,reading:token.ruby,count};
  const key=readingKey(record);
  const previousCount=hintRecords.get(key)?.count??0;
  if(count>previousCount)hintRecords.set(key,record);
  $('hintSaveNotice').hidden=roster.record(record);
  renderHintRecords();
 }
 function applyStyles(){document.documentElement.style.setProperty('--text-size',$('fontSize').value+'px');if($('imageSize'))document.documentElement.style.setProperty('--image-width',$('imageSize').value+'mm');}
 function renderCards(){applyStyles();$('rubyGradeField').hidden=!$('rubyOther').checked;$('rubyGrade').disabled=!$('rubyOther').checked;const all=$('view')?.value==='list';$('cards').innerHTML=sequence.length?(all?sequence:[sequence[index]]).map(id=>card(byId.get(id))).join(''):'<p class="empty">教材を選ぶと、ここに文章が表示されます。</p>';$('position').textContent=sequence.length?(all?`${sequence.length}教材`:`${index+1} / ${sequence.length}`):'0教材';$('prev').disabled=all||index===0||!sequence.length;$('next').disabled=all||index>=sequence.length-1||!sequence.length;$('reshuffle').disabled=$('order').value!=='random'||sequence.length<2;if(flashcardMode){$('reshuffle').hidden=$('reshuffle').disabled;queueVerticalHints();}}
 function updateSelection(){syncSequence();renderCatalog();renderSelection();renderCards();if(!flashcardMode)save();}
 function header(page,studentName,compact){const s=document.createElement('section');s.className=compact?'paper paper-compact':'paper';s.innerHTML=`<header class="paper-header"><h2>漢字の読み分け</h2><div class="paper-meta"><span>名前：${escape(studentName||'')||'＿＿＿＿＿＿＿＿'}</span><span>日付：＿＿月＿＿日</span></div></header><div class="paper-content"></div><footer class="paper-footer">${page}</footer>`;return s;}
 async function settleImages(root){let failed=false;await Promise.all([...root.querySelectorAll('img')].map(img=>new Promise(resolve=>{if(img.complete){if(!img.naturalWidth)failed=true;resolve();return;}const timer=setTimeout(()=>{failed=true;resolve();},15000);img.onload=()=>{clearTimeout(timer);resolve();};img.onerror=()=>{clearTimeout(timer);failed=true;resolve();};})));if(document.fonts)await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return !failed;}
 function overflows(el){return el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1;}
 function fitVertical(item,content){if(!item.classList.contains('vertical'))return;const sentence=item.querySelector('.sentence'),wrap=item.querySelector('.text-wrap');let height=sentence.clientHeight;const wrapAllowance=Math.max(0,wrap.clientHeight-height);const limit=content.clientHeight-110;while((sentence.scrollWidth>sentence.clientWidth+1||wrap.scrollWidth>wrap.clientWidth+1)&&height+16<=limit){height+=16;sentence.style.height=height+'px';wrap.style.height=(height+wrapAllowance)+'px';}}
 async function buildPreview(ids=sequence, {studentName=$('studentName')?.value, orientation=$('paper')?.value, focus=$('preview'), pageCountSetting=$('perPage')?.value??'auto', compact=false}={}){if(!ids.length)return;previewReturn=focus;const serial=++previewSerial;document.body.classList.remove('print-ready');document.body.classList.add('preview');$('printWorkspace').hidden=false;$('print').disabled=true;$('printNotice').className='';$('printNotice').textContent='印刷の収まりを確認しています…';$('pages').innerHTML='';const landscape=orientation==='landscape';document.documentElement.style.setProperty('--page-width',landscape?'297mm':'210mm');document.documentElement.style.setProperty('--page-height',landscape?'210mm':'297mm');$('pageStyle').textContent=`@page{size:A4 ${landscape?'landscape':'portrait'};margin:0}`;applyStyles();window.scrollTo(0,0);let p=header(1,studentName,compact);$('pages').append(p);let content=p.querySelector('.paper-content'),count=0,error='';const per=pageCountSetting==='auto'?Infinity:Number(pageCountSetting);
  for(const id of ids){if(serial!==previewSerial)return;let holder=document.createElement('div');holder.innerHTML=card(byId.get(id),true);const item=holder.firstElementChild;if(count>=per){p=header($('pages').children.length+1,studentName,compact);$('pages').append(p);content=p.querySelector('.paper-content');count=0;}content.append(item);if(!await settleImages(item)){error='画像を読み込めませんでした。通信状態または画像ファイルを確認してください。';break;}
   fitVertical(item,content);
   if(overflows(content)&&count>0){item.remove();p=header($('pages').children.length+1,studentName,compact);$('pages').append(p);content=p.querySelector('.paper-content');content.append(item);count=0;}
   if(overflows(content)||[...item.querySelectorAll('.text-wrap,.sentence')].some(overflows)){error=`「${byId.get(id).title}」が用紙に収まりません。文字・イラストを小さくするか、用紙の向きを変えてください。`;break;}count++;
  }
  if(serial!==previewSerial)return;const pages=[...$('pages').children];pages.forEach((page,i)=>page.querySelector('.paper-footer').textContent=`${i+1} / ${pages.length}`);$('pages').dataset.pageCount=pages.length;
  if(error){$('printNotice').className='print-error';$('printNotice').textContent=error;return;}
  document.body.classList.add('print-ready');$('print').disabled=false;$('printNotice').textContent=`${ids.length}教材 ／ ${pages.length}ページ。${flashcardMode?'':'教材の順番は現在の提示順です。'}`;
 }
 function openPreview(ids,options){
  return buildPreview(ids,options).catch(error=>{
   $('printNotice').className='print-error';
   $('printNotice').textContent='プレビューを作成できませんでした：'+error.message;
  });
 }
 function bind(){for(const id of ['search','grade','sort','registered'])$(id).addEventListener(id==='search'?'input':'change',renderCatalog);
  $('catalog').addEventListener('change',e=>{const id=e.target.dataset.id;if(!byId.has(id))return;if(e.target.checked){if(!selected.includes(id))selected.push(id);}else selected=selected.filter(x=>x!==id);updateSelection();});
  $('selectVisible').onclick=()=>{const ks=new Set(filtered().map(c=>c.kanji));for(const c of filtered())for(const m of materials.filter(m=>m.kanji===c.kanji))if(ks.has(m.kanji)&&!selected.includes(m.id))selected.push(m.id);updateSelection();};
  $('clear').onclick=()=>{selected=[];updateSelection();};
  $('selection').onclick=event=>{
   const button=event.target.closest('[data-remove]');
   if(!button)return;
   selected=selected.filter(id=>id!==button.dataset.remove);
   updateSelection();
  };
  if(flashcardMode){
   window.addEventListener('resize',queueVerticalHints);
   $('cards').addEventListener('scroll',queueVerticalHints,true);
   document.fonts?.ready.then(queueVerticalHints);
  }
  if(flashcardMode)$('cards').addEventListener('click',event=>{
   const button=event.target.closest('[data-hint-position]');
   if(button)revealHint(button);
  });
  for(const id of controls)$(id).addEventListener('change',()=>{
   if(id==='order')syncSequence(true);
   renderCards();
   if(!flashcardMode)save();
  });
  $('reshuffle').onclick=()=>{syncSequence(true);renderCards();};$('prev').onclick=()=>{if(index>0){index--;renderCards();}};$('next').onclick=()=>{if(index<sequence.length-1){index++;renderCards();}};
  if(!flashcardMode)$('preview').onclick=()=>openPreview();
  $('closePreview').onclick=()=>{previewSerial++;document.body.classList.remove('preview','print-ready');$('printWorkspace').hidden=true;previewReturn?.focus();};
  $('print').onclick=()=>{if(document.body.classList.contains('print-ready'))window.print();};
  document.addEventListener('keydown',e=>{if(e.target.closest('button,input,select')||$('practice').hidden||document.body.classList.contains('preview'))return;if(e.key==='ArrowLeft')$('prev').click();if(e.key==='ArrowRight')$('next').click();});
 }
 async function init(){try{if(location.protocol==='file:')throw Error('このアプリは教材JSONを読み込みます。フォルダー内の「ローカル起動.cmd」で起動するか、フォルダー一式をWebサーバーに公開してください。');const results=await Promise.all(['data/catalog.json','data/materials.json?v=7'].map(async p=>{const r=await fetch(p,{cache:'no-cache'});if(!r.ok)throw Error(p+' を読み込めません');return r.json();}));catalog=results[0].kanji;materials=results[1].materials;if(!Array.isArray(catalog)||!Array.isArray(materials))throw Error('教材ファイルの形式を確認してください。');const ids=new Set();for(const m of materials){if(!m.id||ids.has(m.id)||!Array.isArray(m.tokens)||m.tokens.map(t=>t.text).join('')!==m.text||!catalog.some(c=>c.kanji===m.kanji)||m.tokens.some(t=>t.text.includes(m.kanji)&&t.text!==m.kanji))throw Error('教材のID・本文・対象漢字の区切りを確認してください。');if(m.image&&!/^images\/[\w.\/-]+$/.test(m.image))throw Error('画像はimagesフォルダーの相対パスで指定してください。');ids.add(m.id);}
  gradeByKanji=new Map(catalog.map(entry=>[entry.kanji,entry.grade]));
  byId=new Map(materials.map(material=>[material.id,material]));
  selected=flashcardMode?[]:materials.map(material=>material.id);
  restore();syncSequence(true);bind();renderCatalog();renderSelection();renderCards();
  $('catalogCount').textContent=`${catalog.length.toLocaleString()}字 ／ ${materials.length}教材`;
  if(flashcardMode){
   const defaults=settings();
   roster=window.startFlashcardRoster({
    byId,escape,describeHint,groupHints,openPreview,
    readSettings:settings,
    normalizeSettings:values=>normalizeSettings(values,defaults),
    editSettings(values){applySettings(normalizeSettings(values,defaults));renderCards();},
    chooseMaterials(ids){
     if(ids){selected=ids.filter(id=>byId.has(id));updateSelection();}
     return [...selected];
    },
    startPractice(ids,values){
     applySettings(normalizeSettings(values,defaults));
     selected=ids.filter(id=>byId.has(id));sequence=[];index=0;
     syncSequence(true);renderCards();renderHintRecords();
    },
    stopPractice(){
     revealedHints.clear();hintRecords.clear();
     $('hintSaveNotice').hidden=true;$('hintStatus').textContent='';$('hintHistory').open=false;
    }
   });
  }
  $('main').hidden=false;$('loadStatus').hidden=true;
 }catch(e){$('loadStatus').textContent='教材を開けませんでした。\n'+e.message;}}
 init();
})();
