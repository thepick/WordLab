const Library = (() => {
 const id = value => typeof value==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(value);
 const object = value => !!value && typeof value==='object' && !Array.isArray(value);
 const shape = (value,keys) => object(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
 const check = (ok,message='Invalid folder organization.') => {if(!ok)throw Error(message);};
 const empty = () => ({v:1,folders:[],placements:{}});
 const compare = (a,b) => a<b?-1:a>b?1:0;
 function validate(value) {
  check(shape(value,['v','folders','placements',...(object(value) && Object.hasOwn(value,'folderOrder')?['folderOrder']:[]),...(object(value) && Object.hasOwn(value,'setOrder')?['setOrder']:[])]) && value.v===1 && Array.isArray(value.folders) && value.folders.length<=500 && object(value.placements) && Object.keys(value.placements).length<=10000);
  const seen=new Map(),siblings=new Set(),folders=[];
  for(const row of value.folders){
   check(shape(row,['id','parentId','name',...(object(row) && Object.hasOwn(row,'color')?['color']:[])]) && id(row.id) && row.id.startsWith('f_') && (row.parentId===null || id(row.parentId)) && typeof row.name==='string');
   const name=row.name.normalize('NFC').trim();
   check(name.length>0 && [...name].length<=80 && !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(row.name),'Enter a folder name of 1–80 characters without control characters.');
   check(!seen.has(row.id),'Folder IDs must be unique.');
   const key=JSON.stringify([row.parentId,name.toLowerCase()]);check(!siblings.has(key),'A folder with this name already exists here.');siblings.add(key);
   const next={id:row.id,parentId:row.parentId,name};if(Object.hasOwn(row,'color')){check(typeof row.color==='string' && /^#[0-9a-f]{6}$/i.test(row.color),'Choose a valid folder color.');next.color=row.color.toLowerCase();}seen.set(row.id,next);folders.push(next);
  }
  for(const folder of folders){
   let current=folder,depth=0;const visited=new Set();
   while(current){check(!visited.has(current.id),'A folder cannot contain itself.');visited.add(current.id);check(++depth<=8,'Folders can be nested up to eight levels.');
    if(current.parentId===null)break;check(seen.has(current.parentId),'The parent folder no longer exists.');current=seen.get(current.parentId);
   }
  }
  const placements={};
  for(const key of Object.keys(value.placements).sort(compare)){check(id(key) && typeof value.placements[key]==='string' && seen.has(value.placements[key]),'A set refers to an unavailable folder.');Object.defineProperty(placements,key,{value:value.placements[key],enumerable:true,writable:true,configurable:true});}
  const result={v:1,folders:folders.sort((a,b)=>compare(a.id,b.id)),placements};
  if(Object.hasOwn(value,'folderOrder')){check(Array.isArray(value.folderOrder) && value.folderOrder.length<=folders.length && new Set(value.folderOrder).size===value.folderOrder.length && value.folderOrder.every(id=>seen.has(id)),'Folder order must contain unique, available folders.');result.folderOrder=[...value.folderOrder];}
  if(Object.hasOwn(value,'setOrder')){check(Array.isArray(value.setOrder) && value.setOrder.length<=10000 && value.setOrder.every(id) && new Set(value.setOrder).size===value.setOrder.length,'Set order must contain unique, valid set IDs.');result.setOrder=[...value.setOrder];}
  return result;
 }
 function path(snapshot,folderId){
  if(folderId===null)return[];
  const byId=new Map(snapshot.folders.map(f=>[f.id,f])),out=[],seen=new Set();let current=folderId;
  while(current!==null){check(!seen.has(current),'A folder cannot contain itself.');seen.add(current);const row=byId.get(current);check(row,'This folder is unavailable.');out.unshift({...row});current=row.parentId;check(out.length<=8);}
  return out;
 }
 function apply(snapshot,operation){
  const result=validate(snapshot),types={createFolder:['type','id','parentId','name'],renameFolder:['type','id','name'],moveFolder:['type','id','parentId'],deleteFolder:['type','id'],moveSets:['type','setIds','folderId'],reorderFolders:['type','parentId','folderIds'],setFolderColor:['type','id','color'],reorderSets:['type','folderId','setIds']};
  check(object(operation) && Object.hasOwn(types,operation.type) && shape(operation,types[operation.type]));
  if(operation.type==='reorderSets'){
   check(operation.folderId===null || result.folders.some(folder=>folder.id===operation.folderId),'Choose an available destination folder.');
   check(Array.isArray(operation.setIds) && operation.setIds.length>0 && operation.setIds.length<=10000 && operation.setIds.every(id) && new Set(operation.setIds).size===operation.setIds.length && operation.setIds.every(id=>folderOf(result,id)===operation.folderId),'Set order must contain unique sets from this folder.');
   const ordered=new Set(operation.setIds),members=Object.keys(result.placements).filter(id=>result.placements[id]===operation.folderId);
   check(operation.folderId===null || members.length===operation.setIds.length && members.every(id=>ordered.has(id)),'Set order must include every set in this folder.');
   result.setOrder=[...(result.setOrder || []).filter(id=>!ordered.has(id)),...operation.setIds];
  }else if(operation.type==='reorderFolders'){
   check(operation.parentId===null || result.folders.some(folder=>folder.id===operation.parentId),'Choose an available parent folder.');
   const siblings=new Set(result.folders.filter(folder=>folder.parentId===operation.parentId).map(folder=>folder.id));
   check(Array.isArray(operation.folderIds) && operation.folderIds.length===siblings.size && siblings.size>0 && new Set(operation.folderIds).size===siblings.size && operation.folderIds.every(id=>siblings.has(id)),'Folder order must include every sibling exactly once.');
   result.folderOrder=[...(result.folderOrder || []).filter(id=>!siblings.has(id)),...operation.folderIds];
  }else if(operation.type==='moveSets'){
   check(Array.isArray(operation.setIds) && operation.setIds.length>0 && operation.setIds.length<=10000 && operation.setIds.every(id));
   check(operation.folderId===null || result.folders.some(f=>f.id===operation.folderId),'Choose an available destination folder.');
   if(result.setOrder){const changed=new Set(operation.setIds.filter(id=>folderOf(result,id)!==operation.folderId));result.setOrder=result.setOrder.filter(id=>!changed.has(id));}
   for(const setId of new Set(operation.setIds)){if(operation.folderId===null)delete result.placements[setId];else Object.defineProperty(result.placements,setId,{value:operation.folderId,enumerable:true,writable:true,configurable:true});}
  }else if(operation.type==='createFolder')result.folders.push({id:operation.id,parentId:operation.parentId,name:operation.name});
  else{
   const folder=result.folders.find(f=>f.id===operation.id);check(folder,'This folder is unavailable.');
   if(operation.type==='setFolderColor'){if(operation.color===null)delete folder.color;else folder.color=operation.color;}
   if(operation.type==='renameFolder')folder.name=operation.name;
   if(operation.type==='moveFolder')folder.parentId=operation.parentId;
   if(operation.type==='deleteFolder'){
    check(!result.folders.some(f=>f.parentId===folder.id) && !Object.values(result.placements).includes(folder.id),'Move the sets and subfolders out before deleting this folder.');
    result.folders=result.folders.filter(f=>f.id!==folder.id);if(result.folderOrder)result.folderOrder=result.folderOrder.filter(id=>id!==folder.id);
   }
  }
  return validate(result);
 }
 function sortFolders(snapshot,folders){
  const order=snapshot.folderOrder || [],ranks=new Map(order.map((id,index)=>[id,index])),collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
  return [...folders].sort((a,b)=>(ranks.get(a.id) ?? order.length)-(ranks.get(b.id) ?? order.length) || collator.compare(a.name,b.name) || compare(a.id,b.id));
 }
 function sortSets(snapshot,lists,idOf=list=>list.id){
  const order=snapshot.setOrder || [],ranks=new Map(order.map((id,index)=>[id,index])),collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
  return [...lists].sort((a,b)=>(ranks.get(idOf(a)) ?? order.length)-(ranks.get(idOf(b)) ?? order.length) || collator.compare(a.name,b.name) || compare(a.id,b.id));
 }
 const equal = (a,b) => JSON.stringify(validate(a))===JSON.stringify(validate(b));
 const folderOf=(snapshot,setId)=>Object.hasOwn(snapshot.placements,setId)?snapshot.placements[setId]:null;
 return {empty,validate,apply,path,equal,folderOf,sortFolders,sortSets};
})();
if(typeof module==='object' && module.exports)module.exports=Library;
