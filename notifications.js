/* NEV Absenku — pusat notifikasi terpadu dalam aplikasi. */
(function(){
 "use strict";

 const READS_KEY="nev_notification_reads_v1";
 const FEED_KEY="nev_notification_feed_v1";
 const KINDS=new Set(["event","attendance","warning","permit","submission","info","complaint"]);
 let root=null,panel=null,genericToggle=null,toggle=null,panelOpen=false,latest=[];
 let outsideBound=false,observer=null;

 const esc=value=>String(value==null?"":value).replace(/[&<>"']/g,char=>({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
 }[char]));
 function json(key,fallback){
  try{const value=JSON.parse(localStorage.getItem(key)||"null");return value==null?fallback:value;}
  catch(error){return fallback;}
 }
 function currentUser(){return json("nev_current_user",null);}
 function data(key){
  try{return typeof load==="function"?(load(key)||[]):[];}
  catch(error){return[];}
 }
 function dateValue(value){
  if(!value)return null;
  const date=new Date(value);
  return Number.isNaN(date.getTime())?null:date;
 }
 function sessionTime(date,time){
  if(!date)return null;
  const value=new Date(date+"T"+String(time||"00:00").slice(0,5)+":00+07:00");
  return Number.isNaN(value.getTime())?null:value;
 }
 function item(id,title,body,kind,when,action){
  return {id,title,body,kind,when:when||new Date().toISOString(),action:action||null};
 }
 function userKey(key){
  const user=currentUser();
  return key+":"+(user&&user.id||"guest");
 }
 function reads(){return json(userKey(READS_KEY),{});}
 function saveRead(id){
  if(!id)return;
  const values=reads();
  values[id]=Date.now();
  const compact=Object.fromEntries(Object.entries(values).sort((a,b)=>b[1]-a[1]).slice(0,300));
  try{localStorage.setItem(userKey(READS_KEY),JSON.stringify(compact));}catch(error){}
 }
 function savedFeed(){return json(userKey(FEED_KEY),[]).filter(x=>x&&x.id&&x.title);}
 function addNotification(input){
  const user=currentUser();
  if(!user||!user.id||!input||!input.title)return false;
  const id=String(input.id||("info:"+Date.now()+":"+Math.random().toString(36).slice(2))).slice(0,160);
  const entry=item(
   id,
   String(input.title).slice(0,100),
   String(input.body||"").slice(0,500),
   KINDS.has(input.kind)?input.kind:"info",
   input.when||new Date().toISOString(),
   input.action||null
  );
  const feed=savedFeed().filter(x=>x.id!==id);
  feed.unshift(entry);
  try{localStorage.setItem(userKey(FEED_KEY),JSON.stringify(feed.slice(0,100)));}
  catch(error){console.warn("Notifikasi tidak dapat disimpan di perangkat:",error);}
  refresh();
  return true;
 }
 function collect(){
  const user=currentUser();
  if(!user||!user.id)return[];
  const sessions=data(typeof DB!=="undefined"?DB.sessions:"nev_sessions");
  const permits=data(typeof DB!=="undefined"?DB.permits:"nev_permits");
  const warnings=data(typeof DB!=="undefined"?DB.warnings:"nev_warnings");
  const output=savedFeed();
  const now=Date.now();

  if(user.role==="STAF"){
   sessions.forEach(session=>{
    if(!(session.active===true||String(session.active).toLowerCase()==="true"))return;
    if(session.attendanceSubmitted===true||String(session.attendanceSubmitted).toLowerCase()==="true")return;
    const start=sessionTime(session.date,session.start);
    if(start&&start.getTime()>=now-1800000&&start.getTime()<=now+86400000){
     output.push(item(
      "session:"+session.id,
      "Acara / kegiatan mendatang",
      String(session.activity||"Kegiatan")+" • "+String(session.start||"")+" di "+String(session.location||"-"),
      "event",start.toISOString(),"staf-calendar"
     ));
    }
   });
   permits.filter(permit=>permit.userId===user.id&&(permit.status==="Disetujui"||permit.status==="Ditolak")).forEach(permit=>{
    output.push(item(
     "permit:"+permit.id+":"+permit.status,
     "Status pengajuan "+permit.status,
     String(permit.type||"Pengajuan")+" • "+String(permit.sessionActivity||"Kegiatan")+(permit.reviewNote?" • "+permit.reviewNote:""),
     "permit",permit.reviewedAt||permit.submittedAt,"staf-permit"
    ));
   });
   warnings.filter(warning=>warning.targetId===user.id&&!warning.readAt).forEach(warning=>{
    output.push(item(
     "warning:"+warning.id,
     "Surat peringatan baru",
     String(warning.number||warning.level||"SP")+" • "+String(warning.reason||"Periksa detail surat"),
     "warning",warning.issuedAt,"my-warning"
    ));
   });
  }else{
   permits.filter(permit=>permit.status==="Menunggu"&&(user.role==="HRD"||(user.role==="KOOR KP"&&permit.sessionCreatorId===user.id))).forEach(permit=>{
    output.push(item(
     "pending-permit:"+permit.id,
     "Pengajuan menunggu review",
     String(permit.userName||"Peserta")+" • "+String(permit.type||"Pengajuan")+" • "+String(permit.sessionActivity||"Kegiatan"),
     "permit",permit.submittedAt,user.role==="HRD"?"hrd-permit":"koor-permit"
    ));
   });
   if(user.role==="HRD"){
    sessions.filter(session=>session.creatorRole==="KOOR KP"&&(session.attendanceSubmitted===true||String(session.attendanceSubmitted).toLowerCase()==="true")).forEach(session=>{
     output.push(item(
      "submitted:"+session.id,
      "Absensi diserahkan ke HRD",
      String(session.activity||"Ngoprek")+" • "+String(session.division||"-")+" • "+String(session.date||""),
      "submission",session.submittedAt,"staff-recap"
     ));
    });
   }
  }

  const unique=new Map();
  output.forEach(notification=>{if(notification&&notification.id)unique.set(String(notification.id),notification);});
  return Array.from(unique.values())
   .sort((a,b)=>(dateValue(b.when)?.getTime()||0)-(dateValue(a.when)?.getTime()||0))
   .slice(0,100);
 }
 function relativeTime(value){
  const date=dateValue(value);
  if(!date)return"";
  const difference=date.getTime()-Date.now();
  const minutes=Math.round(Math.abs(difference)/60000);
  if(minutes<1)return"Baru saja";
  if(minutes<60)return difference>0?"Dalam "+minutes+" menit":minutes+" menit lalu";
  const hours=Math.round(minutes/60);
  if(hours<24)return difference>0?"Dalam "+hours+" jam":hours+" jam lalu";
  return date.toLocaleDateString("id-ID",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
 }
 function iconFor(kind){
  return ({
   event:"fa-calendar-days",
   attendance:"fa-circle-check",
   warning:"fa-triangle-exclamation",
   permit:"fa-file-circle-check",
   submission:"fa-inbox",
   complaint:"fa-comment-dots",
   info:"fa-circle-info"
  })[kind]||"fa-bell";
 }
 function createShell(){
  if(root)return;
  root=document.createElement("div");
  root.id="nevNotifRoot";
  root.className="nev-notif-root";
  genericToggle=document.createElement("button");
  genericToggle.type="button";
  genericToggle.id="nevNotifToggle";
  genericToggle.className="nev-notif-toggle";
  genericToggle.innerHTML='<i class="fa-regular fa-bell" aria-hidden="true"></i><span>Notifikasi</span>';
  panel=document.createElement("section");
  panel.id="nevNotifPanel";
  panel.className="nev-notif-panel";
  panel.hidden=true;
  panel.setAttribute("aria-label","Pusat notifikasi");
  panel.setAttribute("role","dialog");
  panel.setAttribute("aria-modal","false");
  panel.innerHTML=
   '<div class="nev-notif-head"><div><strong>Notifikasi</strong><small id="nevNotifSummary">Pembaruan akun Anda</small></div>'+
   '<button type="button" id="nevNotifReadAll">Tandai dibaca</button></div>'+
   '<div id="nevNotifList" class="nev-notif-list" aria-live="polite"></div>';
  document.body.appendChild(panel);
  panel.querySelector("#nevNotifReadAll").addEventListener("click",markAllRead);
  panel.querySelector("#nevNotifList").addEventListener("click",openNotification);
  if(!outsideBound){
   document.addEventListener("click",closeOnOutside);
   document.addEventListener("keydown",closeOnEscape);
   outsideBound=true;
  }
 }
 function isMobileStaff(user,app){
  return !!(user&&user.role==="STAF"&&app&&!app.classList.contains("hidden")&&
   window.matchMedia&&window.matchMedia("(max-width: 800px)").matches);
 }
 function setToggleHandler(button){
  if(!button)return;
  button.onclick=togglePanel;
  button.setAttribute("aria-haspopup","dialog");
  button.setAttribute("aria-controls","nevNotifPanel");
  button.setAttribute("aria-expanded",String(panelOpen));
 }
 function ensureBadge(button){
  if(!button)return null;
  let badge=button.querySelector("#nevNotifCount");
  if(!badge){
   badge=document.createElement("b");
   badge.id="nevNotifCount";
   badge.className="nev-notif-count";
   badge.hidden=true;
   badge.textContent="0";
   button.appendChild(badge);
  }
  return badge;
 }
 function mount(){
  const user=currentUser();
  const app=document.getElementById("app");
  if(!user||!app||app.classList.contains("hidden")){
   if(root)root.hidden=true;
   if(panel)panel.hidden=true;
   return;
  }

  createShell();

  const hero=document.querySelector("#page-staf-dashboard .staff-mobile-hero");
  // The original hero button may already be inside the floating notification root
  // during the brief login transition before showPage() activates the dashboard.
  const heroButton=hero&&(hero.querySelector(".staff-mobile-notify")||
   (root&&root.querySelector(".staff-mobile-notify")));
  const dashboard=document.getElementById("page-staf-dashboard");
  const mobileStaff=isMobileStaff(user,app)&&!!hero&&!!heroButton;
  const homeActive=!!(dashboard&&dashboard.classList.contains("active"));

  if(mobileStaff&&homeActive){
   // Home: use the original bell inside the red staff hero.
   if(toggle&&toggle!==heroButton)toggle.remove();
   toggle=heroButton;
   toggle.id="nevNotifToggle";
   toggle.classList.add("nev-notif-hero-toggle");
   toggle.setAttribute("aria-label","Buka pusat notifikasi");
   setToggleHandler(toggle);
   root.classList.add("is-hero");
   root.classList.remove("is-staff-floating");
   root.appendChild(toggle);
   hero.appendChild(root);
  }else if(mobileStaff){
   // Other STAF mobile pages hide .topbar, so keep the same hero bell floating on-screen.
   if(toggle&&toggle!==heroButton)toggle.remove();
   toggle=heroButton;
   toggle.id="nevNotifToggle";
   toggle.classList.add("nev-notif-hero-toggle");
   toggle.setAttribute("aria-label","Buka pusat notifikasi");
   setToggleHandler(toggle);
   root.classList.remove("is-hero");
   root.classList.add("is-staff-floating");
   root.appendChild(toggle);
   document.body.appendChild(root);
  }else{
   // Desktop and HRD/KOOR KP: restore the dedicated generic bell in the visible topbar.
   if(toggle&&toggle===heroButton){
    toggle.classList.remove("nev-notif-hero-toggle");
    toggle.id="staffMobileNotify";
    toggle.onclick=null;
    toggle.setAttribute("aria-label","Buka pusat notifikasi");
    if(hero)hero.appendChild(toggle);
   }
   toggle=genericToggle;
   toggle.id="nevNotifToggle";
   toggle.classList.add("nev-notif-toggle");
   toggle.classList.remove("nev-notif-hero-toggle");
   setToggleHandler(toggle);
   ensureBadge(toggle);
   root.classList.remove("is-hero","is-staff-floating");
   root.appendChild(toggle);
   const topbar=document.querySelector(".topbar");
   if(topbar)topbar.appendChild(root);
  }

  ensureBadge(toggle);
  root.hidden=false;
 }
 function markWarningAsRead(notification){
  if(!notification||notification.kind!=="warning")return;
  const id=String(notification.id||"").replace(/^warning:/,"");
  if(id&&typeof markWarningRead==="function"){
   try{markWarningRead(id);}catch(error){}
  }
 }
 function markAllRead(){
  latest.forEach(notification=>{
   saveRead(notification.id);
   markWarningAsRead(notification);
  });
  render();
 }
 function openNotification(event){
  const button=event.target.closest("[data-notif-id]");
  if(!button)return;
  const notification=latest.find(item=>String(item.id)===button.dataset.notifId);
  if(!notification)return;
  saveRead(notification.id);
  markWarningAsRead(notification);
  panelOpen=false;
  if(notification.action&&typeof showPage==="function")showPage(notification.action);
  render();
 }
 function togglePanel(event){
  if(event)event.stopPropagation();
  panelOpen=!panelOpen;
  render();
 }
 function closeOnOutside(event){
  if(!panelOpen)return;
  if((root&&root.contains(event.target))||(panel&&panel.contains(event.target)))return;
  panelOpen=false;
  render();
 }
 function closeOnEscape(event){
  if(event.key==="Escape"&&panelOpen){panelOpen=false;render();}
 }
 function positionPanel(){
  if(!panel||!toggle)return;
  const rect=toggle.getBoundingClientRect();
  const width=Math.min(390,Math.max(240,window.innerWidth-24));
  const left=Math.max(12,Math.min(rect.right-width,window.innerWidth-width-12));
  const top=Math.max(12,Math.min(rect.bottom+10,window.innerHeight-180));
  panel.style.left=left+"px";
  panel.style.top=top+"px";
  panel.style.maxHeight=Math.max(200,window.innerHeight-top-12)+"px";
 }
 function render(){
  mount();
  if(!root||!panel||!toggle)return;
  const user=currentUser();
  root.hidden=!user;
  if(!user){panel.hidden=true;panelOpen=false;return;}
  latest=collect();
  const read=reads();
  const unread=latest.filter(notification=>!read[notification.id]);
  const badge=ensureBadge(toggle);
  badge.hidden=!unread.length;
  badge.textContent=unread.length>99?"99+":String(unread.length);
  toggle.setAttribute("aria-expanded",String(panelOpen));
  toggle.setAttribute("aria-label",unread.length?"Pusat notifikasi, "+unread.length+" belum dibaca":"Buka pusat notifikasi");
  panel.hidden=!panelOpen;
  panel.querySelector("#nevNotifSummary").textContent=unread.length
   ?unread.length+" belum dibaca":"Semua sudah diperiksa";
  panel.querySelector("#nevNotifList").innerHTML=latest.length
   ?latest.map(notification=>
    '<button type="button" class="nev-notif-item '+(!read[notification.id]?"is-unread":"")+'" data-notif-id="'+esc(notification.id)+'">'+
     '<span class="nev-notif-icon '+esc(notification.kind)+'"><i class="fa-solid '+iconFor(notification.kind)+'" aria-hidden="true"></i></span>'+
     '<span class="nev-notif-copy"><strong>'+esc(notification.title)+'</strong><span>'+esc(notification.body)+'</span><small>'+esc(relativeTime(notification.when))+'</small></span>'+
     '<i class="fa-solid fa-chevron-right nev-notif-arrow" aria-hidden="true"></i></button>'
   ).join("")
   :'<div class="nev-notif-empty"><i class="fa-regular fa-bell-slash"></i><strong>Belum ada notifikasi</strong><span>Acara, presensi, surat peringatan, dan pembaruan akun akan muncul di sini.</span></div>';
  if(panelOpen)positionPanel();
 }
 function refresh(){mount();render();}
 function start(){
  refresh();
  const app=document.getElementById("app");
  if(app&&typeof MutationObserver!=="undefined"){
   observer=new MutationObserver(refresh);
   observer.observe(app,{attributes:true,attributeFilter:["class","data-role"]});
  }
  window.addEventListener("storage",refresh);
  window.addEventListener("nev-cloud-updated",refresh);
  window.addEventListener("resize",refresh);
  window.addEventListener("scroll",()=>{if(panelOpen)positionPanel();},{passive:true});
  setInterval(refresh,60000);
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);
 else start();
 window.NEVNotifications={
  add:addNotification,
  refresh:refresh,
  open:()=>{panelOpen=true;render();}
 };
})();
