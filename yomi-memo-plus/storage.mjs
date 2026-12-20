const NAME = 'yomimemo-plus-v1';
let connection;

function request(r) {
  return new Promise((resolve,reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export function openStorage() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('books', {keyPath:'id'});
      db.createObjectStore('originals');
      const marks = db.createObjectStore('marks', {keyPath:['book','page']});
      marks.createIndex('book','book');
      const reading=db.createObjectStore('reading',{keyPath:['book','page']});
      reading.createIndex('book','book');
      db.createObjectStore('settings');
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('別の画面で本棚が開いています。'));
  }).catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}
async function read(store, get) {
  const db = await openStorage();
  return request(get(db.transaction(store).objectStore(store)));
}
async function write(stores, operation) {
  const db = await openStorage();
  let tx;
  try { tx=db.transaction(stores,'readwrite',{durability:'strict'}); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    tx=db.transaction(stores,'readwrite');
  }
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('保存を完了できませんでした。'));
  });
  try { operation(tx); }
  catch (error) {
    tx.abort();
    await done.catch(() => {});
    throw error;
  }
  return done;
}
export const listBooks = () => read('books',s=>s.getAll());
export const listFolders = async () => (await read('settings',s=>s.get('folders'))) ?? [];
export const original = id => read('originals',s=>s.get(id));
export const readMarks = async (id,page) => (await read('marks',s=>s.get([id,page])))?.items ?? [];
export const readTracker = () => read('settings',s=>s.get('tracker'));
export const readReading = async (id,page) => {
  const item=await read('reading',s=>s.get([id,page]));
  return item?.content ?? item?.lines;
};
export function saveReading(book,page,content) {
  return write(['reading'],tx=>tx.objectStore('reading').put({book,page,content}));
}
async function scanBookMarks(book,visit) {
  const db = await openStorage();
  const tx = db.transaction('marks');
  return new Promise((resolve,reject)=>{
    const cursor = tx.objectStore('marks').index('book').openCursor(IDBKeyRange.only(book));
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve();
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      visit(row.value);
      row.continue();
    };
  });
}
export async function readBookNotes(book) {
  const byPage = new Map();
  await scanBookMarks(book,({page,items})=>{
    const notes = items.filter(item=>item.type==='note');
    if (notes.length) byPage.set(page,notes);
  });
  return byPage;
}
export async function readNotePages(book) {
  const pages = new Set();
  await scanBookMarks(book,({page,items})=>{
    if (items.some(item=>item.type==='note')) pages.add(page);
  });
  return pages;
}
export function addBook(book,blob) {
  return write(['books','originals'],tx => {
    tx.objectStore('books').add(book);
    tx.objectStore('originals').add(blob,book.id);
  });
}
async function updateBook(id,update) {
  let changed=false;
  await write(['books'],tx=>{
    const store=tx.objectStore('books');
    const get=store.get(id);
    get.onsuccess=()=>{
      if (!get.result) return;
      store.put(update(get.result));
      changed=true;
    };
  });
  return changed;
}
export function saveBook(book) {
  return updateBook(book.id,current=>({...current,last:book.last,
    bookmark:book.bookmark,swipeAxis:book.swipeAxis,updated:Math.max(current.updated ?? 0,book.updated ?? 0)}));
}
export function renameBook(id,name) {
  return updateBook(id,current=>({...current,name}));
}
export function saveFolder(folder) {
  return write(['settings'],tx=>{
    const store=tx.objectStore('settings'), request=store.get('folders');
    request.onsuccess=()=>{
      const folders=request.result ?? [];
      store.put([...folders.filter(item=>item.id!==folder.id),folder],'folders');
    };
  });
}
export function moveBook(id,folderId) {
  return write(['books','settings'],tx=>{
    const books=tx.objectStore('books'), folders=tx.objectStore('settings').get('folders');
    folders.onsuccess=()=>{
      if (folderId && !(folders.result||[]).some(folder=>folder.id===folderId)) { tx.abort(); return; }
      const request=books.get(id);
      request.onsuccess=()=>{
        if (!request.result) { tx.abort(); return; }
        books.put({...request.result,folderId});
      };
    };
  });
}
export function deleteFolder(id) {
  return write(['settings','books'],tx=>{
    const settings=tx.objectStore('settings'), request=settings.get('folders');
    request.onsuccess=()=>settings.put((request.result||[]).filter(folder=>folder.id!==id),'folders');
    const cursor=tx.objectStore('books').openCursor();
    cursor.onsuccess=()=>{
      const row=cursor.result;
      if (!row) return;
      if (row.value.folderId===id) row.update({...row.value,folderId:null});
      row.continue();
    };
  });
}
export function saveTracker(tracker) {
  return write(['settings'],tx => tx.objectStore('settings').put(tracker,'tracker'));
}
export function saveMarks(book,page,items) {
  return write(['marks'],tx => {
    const store = tx.objectStore('marks');
    if (items.length) store.put({book,page,items});
    else store.delete([book,page]);
  });
}
export function deleteBook(id) {
  return write(['books','originals','marks','reading'],tx => {
    tx.objectStore('books').delete(id);
    tx.objectStore('originals').delete(id);
    for (const name of ['marks','reading']) {
      const store=tx.objectStore(name);
      const cursor=store.index('book').openKeyCursor(IDBKeyRange.only(id));
      cursor.onsuccess=()=>{
        if (!cursor.result) return;
        store.delete(cursor.result.primaryKey);
        cursor.result.continue();
      };
    }
  });
}

export function storageMessage(error) {
  if (error?.name === 'QuotaExceededError') return '端末の保存容量が不足しています。空き容量を確認してください。';
  return '端末に保存できませんでした。ブラウザの設定と空き容量を確認してください。';
}
