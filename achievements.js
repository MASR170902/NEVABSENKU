/* NEV Achievements — pengajuan pencapaian staf dan verifikasi HRD. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const statusClass={Menunggu:"waiting",Disetujui:"completed","Perlu Perbaikan":"processing",Ditolak:"rejected"};
 const statuses=["Menunggu","Disetujui","Perlu Perbaikan","Ditolak"];
 let staffRecords=[],hrdRecords=[],selectedPhotos=[];
 function dateLabel(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return String(value||"-");
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeZone:"Asia/Jakarta"}).format(date);
 }
 function statusBadge(status){return '<span class="complaint-status '+(statusClass[status]||"waiting")+'">'+esc(status||"Menunggu")+'</span>';}
 function messageHtml(value){return esc(value).replace(/\r?\n/g,"<br>");}
 function empty(message){return '<div class="complaint-empty"><i class="fa-regular fa-folder-open"></i><strong>'+esc(message)+'</strong></div>';}
 function sortNewest(records){return records.slice().sort((a,b)=>new Date(b.submittedAt||0)-new Date(a.submittedAt||0));}
 function achievementMeta(item){return esc(item.category)+" · "+esc(item.level)+" · "+esc(dateLabel(item.achievementDate));}
 function evidence(item){return item.evidenceUrl?'<p><a href="'+esc(item.evidenceUrl)+'" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-link"></i> Buka bukti pencapaian</a></p>':'';}
 function photoGallery(item){
  const photos=Array.isArray(item.photos)?item.photos.filter(Boolean):[];
  if(!photos.length)return "";
  return '<div class="achievement-gallery" aria-label="Foto bukti pencapaian">'+photos.map((photo,index)=>'<div class="achievement-photo-item"><button type="button" class="achievement-photo-button" data-achievement-photo="'+esc(photo)+'" aria-label="Buka foto bukti '+(index+1)+'"><img data-achievement-photo="'+esc(photo)+'" alt="Bukti pencapaian '+(index+1)+'" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></button><button type="button" class="achievement-photo-download" data-achievement-download="'+esc(photo)+'" data-achievement-index="'+(index+1)+'" title="Download foto" aria-label="Download foto bukti '+(index+1)+'"><i class="fa-solid fa-download"></i></button></div>').join("")+'</div>';
 }
 function card(item,review){
  return '<article class="complaint-ticket achievement-ticket" data-achievement-id="'+esc(item.id)+'">'+
   '<div class="complaint-ticket-heading"><div><span class="complaint-category">'+achievementMeta(item)+'</span><h4>'+esc(item.title)+'</h4><small>'+esc(review?item.staffName:item.role||"")+(review?" · "+esc(item.staffUsername)+" · "+esc(item.division||"-"):"")+'</small></div>'+statusBadge(item.status)+'</div>'+
   '<p class="complaint-ticket-message">'+messageHtml(item.description)+'</p>'+
   (item.role?'<p class="achievement-detail"><strong>Peran:</strong> '+esc(item.role)+'</p>':'')+evidence(item)+photoGallery(item)+
   (item.response?'<div class="complaint-response"><strong><i class="fa-solid fa-reply"></i> Tanggapan HRD</strong><p>'+messageHtml(item.response)+'</p>'+(item.reviewedAt?'<small>'+esc(dateLabel(item.reviewedAt))+'</small>':'')+'</div>':'<div class="complaint-awaiting">Menunggu verifikasi HRD.</div>')+
   (review?reviewForm(item):'')+'</article>';
 }
 function reviewForm(item){
  const options=statuses.map(status=>'<option value="'+status+'"'+(item.status===status?' selected':'')+'>'+status+'</option>').join("");
  return '<div class="complaint-review-form"><label>Status verifikasi<select class="form-control achievement-review-status">'+options+'</select></label><label>Catatan untuk staf<textarea class="form-control achievement-review-response" maxlength="2000" rows="3" placeholder="Tulis catatan verifikasi…">'+esc(item.response||"")+'</textarea></label><div class="complaint-action-row"><button type="button" class="btn btn-primary achievement-review-save"><i class="fa-solid fa-floppy-disk"></i> Simpan verifikasi</button><button type="button" class="btn btn-danger achievement-delete"><i class="fa-solid fa-trash"></i> Hapus</button></div></div>';
 }
 function showError(id,message){const box=$(id);if(box)box.innerHTML='<div class="complaint-empty complaint-error">'+esc(message)+'</div>';}
 function bindPhotos(container){
  container?.querySelectorAll(".achievement-photo-button").forEach(button=>button.addEventListener("click",async()=>{
   try{const source=await getNevPhoto(button.dataset.achievementPhoto);if(source&&typeof showPhotoLightbox==="function")showPhotoLightbox("Bukti NEV Achievements","", "", source);}
   catch(error){toast("Foto bukti tidak dapat dibuka.","error");}
  }));
  container?.querySelectorAll(".achievement-photo-download").forEach(button=>button.addEventListener("click",async()=>{
   try{const source=await getNevPhoto(button.dataset.achievementDownload);if(!source)throw new Error("Foto tidak tersedia.");const link=document.createElement("a");link.href=source;link.download="nev-achievement-"+(button.dataset.achievementIndex||"foto")+".jpg";document.body.appendChild(link);link.click();link.remove();}
   catch(error){toast("Foto bukti tidak dapat diunduh.","error");}
  }));
  container?.querySelectorAll("img[data-achievement-photo]").forEach(async img=>{try{const source=await getNevPhoto(img.dataset.achievementPhoto);if(source)img.src=source;}catch(error){}});
 }
 function readPhoto(file){
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error("Foto tidak dapat dibaca."));reader.onload=()=>{const image=new Image();image.onerror=()=>reject(new Error("Format foto tidak dapat dibuka."));image.onload=()=>{const max=1600,scale=Math.min(1,max/Math.max(image.width,image.height)),canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));const context=canvas.getContext("2d");if(!context)return reject(new Error("Browser tidak mendukung pemrosesan foto."));context.fillStyle="#fff";context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL("image/jpeg",.84));};image.src=reader.result;};reader.readAsDataURL(file);});
 }
 window.previewAchievementPhotos=async function(event){
  const input=event?.target,files=Array.from(input?.files||[]),preview=$("staffAchievementPhotoPreview");selectedPhotos=[];
  if(files.length>5){toast("Maksimal 5 foto bukti.","error");if(input)input.value="";if(preview)preview.innerHTML="";return;}
  if(files.some(file=>!/^image\/(jpeg|png|webp)$/i.test(file.type))){toast("Gunakan foto JPG, PNG, atau WEBP.","error");if(input)input.value="";if(preview)preview.innerHTML="";return;}
  if(files.some(file=>file.size>3*1024*1024)||files.reduce((sum,file)=>sum+file.size,0)>10*1024*1024){toast("Ukuran foto maksimal 3 MB per foto dan 10 MB total.","error");if(input)input.value="";if(preview)preview.innerHTML="";return;}
  try{selectedPhotos=await Promise.all(files.map(readPhoto));if(preview)preview.innerHTML='<span class="achievement-photo-count">'+selectedPhotos.length+' foto siap diunggah</span>'+selectedPhotos.map((photo,index)=>'<figure><img src="'+photo+'" alt="Pratinjau foto '+(index+1)+'"><figcaption>Foto '+(index+1)+'</figcaption></figure>').join("");}
  catch(error){selectedPhotos=[];if(input)input.value="";if(preview)preview.innerHTML="";toast(error.message||"Foto gagal diproses.","error");}
 };
 window.loadStaffAchievements=async function(){
  if(!currentUser||currentUser.role!=="STAF")return;
  const box=$("staffAchievementList");if(box)box.innerHTML='<div class="complaint-empty">Memuat pencapaian…</div>';
  try{const result=await cloudPost("getAchievements",{},1);if(!result?.ok)throw new Error(result?.error||"Data pencapaian tidak dapat dimuat.");staffRecords=sortNewest(Array.isArray(result.records)?result.records:[]);renderStaff();}
  catch(error){showError("staffAchievementList","Gagal memuat pencapaian: "+friendlyCloudError(error));}
 };
 function renderStaff(){const box=$("staffAchievementList");if(!box)return;box.innerHTML=staffRecords.length?staffRecords.map(item=>card(item,false)).join(""):empty("Belum ada pencapaian");bindPhotos(box);}
 window.submitStaffAchievement=async function(event){
  event.preventDefault();if(!currentUser||currentUser.role!=="STAF"){toast("Akses NEV Achievements hanya tersedia untuk akun STAF.","error");return;}
  const form=$("staffAchievementForm"),button=$("staffAchievementSubmit");
  if(!form.dataset.pendingRequestId){const id=window.crypto?.randomUUID?window.crypto.randomUUID():Date.now()+"-"+Math.random().toString(36).slice(2);form.dataset.pendingRequestId="ACH-"+id;}
  const data={requestId:form.dataset.pendingRequestId,category:$("staffAchievementCategory").value,level:$("staffAchievementLevel").value,title:$("staffAchievementTitle").value.trim(),achievementDate:$("staffAchievementDate").value,role:$("staffAchievementRole").value.trim(),description:$("staffAchievementDescription").value.trim(),evidenceUrl:"",photos:selectedPhotos};
  if(data.description.length<10){toast("Deskripsi pencapaian minimal 10 karakter.","error");return;}
  if(data.evidenceUrl&&!/^https:\/\//i.test(data.evidenceUrl)){toast("Tautan bukti harus menggunakan HTTPS.","error");return;}
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{const result=await cloudPost("submitAchievement",data,1);if(!result?.ok)throw new Error(result?.error||"Pencapaian gagal dikirim.");form.reset();selectedPhotos=[];$("staffAchievementPhotoPreview").innerHTML="";delete form.dataset.pendingRequestId;toast("Pencapaian berhasil dikirim untuk diverifikasi HRD.","success");await loadStaffAchievements();}
  catch(error){toast("Gagal mengirim pencapaian: "+friendlyCloudError(error),"error");}
  finally{button.disabled=false;button.removeAttribute("aria-busy");}
 };
 window.loadHrdAchievements=async function(){
  if(!currentUser||currentUser.role!=="HRD")return;const box=$("hrdAchievementList");if(box)box.innerHTML='<div class="complaint-empty">Memuat pengajuan pencapaian…</div>';
  try{const result=await cloudPost("getAchievements",{},1);if(!result?.ok)throw new Error(result?.error||"Daftar pencapaian tidak dapat dimuat.");hrdRecords=sortNewest(Array.isArray(result.records)?result.records:[]);renderHrdAchievements();}
  catch(error){showError("hrdAchievementList","Gagal memuat pencapaian: "+friendlyCloudError(error));}
 };
 window.renderHrdAchievements=function(){
  const box=$("hrdAchievementList");if(!box)return;const filter=$("hrdAchievementFilter")?.value||"Semua";const rows=hrdRecords.filter(item=>filter==="Semua"||item.status===filter);box.innerHTML=rows.length?rows.map(item=>card(item,true)).join(""):empty("Tidak ada pengajuan pencapaian");bindPhotos(box);
  box.querySelectorAll(".achievement-review-save").forEach(button=>button.addEventListener("click",()=>saveReview(button.closest(".achievement-ticket"))));
  box.querySelectorAll(".achievement-delete").forEach(button=>button.addEventListener("click",()=>deleteAchievement(button.closest(".achievement-ticket"))));
 };
 async function saveReview(cardEl){
  const id=cardEl?.dataset.achievementId;if(!id)return;const button=cardEl.querySelector(".achievement-review-save");button.disabled=true;
  try{const result=await cloudPost("reviewAchievement",{achievementId:id,status:cardEl.querySelector(".achievement-review-status").value,response:cardEl.querySelector(".achievement-review-response").value.trim()},1);if(!result?.ok)throw new Error(result?.error||"Verifikasi gagal disimpan.");toast("Verifikasi pencapaian berhasil disimpan.","success");await loadHrdAchievements();}
  catch(error){toast("Gagal menyimpan verifikasi: "+friendlyCloudError(error),"error");}finally{if(button.isConnected)button.disabled=false;}
 }
 async function deleteAchievement(cardEl){
  if(!cardEl||!confirm("Hapus pengajuan pencapaian ini secara permanen?"))return;const button=cardEl.querySelector(".achievement-delete");button.disabled=true;
  try{const result=await cloudPost("deleteAchievement",{achievementId:cardEl.dataset.achievementId},1);if(!result?.ok)throw new Error(result?.error||"Pencapaian gagal dihapus.");toast("Pencapaian berhasil dihapus.","success");await loadHrdAchievements();}
  catch(error){toast("Gagal menghapus pencapaian: "+friendlyCloudError(error),"error");}finally{if(button.isConnected)button.disabled=false;}
 }
})();
