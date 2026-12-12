/* NEV Absenku — private staff aspiration flow and HRD inbox. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const statusClass={Menunggu:"waiting",Diproses:"processing",Selesai:"completed",Ditolak:"rejected"};
 const statuses=["Menunggu","Diproses","Selesai","Ditolak"];
 let staffRecords=[];
 let hrdRecords=[];

 function dateLabel(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return String(value||"-");
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(date);
 }
 function statusBadge(status){
  return '<span class="complaint-status '+(statusClass[status]||"waiting")+'">'+escapeHtml(status||"Menunggu")+'</span>';
 }
 function messageHtml(value){
  return escapeHtml(value).replace(/\r?\n/g,"<br>");
 }
 function showError(container,message){
  if(container)container.innerHTML='<div class="complaint-empty complaint-error">'+escapeHtml(message)+'</div>';
 }
 function sortNewestFirst(records){
  return records.slice().sort((left,right)=>new Date(right.submittedAt||0)-new Date(left.submittedAt||0));
 }

 window.loadStaffAspirations=async function(){
  if(!currentUser||currentUser.role!=="STAF")return;
  const container=$("staffAspirationList");
  if(container)container.innerHTML='<div class="complaint-empty">Memuat aspirasi…</div>';
  try{
   const result=await cloudPost("getAspirations",{},1);
   if(!result||!result.ok)throw new Error(result?.error||"Data aspirasi tidak dapat dimuat.");
   staffRecords=Array.isArray(result.records)?sortNewestFirst(result.records):[];
   renderStaffAspirations();
  }catch(error){showError(container,"Gagal memuat aspirasi: "+friendlyCloudError(error));}
 };
 function renderStaffAspirations(){
  const container=$("staffAspirationList");if(!container)return;
  if(!staffRecords.length){container.innerHTML='<div class="complaint-empty"><i class="fa-regular fa-folder-open"></i><strong>Belum ada aspirasi</strong><span>Aspirasi yang Anda kirim akan muncul di sini.</span></div>';return;}
  container.innerHTML=staffRecords.map(item=>'<article class="complaint-ticket">'+
   '<div class="complaint-ticket-heading"><div><span class="complaint-category">'+escapeHtml(item.category)+'</span><h4>'+escapeHtml(item.subject)+'</h4><small>'+escapeHtml(dateLabel(item.submittedAt))+'</small></div>'+statusBadge(item.status)+'</div>'+
   '<p class="complaint-ticket-message">'+messageHtml(item.message)+'</p>'+
   (item.response?'<div class="complaint-response"><strong><i class="fa-solid fa-reply"></i> Tanggapan HRD</strong><p>'+messageHtml(item.response)+'</p>'+(item.reviewedAt?'<small>'+escapeHtml(dateLabel(item.reviewedAt))+'</small>':'')+'</div>':'<div class="complaint-awaiting">Belum ada tanggapan dari HRD.</div>')+
   '</article>').join("");
 }

 window.submitStaffAspiration=async function(event){
  event.preventDefault();
  if(!currentUser||currentUser.role!=="STAF"){toast("Akses aspirasi hanya tersedia untuk akun STAF.","error");return;}
  const form=$("staffAspirationForm"),button=$("staffAspirationSubmit");
  const createRequestId=()=>{
   const uuid=window.crypto?.randomUUID?window.crypto.randomUUID():(Date.now()+"-"+Math.random().toString(36).slice(2)+"-"+Math.random().toString(36).slice(2));
   return "ASP-"+uuid;
  };
  if(!form.dataset.pendingRequestId)form.dataset.pendingRequestId=createRequestId();
  const data={
   requestId:form.dataset.pendingRequestId,
   category:$("staffAspirationCategory").value,
   subject:$("staffAspirationSubject").value.trim(),
   message:$("staffAspirationMessage").value.trim()
  };
  if(data.subject.length>120){toast("Judul aspirasi maksimal 120 karakter.","error");$("staffAspirationSubject").focus();return;}
  if(data.message.length<10){toast("Detail aspirasi minimal 10 karakter.","error");$("staffAspirationMessage").focus();return;}
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{
   const result=await cloudPost("submitAspiration",data,1);
   if(!result||!result.ok)throw new Error(result?.error||"Aspirasi gagal dikirim.");
   form.reset();
   delete form.dataset.pendingRequestId;
   toast("Aspirasi berhasil dikirim kepada HRD.","success");
   await window.loadStaffAspirations();
  }catch(error){toast("Gagal mengirim aspirasi: "+friendlyCloudError(error),"error");}
  finally{button.disabled=false;button.removeAttribute("aria-busy");}
 };

 window.loadHrdAspirations=async function(){
  if(!currentUser||currentUser.role!=="HRD")return;
  const container=$("hrdAspirationList");
  if(container)container.innerHTML='<div class="complaint-empty">Memuat aspirasi staf…</div>';
  try{
   const result=await cloudPost("getAspirations",{},1);
   if(!result||!result.ok)throw new Error(result?.error||"Daftar aspirasi tidak dapat dimuat.");
   hrdRecords=Array.isArray(result.records)?sortNewestFirst(result.records):[];
   window.renderHrdAspirations();
  }catch(error){showError(container,"Gagal memuat aspirasi: "+friendlyCloudError(error));}
 };
 window.renderHrdAspirations=function(){
  const container=$("hrdAspirationList");if(!container)return;
  const filter=$("hrdAspirationFilter")?.value||"Semua";
  const records=hrdRecords.filter(item=>filter==="Semua"||item.status===filter);
  if(!records.length){container.innerHTML='<div class="complaint-empty"><i class="fa-regular fa-folder-open"></i><strong>Tidak ada aspirasi</strong><span>Belum ada aspirasi pada filter yang dipilih.</span></div>';return;}
  container.innerHTML=records.map(item=>{
   const options=statuses.map(status=>'<option value="'+status+'"'+(item.status===status?" selected":"")+'>'+status+'</option>').join("");
   return '<article class="complaint-ticket complaint-ticket-hrd" data-aspiration-id="'+escapeHtml(item.id)+'">'+
    '<div class="complaint-ticket-heading"><div><span class="complaint-category">'+escapeHtml(item.category)+'</span><h4>'+escapeHtml(item.subject)+'</h4><small>'+escapeHtml(item.staffName)+' · '+escapeHtml(item.staffUsername)+' · '+escapeHtml(item.division||"-")+'</small><small>'+escapeHtml(dateLabel(item.submittedAt))+'</small></div>'+statusBadge(item.status)+'</div>'+
    '<p class="complaint-ticket-message">'+messageHtml(item.message)+'</p>'+
    '<div class="complaint-review-form"><label>Status penanganan<select class="form-control aspiration-review-status">'+options+'</select></label>'+
    '<label>Tanggapan untuk staf<textarea class="form-control aspiration-review-response" maxlength="2000" rows="3" placeholder="Tulis tindak lanjut atau tanggapan HRD…">'+escapeHtml(item.response||"")+'</textarea></label>'+
    '<div class="complaint-action-row"><button type="button" class="btn btn-primary aspiration-review-save"><i class="fa-solid fa-floppy-disk"></i> Simpan tindak lanjut</button>'+
    '<button type="button" class="btn btn-danger aspiration-delete"><i class="fa-solid fa-trash"></i> Hapus</button></div></div>'+
    '</article>';
  }).join("");
  container.querySelectorAll(".aspiration-review-save").forEach(button=>{
   button.addEventListener("click",()=>saveReview(button.closest(".complaint-ticket")));
  });
  container.querySelectorAll(".aspiration-delete").forEach(button=>{
   button.addEventListener("click",()=>deleteAspiration(button.closest(".complaint-ticket")));
  });
 };
 async function deleteAspiration(card){
  if(!card||!currentUser||currentUser.role!=="HRD")return;
  if(!window.confirm("Hapus aspirasi ini secara permanen? Tindakan ini tidak dapat dibatalkan."))return;
  const id=card.dataset.aspirationId;
  const button=card.querySelector(".aspiration-delete");
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{
   const result=await cloudPost("deleteAspiration",{aspirationId:id},1);
   if(!result||!result.ok)throw new Error(result?.error||"Aspirasi gagal dihapus.");
   toast("Aspirasi berhasil dihapus.","success");
   await window.loadHrdAspirations();
  }catch(error){toast("Gagal menghapus aspirasi: "+friendlyCloudError(error),"error");}
  finally{if(button.isConnected){button.disabled=false;button.removeAttribute("aria-busy");}}
 }
 async function saveReview(card){
  if(!card||!currentUser||currentUser.role!=="HRD")return;
  const id=card.dataset.aspirationId;
  const status=card.querySelector(".aspiration-review-status").value;
  const response=card.querySelector(".aspiration-review-response").value.trim();
  const button=card.querySelector(".aspiration-review-save");
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{
   const result=await cloudPost("reviewAspiration",{aspirationId:id,status,response},1);
   if(!result||!result.ok)throw new Error(result?.error||"Tindak lanjut gagal disimpan.");
   toast("Tindak lanjut aspirasi berhasil disimpan.","success");
   await window.loadHrdAspirations();
  }catch(error){toast("Gagal menyimpan tindak lanjut: "+friendlyCloudError(error),"error");}
  finally{if(button.isConnected){button.disabled=false;button.removeAttribute("aria-busy");}}
 }
})();
