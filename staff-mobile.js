/* Data adapter for the STAF mobile dashboard. Reads existing app data only. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const setupStaffHeroVideo=()=>{
  const hero=document.querySelector(".staff-mobile-hero");
  const video=hero?.querySelector(".staff-mobile-hero-video");
  if(!hero||!video||hero.dataset.videoInit==="1")return;
  hero.dataset.videoInit="1";
  if(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches){hero.classList.add("video-fallback");return;}
  const source=String(video.dataset.videoSrc||"").trim();
  if(!source){hero.classList.add("video-fallback");return;}
  const disable=()=>{hero.classList.remove("has-video");hero.classList.add("video-fallback");video.removeAttribute("src");video.load();};
  video.addEventListener("canplay",()=>{hero.classList.add("has-video");hero.classList.remove("video-fallback")},{once:true});
  video.addEventListener("error",disable,{once:true});
  video.src=source;
  const playPromise=video.play();
  if(playPromise?.catch)playPromise.catch(()=>{});
 };
 const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const dateWIB=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const prettyDate=()=>new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date());
 window.staffRenderMobileHome=function(attendance,recent){
  if(typeof currentUser==="undefined"||!currentUser||currentUser.role!=="STAF")return;
  setupStaffHeroVideo();
  const name=String(currentUser.name||"Staf").trim();
  if($("staffMobileName"))$("staffMobileName").textContent=name.split(/\s+/)[0];
  if($("staffMobileAvatar"))$("staffMobileAvatar").textContent=(name.charAt(0)||"S").toUpperCase();
  if($("staffMobileMeta"))$("staffMobileMeta").textContent="STAF"+(currentUser.division?" · "+currentUser.division:"");
  if($("staffMobileDate"))$("staffMobileDate").textContent=prettyDate();
  const mine=Array.isArray(attendance)?attendance:[];
  const counts={Hadir:0,Izin:0,Sakit:0,Dispen:0,Alpha:0};
  mine.forEach(row=>{if(row&&Object.prototype.hasOwnProperty.call(counts,row.status))counts[row.status]++;});
  const allSessions=typeof load==="function"&&typeof DB!=="undefined"?load(DB.sessions):[];
  const implicitAlpha=typeof implicitAlphaCount==="function"?implicitAlphaCount([currentUser],allSessions,mine):0;
  const summary=arguments[2]||{};
  const hadir=Number.isFinite(summary.hadir)?summary.hadir:counts.Hadir;
  const izin=Number.isFinite(summary.izin)?summary.izin:counts.Izin+counts.Sakit+counts.Dispen;
  const alpa=Number.isFinite(summary.alpa)?summary.alpa:counts.Alpha+implicitAlpha;
  const totalKegiatan=Number.isFinite(summary.totalKegiatan)?summary.totalKegiatan:mine.length+implicitAlpha;
  const persentase=Number.isFinite(summary.persentase)?summary.persentase:(totalKegiatan>0?hadir/totalKegiatan*100:0);
  if($("mobileStafTotalHadir"))$("mobileStafTotalHadir").textContent=hadir;
  if($("mobileStafTotalIzin"))$("mobileStafTotalIzin").textContent=izin;
  if($("mobileStafTotalAlpha"))$("mobileStafTotalAlpha").textContent=alpa;
  if($("mobileStafTotalKegiatan"))$("mobileStafTotalKegiatan").textContent=totalKegiatan;
  if($("mobileStafPersentase"))$("mobileStafPersentase").textContent=persentase.toFixed(2).replace(".",",")+"%";
  const recentEl=$("mobileStafRecentAttendance");
  if(recentEl)recentEl.innerHTML=(recent||[]).length&&typeof attendanceTable==="function"?attendanceTable(recent,false):'<div class="staff-mobile-empty">Belum ada riwayat kehadiran.</div>';
  const sessions=(Array.isArray(allSessions)?allSessions:[]).filter(s=>s&&s.date===dateWIB()&&(!s.division||s.division==="-"||s.division===currentUser.division))
   .sort((a,b)=>String(a.start||"").localeCompare(String(b.start||"")));
  const mineToday=mine.filter(a=>a.date===dateWIB());
  const schedule=$("staffTodaySchedule");
  if(!schedule)return;
  if(!sessions.length){schedule.innerHTML='<div class="staff-mobile-empty">Tidak ada jadwal kegiatan hari ini.</div>';return;}
  schedule.innerHTML=sessions.slice(0,5).map(s=>{
   const rec=mineToday.find(a=>a.sessionId===s.id);
   const status=rec?.status||"Belum absen";
   return '<div class="staff-mobile-schedule-item"><span class="schedule-icon"><i class="fa-regular fa-calendar-check"></i></span><div class="schedule-main"><strong>'+esc(s.activity||"Kegiatan")+'</strong><span><i class="fa-regular fa-clock"></i> '+esc(s.start||"-")+' – '+esc(s.end||"-")+'</span><span><i class="fa-solid fa-location-dot"></i> '+esc(s.location||"Lokasi belum ditentukan")+'</span><span>Status: '+esc(status)+'</span></div></div>';
  }).join("");
 };
 let profilePhotoDataUrl="";
 let profilePhotoOwner="";
 function setProfileAvatar(dataUrl){
  profilePhotoDataUrl=dataUrl||"";
  ["staffProfileAvatar","staffMobileAvatar"].forEach(id=>{
   const el=$(id);if(!el)return;
   el.style.backgroundImage=dataUrl?"url("+JSON.stringify(dataUrl)+")":"";
   el.classList.toggle("has-photo",!!dataUrl);
   if(!dataUrl)el.textContent=(String(currentUser?.name||"S").trim().charAt(0)||"S").toUpperCase();else el.textContent="";
  });
  const remove=$( "staffProfileRemovePhoto" );if(remove)remove.hidden=!dataUrl;
 }
 function readImageFile(file){
  return new Promise((resolve,reject)=>{
   const reader=new FileReader();reader.onerror=()=>reject(new Error("File foto tidak dapat dibaca."));
   reader.onload=()=>{const image=new Image();image.onerror=()=>reject(new Error("Format foto tidak dapat dibuka."));
    image.onload=()=>{const max=640,scale=Math.min(1,max/Math.max(image.width,image.height));
     const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
     const ctx=canvas.getContext("2d");if(!ctx)return reject(new Error("Browser tidak mendukung pemrosesan foto."));
     ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
     resolve(canvas.toDataURL("image/jpeg",0.84));
    };image.src=reader.result;
   };reader.readAsDataURL(file);
  });
 }
 window.staffToggleProfileEdit=function(force){
  const panel=$( "staffProfileEditPanel" ),security=$( "staffProfileSecurityCard" ),button=$( "staffProfileEditToggle" );
  if(!panel||!security||!button)return;
  const opening=typeof force==="boolean"?force:panel.hidden;
  panel.hidden=!opening;security.hidden=!opening;
  button.setAttribute("aria-expanded",String(opening));
  button.innerHTML=opening?'<i class="fa-solid fa-check"></i> Selesai':'<i class="fa-solid fa-pen-to-square"></i> Edit Profil';
  button.classList.toggle("btn-secondary",opening);
  button.classList.toggle("btn-primary",!opening);
  if(!opening){
   const form=$( "staffChangePasswordForm" );if(form)form.reset();
  }
 };
 window.staffRenderProfile=function(){
  if(!currentUser||currentUser.role!=="STAF")return;
  window.staffToggleProfileEdit(false);
  const name=String(currentUser.name||"Staf");
  if($( "staffProfileName" ))$( "staffProfileName" ).textContent=name;
  if($( "staffProfileInfoName" ))$( "staffProfileInfoName" ).textContent=name;
  if($( "staffProfileUsername" ))$( "staffProfileUsername" ).textContent=currentUser.username||"-";
  if($( "staffProfileRole" ))$( "staffProfileRole" ).textContent=currentUser.role;
  if($( "staffProfileDivision" ))$( "staffProfileDivision" ).textContent=currentUser.division||"-";
  if($( "staffProfileMeta" ))$( "staffProfileMeta" ).textContent=(currentUser.username||"-")+" · "+(currentUser.division||"STAF");
  if(profilePhotoOwner!==currentUser.id)setProfileAvatar("");
  window.staffLoadProfilePhoto();
 };
 window.staffLoadProfilePhoto=async function(){
  if(!currentUser||currentUser.role!=="STAF")return;
  if(profilePhotoOwner===currentUser.id)return;
  const owner=currentUser.id;profilePhotoOwner=owner;setProfileAvatar("");
  try{const result=await cloudPost("getProfilePhoto",{},1);if(currentUser&&currentUser.id===owner)setProfileAvatar(result.photo||"");}
  catch(err){if(profilePhotoOwner===owner)profilePhotoOwner="";console.warn("Foto profil tidak dapat dimuat:",err);}
 };
 window.staffHandleProfilePhoto=async function(event){
  const file=event?.target?.files?.[0];if(!file)return;
  event.target.value="";
  if(!/^image\/(jpeg|png|webp)$/i.test(file.type)){toast("Pilih foto JPG, PNG, atau WEBP.","error");return;}
  if(file.size>5*1024*1024){toast("Ukuran foto maksimal 5 MB.","error");return;}
  try{const photo=await readImageFile(file);const result=await cloudPost("saveProfilePhoto",{photo},1);
   if(result&&result.ok){profilePhotoOwner=currentUser.id;setProfileAvatar(photo);toast("Foto profil berhasil diperbarui.","success");}
  }catch(err){toast("Gagal menyimpan foto profil: "+friendlyCloudError(err),"error");}
 };
 window.staffRemoveProfilePhoto=async function(){
  if(!profilePhotoDataUrl)return;
  if(!confirm("Hapus foto profil saat ini?"))return;
  try{await cloudPost("deleteProfilePhoto",{},1);setProfileAvatar("");toast("Foto profil berhasil dihapus.","success");}
  catch(err){toast("Gagal menghapus foto profil: "+friendlyCloudError(err),"error");}
 };
 window.staffChangePassword=async function(event){
  event.preventDefault();if(!currentUser||currentUser.role!=="STAF")return;
  const current=$( "staffCurrentPassword" ).value,newPassword=$( "staffNewPassword" ).value,confirmPassword=$( "staffConfirmPassword" ).value;
  if(newPassword!==confirmPassword){toast("Konfirmasi password baru tidak sama.","error");return;}
  if(newPassword.length<8||!/[A-Za-z]/.test(newPassword)||!/[0-9]/.test(newPassword)){toast("Password minimal 8 karakter dan harus mengandung huruf serta angka.","error");return;}
  const button=$( "staffChangePasswordForm" )?.querySelector("button[type=submit]");if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  try{const result=await cloudPost("changeOwnPassword",{currentPassword:current,newPassword},1);
   if(result?.authToken)localStorage.setItem("nev_auth_token",result.authToken);
   if(result?.user){currentUser=result.user;localStorage.setItem("nev_current_user",JSON.stringify(currentUser));}
   $( "staffChangePasswordForm" ).reset();toast("Password berhasil diubah.","success");
  }catch(err){toast("Gagal mengubah password: "+friendlyCloudError(err),"error");}
  finally{if(button){button.disabled=false;button.removeAttribute("aria-busy");}}
 };

  let moreDialog=null;
  let moreEscapeHandler=null;
 function closeMoreDialog(){
  if(!moreDialog)return;
  moreDialog.remove();moreDialog=null;
  document.body.classList.remove("staff-more-open");
   if(moreEscapeHandler){document.removeEventListener("keydown",moreEscapeHandler);moreEscapeHandler=null;}
 }
 window.nevOpenMore=function(){
  if(!currentUser||!["STAF","HRD","KOOR KP"].includes(currentUser.role))return;
  if(moreDialog){closeMoreDialog();return;}
  const itemsByRole={
   STAF:[
    {page:"staf-aspirasi",label:"Aspirasi Saya",desc:"Sampaikan ide dan masukan ke HRD",icon:"fa-lightbulb",tone:"blue"},
    {page:"staf-complaints",label:"Pengaduan Saya",desc:"Kirim pengaduan pribadi ke HRD",icon:"fa-comment-dots",tone:"slate"},
    {page:"staf-evaluations",label:"Evaluasi",desc:"Isi kuesioner evaluasi dari HRD",icon:"fa-clipboard-list",tone:"green"},
    {page:"documents",label:"Pusat Dokumen",desc:"AD/ART, SOP, dan peraturan resmi",icon:"fa-folder-open",tone:"purple"},
    {page:"settings",label:"Pengaturan",desc:"Informasi sistem & keamanan akun",icon:"fa-gear",tone:"orange"}
   ],
   HRD:[
    {page:"hrd-qr",label:"Buat QR",desc:"Mulai sesi absensi",icon:"fa-qrcode",tone:"red"},
    {page:"hrd-warning",label:"Surat Peringatan",desc:"Kelola SP staf",icon:"fa-triangle-exclamation",tone:"orange"},
    {page:"hrd-location",label:"Lokasi",desc:"Atur lokasi kantor",icon:"fa-location-dot",tone:"blue"},
    {page:"hrd-complaints",label:"Pengaduan",desc:"Tinjau pengaduan staf",icon:"fa-comment-dots",tone:"slate"},
    {page:"hrd-aspirasi",label:"Aspirasi",desc:"Tinjau aspirasi staf",icon:"fa-lightbulb",tone:"purple"},
    {page:"hrd-achievements",label:"Achievements",desc:"Verifikasi pencapaian",icon:"fa-trophy",tone:"green"},
    {page:"hrd-evaluations",label:"Evaluasi Staf",desc:"Buat kuesioner & lihat jawaban staf",icon:"fa-clipboard-list",tone:"blue"},
    {page:"users",label:"Akun",desc:"Kelola akun pengguna",icon:"fa-users-gear",tone:"blue"},
    {page:"settings",label:"Pengaturan",desc:"Pengaturan sistem",icon:"fa-gear",tone:"slate"}
   ],
   "KOOR KP":[
    {page:"koor-permit",label:"Perizinan",desc:"Tinjau izin divisi",icon:"fa-file-medical",tone:"red"},
    {page:"my-warning",label:"Surat Peringatan",desc:"Lihat surat peringatan",icon:"fa-envelope-open-text",tone:"orange"},
    {page:"users",label:"Anggota",desc:"Kelola anggota divisi",icon:"fa-users-gear",tone:"blue"},
    {page:"settings",label:"Pengaturan",desc:"Pengaturan akun",icon:"fa-gear",tone:"slate"}
   ]
  };
  const items=itemsByRole[currentUser.role]||[];
  moreDialog=document.createElement("div");
  moreDialog.className="staff-more-overlay";
  moreDialog.innerHTML='<section class="staff-more-sheet" role="dialog" aria-modal="true" aria-labelledby="staffMoreTitle"><header><div><h2 id="staffMoreTitle">Menu Lainnya</h2><p>'+esc("Fitur tambahan akun "+currentUser.role)+'</p></div><button type="button" class="staff-more-close" aria-label="Tutup menu Lainnya"><i class="fa-solid fa-xmark"></i></button></header><div class="staff-more-grid"></div></section>';
  const grid=moreDialog.querySelector(".staff-more-grid");
  items.forEach(item=>{
   const button=document.createElement("button");
   button.type="button";button.className="staff-more-item";button.dataset.page=item.page;
    button.innerHTML='<span class="staff-more-icon feature-'+item.tone+'"><i class="fa-solid '+item.icon+'"></i></span><span><strong>'+item.label+'</strong><small>'+item.desc+'</small></span><i class="fa-solid fa-chevron-right staff-more-arrow"></i>';
   grid.appendChild(button);
  });
  const app=document.getElementById("app");
  (app||document.body).appendChild(moreDialog);document.body.classList.add("staff-more-open");
  moreDialog.addEventListener("click",event=>{
   if(event.target===moreDialog||event.target.closest(".staff-more-close")){closeMoreDialog();return;}
   const button=event.target.closest("[data-page]");
   if(button){const page=button.dataset.page;closeMoreDialog();if(typeof showPage==="function")showPage(page);}
  });
   moreEscapeHandler=event=>{if(event.key==="Escape")closeMoreDialog()};
   document.addEventListener("keydown",moreEscapeHandler);
  moreDialog.querySelector(".staff-more-close").focus();
 };
 window.staffOpenMore=window.nevOpenMore;
})();
