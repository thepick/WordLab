const ai={root:ONLINE_CONFIG,role:'',token:''};
const restoringTeacherSets=false;
const service=createServiceClient({root:ONLINE_CONFIG,getToken:()=>'',fetch});
initCoach();
initMediaUI();
initSharedReview();
warning();
openSharedReview();
