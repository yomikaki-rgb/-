'use strict';

window.startFlashcardRoster = ({ byId, escape, chooseMaterials, startPractice, stopPractice, describeHint, groupHints, openPreview, readSettings, normalizeSettings, editSettings }) => {
 const $ = id => document.getElementById(id);
 const storageKey = 'kanji-yomiwake-roster-v1';
 const backupType = 'kanji-yomiwake-student';
 const uid = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
 const uniqueIds = ids => [...new Set(ids.filter(id => typeof id === 'string'))];
 const screens = ['rosterHome','setEditor','practice','setRecordsPanel'];
 let roster = { students: [], activeStudentId: null };
 let editingId = null;
 let recordsContext = null;
 let practice = null;

 function getRoster() {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return { students: [], activeStudentId: null };
  const value = JSON.parse(raw);
  if (!Array.isArray(value.students)) throw Error('生徒の保存データを読み込めませんでした。');
  return value;
 }

 function notice(message) {
  $('rosterNotice').hidden = !message;
  $('rosterNotice').textContent = message;
 }

 function update(change) {
  const next = getRoster();
  change(next);
  localStorage.setItem(storageKey, JSON.stringify(next));
  roster = next;
 }

 function attempt(change) {
  try {
   update(change);
   notice('');
   return true;
  } catch (error) {
   notice(error.message || '保存できませんでした。ブラウザーの保存設定を確認してください。');
   return false;
  }
 }

 function activeStudent(data = roster) {
  return data.students.find(student => student.id === data.activeStudentId) ?? data.students[0];
 }

 function findSet(data, studentId, setId) {
  return data.students.find(student => student.id === studentId)?.sets.find(set => set.id === setId);
 }

 function show(...visible) {
  for (const id of screens) $(id).hidden = !visible.includes(id);
  window.scrollTo(0,0);
 }

 function home() {
  stopPractice();
  practice = null;
  renderHome();
  show('rosterHome');
 }

 function renderHome() {
  const student = activeStudent();
  $('studentList').innerHTML = roster.students.map(entry =>
   `<button type="button" data-student="${escape(entry.id)}" aria-pressed="${entry.id===student?.id}" class="${entry.id===student?.id?'primary':''}">${escape(entry.name)}</button>`
  ).join('') || '<p class="muted">生徒を登録してください。</p>';
  for (const id of ['newSet','deleteStudent','exportStudent']) $(id).disabled = !student;
  $('setsTitle').textContent = student ? `${student.name}さんの練習セット` : '練習セット';
  $('setsList').innerHTML = student?.sets.map(set => {
   const materialCount = set.materialIds.filter(id => byId.has(id)).length;
   const hintCount = groupHints(set.sessions.flatMap(session => session.records)).length;
   return `<article class="practice-set" data-set="${escape(set.id)}">
    <h3>${escape(set.name)}</h3><p class="muted">${materialCount}教材</p>
    <div class="toolbar"><button class="primary" data-action="practice" ${materialCount?'':'disabled'}>練習開始</button><button data-action="edit">編集</button><button data-action="delete">削除</button></div>
    <button data-action="records">ヒントの記録（${hintCount}件）</button>
   </article>`;
  }).join('') || '<p class="empty">練習セットがありません。</p>';
 }

 function openEditor(set) {
  editingId = set?.id ?? null;
  $('chooseTitle').textContent = set ? '練習セットを編集' : '練習セットを作る';
  $('setName').value = set?.name ?? '';
  $('search').value = '';
  $('setNotice').hidden = true;
  editSettings(set?.settings);
  chooseMaterials(set?.materialIds ?? []);
  show('setEditor');
  $('setName').focus();
 }

 function showRecords(student, set) {
  recordsContext = {studentId:student.id, setId:set.id};
  $('setRecordsTitle').textContent = `${set.name}のヒントの記録`;
  $('recordScope').value = 'latest';
  renderRecords(set);
  show('setRecordsPanel');
  $('setRecordsTitle').focus();
 }

 function renderRecords(set) {
  const sessions = $('recordScope').value === 'all' ? [...set.sessions].reverse() : set.sessions.slice(-1);
  $('setRecords').innerHTML = sessions.map(session => {
   const date = new Date(session.startedAt).toLocaleString('ja-JP');
   const hints = groupHints(session.records).map(describeHint).join('');
   return `<section><h3>${escape(date)}</h3><ul>${hints||'<li>ヒントの使用はありません。</li>'}</ul></section>`;
  }).join('') || '<p>まだ練習の記録がありません。</p>';
  const hinted = uniqueIds(sessions.flatMap(session => materialIdsWithHints(session))).filter(id => byId.has(id));
  const inSet = set.materialIds.filter(id => hinted.includes(id));
  const cards = [...inSet,...hinted.filter(id => !inSet.includes(id))];
  $('hintPrintOptions').hidden = !cards.length;
  $('hintPrint').disabled = !cards.length;
  $('hintPrintChoices').innerHTML = cards.map(id => {
   const material = byId.get(id);
   return `<label class="check"><input type="checkbox" value="${escape(id)}" checked>${escape(material.title)}</label>`;
  }).join('');
 }

 function materialIdsWithHints(session){
  const savedIds = Array.isArray(session.hintMaterialIds) ? session.hintMaterialIds : [];
  return uniqueIds([...savedIds,...session.records.map(record=>record?.materialId)]);
 }

 function download(student) {
  const data = JSON.stringify({ type: backupType, version: 1, student }, null, 2);
  const blobUrl = URL.createObjectURL(new Blob([data], { type:'application/json' }));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = '読み分け-'+student.name.replace(/[<>:"/\\|?*]/g,'_')+'.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
 }

 function readBackup(data) {
  if (data?.type !== backupType || data.version !== 1 || typeof data.student?.name !== 'string' || !data.student.name.trim() || !Array.isArray(data.student.sets)) {
   throw Error('漢字の読み分けで保存した生徒のファイルを選んでください。');
  }
  const student = { id:uid(), name:data.student.name.trim().slice(0,40), sets:[] };
  for (const set of data.student.sets) {
   if (typeof set?.name !== 'string' || !set.name.trim() || !Array.isArray(set.materialIds)) continue;
   const sessions = Array.isArray(set.sessions) ? set.sessions.filter(session =>
    session && Array.isArray(session.records) && Number.isFinite(Date.parse(session.startedAt))
   ).map(session => ({
    id:uid(),startedAt:session.startedAt,records:groupHints(session.records),
    hintMaterialIds:materialIdsWithHints(session)
   })) : [];
   student.sets.push({ id:uid(), name:set.name.trim().slice(0,60), materialIds:uniqueIds(set.materialIds), settings:normalizeSettings(set.settings), sessions });
  }
  return student;
 }

 $('studentForm').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('newStudentName');
  const name = input.value.trim();
  if (!name) return input.focus();
  const student = { id:uid(), name, sets:[] };
  if (!attempt(data => { data.students.push(student); data.activeStudentId = student.id; })) return;
  input.value = '';
  renderHome();
 });

 $('studentList').addEventListener('click', event => {
  const button = event.target.closest('[data-student]');
  if (button && attempt(data => { data.activeStudentId = button.dataset.student; })) renderHome();
 });
 $('deleteStudent').onclick = () => {
  const student = activeStudent();
  if (!student || !confirm(`「${student.name}」さんと、その練習セット・ヒント記録を削除しますか？`)) return;
  if (attempt(data => {
   data.students = data.students.filter(entry => entry.id !== student.id);
   if (data.activeStudentId === student.id) data.activeStudentId = data.students[0]?.id ?? null;
  })) renderHome();
 };
 $('exportStudent').onclick = () => { const student = activeStudent(); if (student) download(student); };
 $('importStudent').onclick = () => $('studentFile').click();
 $('studentFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
   const student = readBackup(JSON.parse(await file.text()));
   if (attempt(data => { data.students.push(student); data.activeStudentId = student.id; })) renderHome();
  } catch (error) {
   notice(error.message);
  } finally {
   event.target.value = '';
  }
 });

 let editorStudentId = null;
 $('newSet').onclick = () => { editorStudentId = activeStudent()?.id; openEditor(); };
 $('cancelSet').onclick = home;
 $('setForm').addEventListener('submit', event => {
  event.preventDefault();
  const name = $('setName').value.trim();
  if (!name) return $('setName').focus();
  const materialIds = chooseMaterials();
  if (!materialIds.length) {
   $('setNotice').textContent = '練習する教材を1つ以上選んでください。';
   $('setNotice').hidden = false;
   return;
  }
  const settings = readSettings();
  if (attempt(data => {
   const student = data.students.find(entry => entry.id === editorStudentId);
   if (!student) throw Error('生徒の登録が見つかりません。');
   if (editingId) {
    const set = student.sets.find(entry => entry.id === editingId);
    if (!set) throw Error('練習セットが見つかりません。');
    Object.assign(set,{ name, materialIds, settings });
   } else {
    student.sets.push({ id:uid(), name, materialIds, settings, sessions:[] });
   }
  })) home();
 });

 $('setsList').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const student = activeStudent();
  const set = student?.sets.find(entry => entry.id === button.closest('[data-set]').dataset.set);
  if (!set) return;
  switch (button.dataset.action) {
   case 'edit':
    editorStudentId = student.id;
    openEditor(set);
    break;
   case 'delete':
    if (confirm(`「${set.name}」とヒント記録を削除しますか？`) && attempt(data => {
     const entry = data.students.find(item => item.id === student.id);
     if (entry) entry.sets = entry.sets.filter(item => item.id !== set.id);
    })) renderHome();
    break;
   case 'records':
    showRecords(student,set);
    break;
   case 'practice': {
    const session = { id:uid(), startedAt:new Date().toISOString(), records:[], hintMaterialIds:[] };
    if (!attempt(data => {
     const entry = findSet(data,student.id,set.id);
     if (!entry) throw Error('練習セットが見つかりません。');
     entry.sessions.push(session);
    })) return;
    practice = { studentId:student.id, setId:set.id, sessionId:session.id };
    $('practiceTitle').textContent = `${student.name}さん ／ ${set.name}`;
    startPractice(set.materialIds,set.settings);
    show('practice');
    $('practiceTitle').focus();
    break;
   }
  }
 });
 $('leavePractice').onclick = home;
 $('closeRecords').onclick = home;
 $('recordScope').onchange = () => {
  if(!recordsContext)return;
  const set = findSet(roster,recordsContext.studentId,recordsContext.setId);
  if (set) renderRecords(set);
  else{
   $('setRecords').textContent='練習セットが見つかりません。';
   $('hintPrintOptions').hidden=true;
  }
 };
 $('hintPrintChoices').onchange=()=>{
  $('hintPrint').disabled=!$('hintPrintChoices').querySelector('input:checked');
 };
 $('hintPrint').onclick=()=>{
  if(!recordsContext)return;
  const student=roster.students.find(entry=>entry.id===recordsContext.studentId);
  const set=student?.sets.find(entry=>entry.id===recordsContext.setId);
  const ids=[...$('hintPrintChoices').querySelectorAll('input:checked')].map(input=>input.value);
  if(!set||!ids.length)return;
  editSettings(set.settings);
  const pageCountSetting=$('hintPrintPerPage').value;
  openPreview(ids,{studentName:student.name,orientation:$('hintPrintPaper').value,focus:$('hintPrint'),pageCountSetting,compact:pageCountSetting==='4'});
 };
 window.addEventListener('storage', event => {
  if (event.key !== storageKey) return;
  try {
   roster = getRoster();
   if (!$('rosterHome').hidden) renderHome();
  } catch (error) { notice(error.message); }
 });

 try {
  roster = getRoster();
  const oldRecords = groupHints(JSON.parse(localStorage.getItem('kanji-yomiwake-hints-v1') ?? '[]'));
  if (oldRecords.length) {
   $('oldRecords').innerHTML = oldRecords.map(describeHint).join('');
   $('oldHistory').hidden = false;
  }
 } catch (error) { notice(error.message); }
 renderHome();

 return {
  record(hint) {
   if (!practice) return false;
   return attempt(data => {
    const set = findSet(data,practice.studentId,practice.setId);
    const session = set?.sessions.find(entry => entry.id === practice.sessionId);
    if (!session) throw Error('練習の記録を保存できませんでした。');
    session.hintMaterialIds = uniqueIds([...materialIdsWithHints(session),hint.materialId]);
    session.records = groupHints([...session.records,hint]);
   });
  }
 };
};
