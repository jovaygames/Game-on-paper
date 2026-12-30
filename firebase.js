try{
const {initializeApp}=await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js');
const {getDatabase,ref,set,get,update,onValue,push}=await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js');
const app=initializeApp({databaseURL:'https://test-a8636-default-rtdb.firebaseio.com'});
const db=getDatabase(app);
window.pgnFirebase={db,ping(){return set(ref(db,'_pgn_ping'),{ok:true,at:Date.now()});},getAccountWins(k){return get(ref(db,'accounts/'+k+'/wins')).then(s=>Number(s.val()||0));},syncAccountWins(k,w){return set(ref(db,'accounts/'+k+'/wins'),w);},createRoom(c,p){return set(ref(db,'rooms/'+c),p);},joinRoom(c,p){return update(ref(db,'rooms/'+c),p);},syncBattle(c,s){return set(ref(db,'rooms/'+c+'/sync'),s);},listenRoom(c,cb){return onValue(ref(db,'rooms/'+c),snap=>cb(snap.val()));},sendChat(c,m){return push(ref(db,'rooms/'+c+'/chat'),m);},listenChat(c,cb){return onValue(ref(db,'rooms/'+c+'/chat'),snap=>cb(Object.values(snap.val()||{})));}};
window.dispatchEvent(new Event('pgn-firebase-ready'));
}catch(err){window.dispatchEvent(new CustomEvent('pgn-firebase-error',{detail:err&&err.message?err.message:String(err)}));}
