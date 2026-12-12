/* NEV Absenku — private staff complaint flow and HRD inbox. */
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

 window.loadStaffComplaints=async function(){
  if(!currentUser||currentUser.role!=="STAF")return;
  const container=$("staffComplaintList");if(container)container.innerHTML='<div class="complaint-empty">Memuat pengaduan…</div>';
  try{
   const result=await cloudPost("getComplaints",{},1);
   if(!result||!result.ok)throw new Error(result?.error||"Data pengaduan tidak dapat dimuat.");
   staffRecords=Array.isArray(result.records)?result.records:[];
   renderStaffComplaints();
  }catch(error){showError(container,"Gagal memuat pengaduan: "+friendlyCloudError(error));}
 };
 function renderStaffComplaints(){
  const container=$("staffComplaintList");if(!container)return;
  if(!staffRecords.length){container.innerHTML='<div class="complaint-empty"><i class="fa-regular fa-folder-open"></i><strong>Belum ada pengaduan</strong><span>Pengaduan yang Anda kirim akan muncul di sini.</span></div>';return;}
  container.innerHTML=staffRecords.map(item=>'<article class="complaint-ticket">'+
   '<div class="complaint-ticket-heading"><div><span class="complaint-category">'+escapeHtml(item.category)+'</span><h4>'+escapeHtml(item.subject)+'</h4><small>'+escapeHtml(dateLabel(item.submittedAt))+'</small></div>'+statusBadge(item.status)+'</div>'+
   '<p class="complaint-ticket-message">'+messageHtml(item.message)+'</p>'+
   (item.response?'<div class="complaint-response"><strong><i class="fa-solid fa-reply"></i> Tanggapan HRD</strong><p>'+messageHtml(item.response)+'</p>'+(item.reviewedAt?'<small>'+escapeHtml(dateLabel(item.reviewedAt))+'</small>':'')+'</div>':'<div class="complaint-awaiting">Belum ada tanggapan dari HRD.</div>')+
   '</article>').join("");
 }

 window.submitStaffComplaint=async function(event){
  event.preventDefault();
  if(!currentUser||currentUser.role!=="STAF"){toast("Akses pengaduan hanya tersedia untuk akun STAF.","error");return;}
  const form=$("staffComplaintForm"),button=$("staffComplaintSubmit");
  const createRequestId=()=>{
   const uuid=window.crypto?.randomUUID?window.crypto.randomUUID():(Date.now()+"-"+Math.random().toString(36).slice(2)+"-"+Math.random().toString(36).slice(2));
   return "REQ-"+uuid;
  };
  // Reuse the same request id after an uncertain network result to prevent duplicate tickets.
  if(!form.dataset.pendingRequestId)form.dataset.pendingRequestId=createRequestId();
  const data={
   requestId:form.dataset.pendingRequestId,
   category:$("staffComplaintCategory").value,
   subject:$("staffComplaintSubject").value.trim(),
   message:$("staffComplaintMessage").value.trim()
  };
  if(data.message.length<10){toast("Detail pengaduan minimal 10 karakter.","error");$("staffComplaintMessage").focus();return;}
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{
   const result=await cloudPost("submitComplaint",data,1);
   if(!result||!result.ok)throw new Error(result?.error||"Pengaduan gagal dikirim.");
   form.reset();
   delete form.dataset.pendingRequestId;
   toast("Pengaduan berhasil dikirim kepada HRD.","success");
   await window.loadStaffComplaints();
  }catch(error){toast("Gagal mengirim pengaduan: "+friendlyCloudError(error),"error");}
  finally{button.disabled=false;button.removeAttribute("aria-busy");}
 };

 window.loadHrdComplaints=async function(){
  if(!currentUser||currentUser.role!=="HRD")return;
  const container=$("hrdComplaintList");if(container)container.innerHTML='<div class="complaint-empty">Memuat pengaduan staf…</div>';
  try{
   const result=await cloudPost("getComplaints",{},1);
   if(!result||!result.ok)throw new Error(result?.error||"Daftar pengaduan tidak dapat dimuat.");
   hrdRecords=Array.isArray(result.records)?result.records:[];
   window.renderHrdComplaints();
  }catch(error){showError(container,"Gagal memuat pengaduan: "+friendlyCloudError(error));}
 };
 window.renderHrdComplaints=function(){
  const container=$("hrdComplaintList");if(!container)return;
  const filter=$("hrdComplaintFilter")?.value||"Semua";
  const records=hrdRecords.filter(item=>filter==="Semua"||item.status===filter);
  if(!records.length){container.innerHTML='<div class="complaint-empty"><i class="fa-regular fa-folder-open"></i><strong>Tidak ada pengaduan</strong><span>Belum ada pengaduan pada filter yang dipilih.</span></div>';return;}
  container.innerHTML=records.map(item=>{
   const options=statuses.map(status=>'<option value="'+status+'"'+(item.status===status?" selected":"")+'>'+status+'</option>').join("");
   return '<article class="complaint-ticket complaint-ticket-hrd" data-complaint-id="'+escapeHtml(item.id)+'">'+
    '<div class="complaint-ticket-heading"><div><span class="complaint-category">'+escapeHtml(item.category)+'</span><h4>'+escapeHtml(item.subject)+'</h4><small>'+escapeHtml(item.staffName)+' · '+escapeHtml(item.staffUsername)+' · '+escapeHtml(item.division||"-")+'</small><small>'+escapeHtml(dateLabel(item.submittedAt))+'</small></div>'+statusBadge(item.status)+'</div>'+
    '<p class="complaint-ticket-message">'+messageHtml(item.message)+'</p>'+
   '<div class="complaint-review-form"><label>Status penanganan<select class="form-control complaint-review-status">'+options+'</select></label>'+
    '<label>Tanggapan untuk staf<textarea class="form-control complaint-review-response" maxlength="2000" rows="3" placeholder="Tulis tindak lanjut atau tanggapan HRD…">'+escapeHtml(item.response||"")+'</textarea></label>'+
   '<div class="complaint-action-row"><button type="button" class="btn btn-primary complaint-review-save"><i class="fa-solid fa-floppy-disk"></i> Simpan tindak lanjut</button>'+
   '<button type="button" class="btn btn-danger complaint-delete"><i class="fa-solid fa-trash"></i> Hapus</button></div></div>'+
    '</article>';
  }).join("");
  container.querySelectorAll(".complaint-review-save").forEach(button=>{
   button.addEventListener("click",()=>saveReview(button.closest(".complaint-ticket")));
  });
  container.querySelectorAll(".complaint-delete").forEach(button=>{
   button.addEventListener("click",()=>deleteComplaint(button.closest(".complaint-ticket")));
  });
 };
 async function deleteComplaint(card){
  if(!card||!currentUser||currentUser.role!=="HRD")return;
  if(!window.confirm("Hapus pengaduan ini secara permanen? Tindakan ini tidak dapat dibatalkan."))return;
  const id=card.dataset.complaintId;
  const button=card.querySelector(".complaint-delete");
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{
   const result=await cloudPost("deleteComplaint",{complaintId:id},1);
   if(!result||!result.ok)throw new Error(result?.error||"Pengaduan gagal dihapus.");
   toast("Pengaduan berhasil dihapus.","success");
   await window.loadHrdComplaints();
  }catch(error){toast("Gagal menghapus pengaduan: "+friendlyCloudError(error),"error");}
  finally{if(button.isConnected){button.disabled=false;button.removeAttribute("aria-busy");}}
 }
 async function saveReview(card){
  if(!card||!currentUser||currentUser.role!=="HRD")return;
  const id=card.dataset.complaintId;
  const status=card.querySelector(".complaint-review-status").value;
  const response=card.querySelector(".complaint-review-response").value.trim();
  const button=card.querySelector(".complaint-review-save");
  button.disabled=true;button.setAttribute("aria-busy","true");
  try{
   const result=await cloudPost("reviewComplaint",{complaintId:id,status,response},1);
   if(!result||!result.ok)throw new Error(result?.error||"Tindak lanjut gagal disimpan.");
   toast("Tindak lanjut pengaduan berhasil disimpan.","success");
   await window.loadHrdComplaints();
  }catch(error){toast("Gagal menyimpan tindak lanjut: "+friendlyCloudError(error),"error");}
  finally{if(button.isConnected){button.disabled=false;button.removeAttribute("aria-busy");}}
 }
})();
