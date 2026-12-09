const dbName='drop-permit-303';
let opened;
function database(){
  if(!opened) opened=new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('takes',{keyPath:'id'});
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  }).catch(error=>{opened=null;throw error;});
  return opened;
}
async function transaction(mode,action){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('takes',mode);
    const req=action(tx.objectStore('takes'));
    tx.oncomplete=()=>resolve(req.result);
    tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}
export const saveTake=take=>transaction('readwrite',store=>store.put(take));
export const readTakes=async()=>(await transaction('readonly',store=>store.getAll())).sort((a,b)=>b.created-a.created);
export function pref(key,fallback){try{return JSON.parse(localStorage.getItem('dp303.'+key))??fallback;}catch{return fallback;}}
export function setPref(key,value){try{localStorage.setItem('dp303.'+key,JSON.stringify(value));return true;}catch{return false;}}
