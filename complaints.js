/* NEV Absenku — private staff complaint flow and HRD inbox table. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const statusClass={Menunggu:"waiting",Diproses:"processing",Selesai:"completed",Ditolak:"rejected"};
 const statuses=["Menunggu","Diproses","Selesai","Ditolak"];
 let staffRecords=[];
 let hrdRecords=[];
 let hrdPage=1;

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
 function shortText(value,max){
  const text=String(value||"").replace(/\s+/g," ").trim();
  return text.length>max?text.slice(0,max-1)+"…":text;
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

 function readRowLimit(total){
  const sel=$("hrdComplaintLimit")?.value||"10";
  if(sel==="all")return Math.max(1,total);
  if(sel==="custom"){
   const n=parseInt($("hrdComplaintCustomLimit")?.value||"10",10);
   return Number.isFinite(n)&&n>=1?Math.min(500,n):10;
  }
  const n=parseInt(sel,10);
  return Number.isFinite(n)&&n>=1?n:10;
 }
 window.onHrdComplaintLimitChange=function(){
  const sel=$("hrdComplaintLimit")?.value||"10";
  const custom=$("hrdComplaintCustomLimit");
  if(custom){
   custom.classList.toggle("hidden",sel!=="custom");
   if(sel==="custom"&&!custom.value)custom.value="15";
  }
  window.renderHrdComplaints(1);
 };

 window.loadHrdComplaints=async function(){
  if(!currentUser||currentUser.role!=="HRD")return;
  const container=$("hrdComplaintList");if(container)container.innerHTML='<div class="complaint-empty">Memuat pengaduan staf…</div>';
  try{
   const result=await cloudPost("getComplaints",{},1);
   if(!result||!result.ok)throw new Error(result?.error||"Daftar pengaduan tidak dapat dimuat.");
   hrdRecords=Array.isArray(result.records)?result.records:[];
   window.renderHrdComplaints(1);
  }catch(error){showError(container,"Gagal memuat pengaduan: "+friendlyCloudError(error));}
 };

 function openHrdComplaintModal(item){
  if(!item)return;
  let modal=$("hrdComplaintReviewModal");
  if(!modal){
   modal=document.createElement("div");
   modal.id="hrdComplaintReviewModal";
   modal.className="modal";
   modal.innerHTML='<div class="modal-box" style="max-width:580px;"><div class="modal-header"><h3>Tindak Lanjut Pengaduan</h3><button type="button" class="modal-close" id="hrdComplaintModalClose" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button></div><div class="modal-body" id="hrdComplaintModalBody"></div><div class="modal-footer"><button type="button" class="btn btn-outline" id="hrdComplaintModalCancel">Tutup</button><button type="button" class="btn btn-primary" id="hrdComplaintModalSave"><i class="fa-solid fa-floppy-disk"></i> Simpan tindak lanjut</button></div></div>';
   document.body.appendChild(modal);
   const close=()=>modal.classList.remove("show");
   $("hrdComplaintModalClose").addEventListener("click",close);
   $("hrdComplaintModalCancel").addEventListener("click",close);
   modal.addEventListener("click",e=>{if(e.target===modal)close();});
  }
  const options=statuses.map(s=>'<option value="'+s+'"'+(item.status===s?" selected":"")+'>'+s+'</option>').join("");
  $("hrdComplaintModalBody").innerHTML=
   '<div class="complaint-detail-box">'+
   '<div><strong>'+escapeHtml(item.staffName||"-")+'</strong> <span style="color:#64748b;">('+escapeHtml(item.staffUsername||"-")+(item.division?" · "+escapeHtml(item.division):"")+')</span></div>'+
   '<div style="font-size:12px;color:#64748b;">'+escapeHtml(item.category||"-")+' · '+escapeHtml(dateLabel(item.submittedAt))+'</div>'+
   '<div style="font-weight:750;color:#171923;margin-top:2px;">'+escapeHtml(item.subject||"-")+'</div>'+
   '<div class="complaint-detail-msg">'+messageHtml(item.message)+'</div>'+
   '</div>'+
   '<div class="complaint-review-form" style="margin-top:0;padding-top:0;border-top:0;">'+
   '<label>Status penanganan<select id="hrdComplaintModalStatus" class="form-control">'+options+'</select></label>'+
   '<label>Tanggapan untuk staf<textarea id="hrdComplaintModalResponse" class="form-control" maxlength="2000" rows="4" placeholder="Tulis tindak lanjut atau tanggapan HRD…">'+escapeHtml(item.response||"")+'</textarea></label>'+
   '</div>';
  const saveBtn=$("hrdComplaintModalSave");
  saveBtn.onclick=()=>saveReview(item.id,$("hrdComplaintModalStatus").value,$("hrdComplaintModalResponse").value.trim(),saveBtn,modal);
  modal.classList.add("show");
 }

 window.renderHrdComplaints=function(targetPage){
  const container=$("hrdComplaintList");if(!container)return;
  if(Number.isInteger(targetPage)&&targetPage>=1)hrdPage=targetPage;
  const filter=$("hrdComplaintFilter")?.value||"Semua";
  const records=hrdRecords.filter(item=>filter==="Semua"||item.status===filter);
  if(!records.length){
   container.innerHTML='<div class="complaint-empty"><i class="fa-regular fa-folder-open"></i><strong>Tidak ada pengaduan</strong><span>Belum ada pengaduan pada filter yang dipilih.</span></div>';
   return;
  }
  const perPage=readRowLimit(records.length);
  const totalPages=Math.max(1,Math.ceil(records.length/perPage));
  hrdPage=Math.max(1,Math.min(hrdPage,totalPages));
  const startIdx=(hrdPage-1)*perPage;
  const pageRows=records.slice(startIdx,startIdx+perPage);

  container.innerHTML=
   '<div class="complaint-table-meta"><span>Menampilkan <strong>'+(startIdx+1)+'–'+(startIdx+pageRows.length)+'</strong> dari <strong>'+records.length+'</strong> pengaduan</span><span>Halaman <strong>'+hrdPage+'</strong> / '+totalPages+'</span></div>'+
   '<div class="table-wrapper"><table><thead><tr><th>Pengirim</th><th>Kategori</th><th>Subjek &amp; Pengaduan</th><th>Tanggal</th><th>Status</th><th>Tanggapan HRD</th><th>Aksi</th></tr></thead><tbody>'+
   pageRows.map(item=>'<tr data-complaint-id="'+escapeHtml(item.id)+'">'+
    '<td><strong>'+escapeHtml(item.staffName||"-")+'</strong><br><span style="font-size:11px;color:#777;">'+escapeHtml(item.staffUsername||"-")+(item.division?" · "+escapeHtml(item.division):"")+'</span></td>'+
    '<td><span class="complaint-category">'+escapeHtml(item.category||"-")+'</span></td>'+
    '<td style="max-width:260px;white-space:normal;"><strong>'+escapeHtml(item.subject||"-")+'</strong><br><span style="font-size:11px;color:#64748b;">'+escapeHtml(shortText(item.message,90))+'</span></td>'+
    '<td>'+escapeHtml(dateLabel(item.submittedAt))+'</td>'+
    '<td>'+statusBadge(item.status)+'</td>'+
    '<td style="max-width:200px;white-space:normal;font-size:12px;color:#475569;">'+(item.response?escapeHtml(shortText(item.response,70)):'<span style="color:#94a3b8;">Belum ditanggapi</span>')+'</td>'+
    '<td><div style="display:flex;gap:6px;"><button type="button" class="btn btn-primary complaint-open-review" style="padding:7px 10px;" title="Tinjau / Balas"><i class="fa-solid fa-pen-to-square"></i></button><button type="button" class="btn btn-danger complaint-delete" style="min-height:auto;padding:7px 10px;" title="Hapus"><i class="fa-solid fa-trash"></i></button></div></td>'+
   '</tr>').join("")+
   '</tbody></table></div>'+
   (totalPages>1?'<div class="complaint-pagination"><span style="font-size:12px;color:#64748b;">Pilih jumlah baris di atas untuk menampilkan lebih banyak/sedikit data.</span><div class="complaint-pagination-btns"><button type="button" class="btn btn-outline complaint-page-prev"'+(hrdPage<=1?' disabled':'')+'>&laquo; Sebelumnya</button><button type="button" class="btn btn-outline complaint-page-next"'+(hrdPage>=totalPages?' disabled':'')+'>Berikutnya &raquo;</button></div></div>':'');

  container.querySelectorAll(".complaint-open-review").forEach(btn=>{
   btn.addEventListener("click",()=>{
    const id=btn.closest("tr")?.dataset.complaintId;
    const item=hrdRecords.find(r=>r.id===id);
    if(item)openHrdComplaintModal(item);
   });
  });
  container.querySelectorAll(".complaint-delete").forEach(btn=>{
   btn.addEventListener("click",()=>{
    const id=btn.closest("tr")?.dataset.complaintId;
    if(id)deleteComplaint(id,btn);
   });
  });
  container.querySelector(".complaint-page-prev")?.addEventListener("click",()=>window.renderHrdComplaints(hrdPage-1));
  container.querySelector(".complaint-page-next")?.addEventListener("click",()=>window.renderHrdComplaints(hrdPage+1));
 };

 async function deleteComplaint(id,button){
  if(!id||!currentUser||currentUser.role!=="HRD")return;
  if(!window.confirm("Hapus pengaduan ini secara permanen? Tindakan ini tidak dapat dibatalkan."))return;
  if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  try{
   const result=await cloudPost("deleteComplaint",{complaintId:id},1);
   if(!result||!result.ok)throw new Error(result?.error||"Pengaduan gagal dihapus.");
   toast("Pengaduan berhasil dihapus.","success");
   await window.loadHrdComplaints();
  }catch(error){toast("Gagal menghapus pengaduan: "+friendlyCloudError(error),"error");}
  finally{if(button&&button.isConnected){button.disabled=false;button.removeAttribute("aria-busy");}}
 }
 async function saveReview(id,status,response,button,modal){
  if(!id||!currentUser||currentUser.role!=="HRD")return;
  if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  try{
   const result=await cloudPost("reviewComplaint",{complaintId:id,status,response},1);
   if(!result||!result.ok)throw new Error(result?.error||"Tindak lanjut gagal disimpan.");
   if(modal)modal.classList.remove("show");
   toast("Tindak lanjut pengaduan berhasil disimpan.","success");
   await window.loadHrdComplaints();
  }catch(error){toast("Gagal menyimpan tindak lanjut: "+friendlyCloudError(error),"error");}
  finally{if(button&&button.isConnected){button.disabled=false;button.removeAttribute("aria-busy");}}
 }
})();
