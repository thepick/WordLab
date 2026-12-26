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

let sharing = {list:null, records:null};
let publishing = false;
let studentLinkCopyTimer;
let pendingGeneration = null;
let workspaceEdit = null;
let workspaceSaveTimer;
const workspaceHomes = new Map();
let workspaceVocabularySnapshot = '';
let workspacePictureUpdate = null;
let workspaceVocabularyOwner = null;
let workspaceVocabularyList = null;
let workspaceApproval = null;
let workspaceAudioSnapshot = '';
