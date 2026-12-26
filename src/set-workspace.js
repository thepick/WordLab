const spellingDrafts = new Map();
let spellingDraftOwner = null;
function hasSpellingDrafts(list){return !!list && spellingDrafts.size>0 && spellingDraftOwner===state && [...spellingDrafts.keys()].some(key=>JSON.parse(key)[0]===list.id);}

// Reset replaces the owner and invalidates every in-flight operation.
const teacherSaves=new Map();
function privateWorkspace(list){
 const owner=state, {root,token}=ai;
 const current=()=>state===owner && ai.root===root && ai.token===token && owner.lists.includes(list);
 return {owner,root,token,current,list};
}
function resetPrivateWorkspace(){
 teacherSaves.clear();
 spellingDrafts.clear();
 spellingDraftOwner=null;
}
