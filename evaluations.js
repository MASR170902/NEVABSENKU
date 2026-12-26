/* NEV Evaluasi Staf — Daftar, Detail Anonim per Pertanyaan, Tabel Progres Staf, Review Individual, & Draft STAF. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const scaleHints=["Sangat Kurang","Kurang","Cukup","Baik","Sangat Baik"];
 const letters="ABCDEFGH";
 const chartPalette=["#dc2626","#ea580c","#d97706","#2563eb","#16a34a","#7c3aed","#0891b2","#db2777"];

 let hrdForms=[],hrdStaff=[],hrdSummary=null,stafForms=[];
 let editingFormId=null;
 let editingFormStatus=null;
 let activeFormId=null;
 let activeReviewStaffId=null;
 let activeStafFormId=null;
 let activeStafMode="list"; // "list" | "fill" | "view"
 let selectedTargetUserIds=new Set();
 let selectedTargetDivisions=new Set();
 let pendingMandatoryList=[];
 let mandatoryModalDismissedForFill=false;
 let staffState={search:"",status:"all",division:"all",sort:"name_asc",page:1,perPage:10};
 const expandedEssays=new Set();

 function notifyApp(id,title,body,kind,action){
  try{
   if(typeof window.NEVNotifications?.add!=="function")return;
   const uid=currentUser?.id||"guest";
   const key="nev_notification_feed_v1:"+uid;
   const existing=JSON.parse(localStorage.getItem(key)||"[]");
   if(Array.isArray(existing)&&existing.some(n=>n&&n.id===id))return;
   window.NEVNotifications.add({id,title,body,kind:kind||"info",action:action||null});
  }catch(_){}
 }
 function syncEvaluationNotifications(role,forms){
  if(!Array.isArray(forms)||!forms.length)return;
  const nowDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta"}).format(new Date());
  const addDays=(iso,n)=>{const d=new Date(iso+"T12:00:00+07:00");d.setDate(d.getDate()+n);return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta"}).format(d);};
  const soonLimit=addDays(nowDay,2);
  if(role==="HRD"){
   forms.filter(f=>f.status==="active").forEach(f=>{
    const c=computeFormCounts(f);
    if(c.total>0&&c.selesai===c.total){
     notifyApp("eval-hrd-done:"+f.id,"Evaluasi selesai 100%","Semua "+c.total+" staf target telah menyelesaikan \""+f.title+"\".","submission","hrd-evaluations");
    }else if(f.dueDate&&!f.expired&&f.dueDate>=nowDay&&f.dueDate<=soonLimit&&c.belum+c.proses>0){
     notifyApp("eval-hrd-due:"+f.id+":"+f.dueDate,"Tenggat evaluasi mendekat","\""+f.title+"\" berakhir "+fmtDateOnly(f.dueDate)+" ("+(c.belum+c.proses)+" staf belum selesai).","warning","hrd-evaluations");
    }
   });
  }else if(role==="STAF"){
   forms.filter(f=>f.status==="active"&&!f.expired&&!f.isExempted&&respStatus(f.myResponse)!=="selesai").forEach(f=>{
    if(f.mandatory){
     notifyApp("eval-staf-mand:"+f.id,"Evaluasi wajib dari HRD","Selesaikan \""+f.title+"\""+(f.dueDate?" sebelum "+fmtDateOnly(f.dueDate):"")+" untuk membuka semua fitur.","warning","staf-evaluations");
    }else if(f.dueDate&&f.dueDate>=nowDay&&f.dueDate<=soonLimit){
     notifyApp("eval-staf-due:"+f.id+":"+f.dueDate,"Tenggat evaluasi mendekat","\""+f.title+"\" berakhir "+fmtDateOnly(f.dueDate)+".","event","staf-evaluations");
    }else{
     notifyApp("eval-staf-new:"+f.id,"Evaluasi baru dari HRD","Kuesioner \""+f.title+"\" siap diisi.","info","staf-evaluations");
    }
   });
  }
 }
 function targetLabel(div,count,divs){
  if(div==="SELECTED")return count?"Staf Tertentu ("+count+")":"Staf Tertentu";
  if(div==="DIVISIONS"&&Array.isArray(divs)&&divs.length)return "Divisi: "+divs.join(", ");
  return !div||div==="ALL"?"Semua Staf":"Divisi "+div;
 }
 function formStatusBadgeHtml(form){
  if(form?.status==="draft")return '<span class="eval-q-status draft">Draf</span>';
  if(form?.status==="closed")return '<span class="eval-q-status closed">Ditutup</span>';
  if(form?.expired)return '<span class="eval-q-status expired">Lewat Tenggat</span>';
  if(form?.notStarted)return '<span class="eval-q-status proses">Terjadwal</span>';
  return '<span class="eval-q-status active">Aktif</span>';
 }
 function showPublishConfirmModal({title,message,summaryRows,confirmLabel,cancelLabel="Kembali dan Periksa",onConfirm}){
  $("evalPublishConfirmModal")?.remove();
  const modal=document.createElement("div");
  modal.id="evalPublishConfirmModal";
  modal.className="mandatory-eval-backdrop";
  modal.setAttribute("role","dialog");
  modal.setAttribute("aria-modal","true");
  modal.innerHTML=
   '<div class="mandatory-eval-card" style="max-width:500px;text-align:left;">'+
    '<div class="mandatory-eval-icon"><i class="fa-solid fa-clipboard-check"></i></div>'+
    '<h2 style="text-align:center;">'+esc(title)+'</h2>'+
    '<p class="mandatory-eval-desc" style="text-align:center;">'+esc(message)+'</p>'+
    '<div class="mandatory-eval-info"><div class="mandatory-eval-meta-grid">'+
     summaryRows.map(r=>'<div class="mandatory-eval-meta-item"><span>'+esc(r.label)+'</span><strong>'+esc(r.value)+'</strong></div>').join("")+
    '</div></div>'+
    '<div class="eval-q-confirm-actions">'+
     '<button type="button" class="btn btn-outline" id="evalConfirmCancel">'+esc(cancelLabel)+'</button>'+
     '<button type="button" class="btn btn-primary" id="evalConfirmProceed"><i class="fa-solid fa-check"></i> '+esc(confirmLabel)+'</button>'+
    '</div>'+
   '</div>';
  document.body.appendChild(modal);
  $("evalConfirmCancel")?.addEventListener("click",()=>modal.remove());
  $("evalConfirmProceed")?.addEventListener("click",async()=>{
   const btn=$("evalConfirmProceed");
   if(btn)btn.disabled=true;
   modal.remove();
   await onConfirm();
  });
 }
 function mandatoryBadgeHtml(form){
  return form?.mandatory
   ?'<span class="eval-q-badge-mandatory"><i class="fa-solid fa-lock"></i> Wajib Diisi</span>'
   :'<span class="eval-q-badge-optional">Tidak Wajib</span>';
 }
 function dueDateBadgeHtml(form){
  return form?.dueDate?'<span class="eval-q-badge-due"><i class="fa-regular fa-calendar"></i> Tenggat: '+esc(fmtDateOnly(form.dueDate))+'</span>':"";
 }
 function fmtDate(value){
  if(!value)return "-";
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return "-";
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(date);
 }
 function typeLabel(type){
  if(type==="scale")return "Skala 1–5";
  if(type==="choice")return "Pilihan Ganda";
  return "Isian (Esai)";
 }
 function emptyBox(msg,sub){
  return '<div class="complaint-empty"><i class="fa-regular fa-clipboard"></i><strong>'+esc(msg)+'</strong>'+(sub?'<span>'+esc(sub)+'</span>':'')+'</div>';
 }
 function errorBox(id,msg){
  const el=$(id);
  if(el)el.innerHTML='<div class="complaint-empty complaint-error">'+esc(msg)+'</div>';
 }
 function respStatus(resp){
  if(!resp)return "belum";
  return (resp.submissionStatus||resp.status)==="draft"?"proses":"selesai";
 }
 function isNonEmptyAnswer(ans){
  return ans&&ans.value!==null&&ans.value!==undefined&&String(ans.value).trim()!=="";
 }
 function fmtDateOnly(value){
  if(!value)return "-";
  const d=new Date(value+"T12:00:00+07:00");
  if(!Number.isFinite(d.getTime()))return value;
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeZone:"Asia/Jakarta"}).format(d);
 }
 function getTargetStaffForForm(form){
  if(form.status!=="draft"&&Array.isArray(form.targetSnapshotUserIds)){
   const snap=new Set(form.targetSnapshotUserIds);
   return hrdStaff.filter(u=>snap.has(u.id));
  }
  if(form.targetDivision==="SELECTED"&&Array.isArray(form.targetUserIds)){
   const idSet=new Set(form.targetUserIds);
   return hrdStaff.filter(u=>idSet.has(u.id));
  }
  if(form.targetDivision==="DIVISIONS"&&Array.isArray(form.targetDivisions)){
   const dSet=new Set(form.targetDivisions);
   return hrdStaff.filter(u=>dSet.has(u.division));
  }
  return hrdStaff.filter(u=>!form.targetDivision||form.targetDivision==="ALL"||u.division===form.targetDivision);
 }
 function getAvailableDivisions(){
  const divs=new Set(["Networking","Cyber","Sysadmin"]);
  hrdStaff.forEach(u=>{if(u.division)divs.add(String(u.division));});
  return [...divs].sort((a,b)=>a.localeCompare(b));
 }
 function syncTargetDivisionOptions(){
  const sel=$("hrdEvalTarget");
  if(!sel)return;
  const current=sel.value||"ALL";
  const divs=getAvailableDivisions();
  sel.innerHTML='<option value="ALL">Semua Staf</option>'+
   '<option value="DIVISIONS">Beberapa Divisi…</option>'+
   divs.map(d=>'<option value="'+esc(d)+'">Divisi '+esc(d)+'</option>').join("")+
   '<option value="SELECTED">Staf Tertentu…</option>';
  if([...sel.options].some(o=>o.value===current))sel.value=current;
  window.onHrdEvalTargetChange();
 }
 window.onHrdEvalTargetChange=function(){
  const sel=$("hrdEvalTarget"),wrap=$("hrdEvalSpecificStaffWrap"),multiWrap=$("hrdEvalMultiDivWrap");
  if(!sel)return;
  const showSel=sel.value==="SELECTED";
  const showMulti=sel.value==="DIVISIONS";
  if(wrap)wrap.classList.toggle("hidden",!showSel);
  if(multiWrap)multiWrap.classList.toggle("hidden",!showMulti);
  if(showSel)window.renderHrdSpecificStaffPicker();
  if(showMulti)renderMultiDivPicker();
 };
 function renderMultiDivPicker(){
  const list=$("hrdEvalMultiDivList"),count=$("hrdEvalMultiDivCount");
  if(!list)return;
  const divs=getAvailableDivisions();
  if(count)count.textContent=selectedTargetDivisions.size+" Divisi";
  list.innerHTML=divs.map(d=>'<label><input type="checkbox" value="'+esc(d)+'"'+(selectedTargetDivisions.has(d)?" checked":"")+'><span>'+esc(d)+'</span></label>').join("");
  list.querySelectorAll("input[type=checkbox]").forEach(cb=>cb.addEventListener("change",()=>{
   if(cb.checked)selectedTargetDivisions.add(cb.value);else selectedTargetDivisions.delete(cb.value);
   if(count)count.textContent=selectedTargetDivisions.size+" Divisi";
  }));
 }
 function renderSelectedChips(){
  const chips=$("hrdEvalSelectedChips");if(!chips)return;
  if(!selectedTargetUserIds.size){chips.innerHTML="";chips.classList.add("hidden");return;}
  chips.classList.remove("hidden");
  chips.innerHTML=[...selectedTargetUserIds].map(id=>{
   const u=hrdStaff.find(s=>s.id===id);
   const label=u?(u.name+" ("+(u.division||"-")+")"):id;
   return '<span class="eval-q-chip">'+esc(label)+'<button type="button" data-remove-id="'+esc(id)+'" aria-label="Hapus '+esc(label)+'">&times;</button></span>';
  }).join("");
  chips.querySelectorAll("button[data-remove-id]").forEach(btn=>btn.addEventListener("click",()=>{
   selectedTargetUserIds.delete(btn.dataset.removeId);
   window.renderHrdSpecificStaffPicker();
  }));
 }
 window.renderHrdSpecificStaffPicker=function(){
  const list=$("hrdEvalSpecificStaffList"),count=$("hrdEvalSelectedCount");
  if(!list)return;
  const q=String($("hrdEvalStaffPickSearch")?.value||"").trim().toLowerCase();
  const rows=hrdStaff.filter(u=>!q||String(u.name||"").toLowerCase().includes(q)||String(u.username||"").toLowerCase().includes(q));
  if(count)count.textContent=selectedTargetUserIds.size+" Dipilih";
  renderSelectedChips();
  list.innerHTML=rows.length
   ?rows.map(u=>'<label class="eval-q-specific-item"><input type="checkbox" value="'+esc(u.id)+'"'+(selectedTargetUserIds.has(u.id)?" checked":"")+'><span><strong>'+esc(u.name)+'</strong><small>'+esc(u.username||"-")+' · '+esc(u.division||"-")+'</small></span></label>').join("")
   :'<div style="grid-column:1/-1;color:#64748b;font-size:12px;">Tidak ada staf ditemukan.</div>';
  list.querySelectorAll("input[type=checkbox]").forEach(cb=>cb.addEventListener("change",()=>{
   if(cb.checked)selectedTargetUserIds.add(cb.value);else selectedTargetUserIds.delete(cb.value);
   if(count)count.textContent=selectedTargetUserIds.size+" Dipilih";
   renderSelectedChips();
  }));
 };
 window.updateHrdMandatoryHint=function(){
  const hint=$("hrdEvalMandatoryHint");if(!hint)return;
  const checked=document.querySelector('input[name="hrdEvalMandatory"]:checked')?.value==="true";
  hint.textContent=checked
   ?"Wajib Diisi: Staf yang menjadi target evaluasi harus menyelesaikan kuesioner sebelum dapat menggunakan fitur NEV Absenku lainnya."
   :"Tidak Wajib: Staf dapat mengisi evaluasi tanpa pembatasan akses terhadap fitur lainnya.";
 };
 function showHrdView(view){
  const topSum=$("hrdEvalTopSummary");
  const builder=$("hrdEvalBuilderSection");
  const overview=$("hrdEvalOverviewSection");
  const detail=$("hrdEvalDetailSection");
  const review=$("hrdEvalReviewSection");
  if(topSum)topSum.classList.toggle("hidden",view!=="overview");
  if(builder)builder.classList.toggle("hidden",view!=="overview");
  if(overview)overview.classList.toggle("hidden",view!=="overview");
  if(detail)detail.classList.toggle("hidden",view!=="detail");
  if(review)review.classList.toggle("hidden",view!=="review");
  if(view!=="overview")window.scrollTo({top:0,behavior:"smooth"});
 }

 /* =========================================================
    BUILDER PERTANYAAN (VERTIKAL + CREATE / EDIT + URUTAN)
 ========================================================= */
 function createOptionRow(value){
  const item=document.createElement("div");
  item.className="eval-q-opt-row";
  item.innerHTML='<span class="eval-q-opt-letter">A.</span><input type="text" class="form-control eval-q-opt-input" maxlength="100" placeholder="Tulis pilihan jawaban…" value="'+esc(value||"")+'"><button type="button" class="eval-q-opt-del" title="Hapus opsi" aria-label="Hapus opsi"><i class="fa-solid fa-xmark"></i></button>';
  item.querySelector(".eval-q-opt-del").addEventListener("click",()=>{
   const list=item.parentElement;
   if(!list||list.children.length<=2){toast("Pilihan ganda minimal memiliki 2 opsi.","error");return;}
   item.remove();
   renumberOptions(list);
  });
  return item;
 }
 function renumberOptions(listEl){
  if(!listEl)return;
  Array.from(listEl.children).forEach((row,idx)=>{
   const badge=row.querySelector(".eval-q-opt-letter");
   if(badge)badge.textContent=(letters[idx]||String(idx+1))+".";
   const input=row.querySelector(".eval-q-opt-input");
   if(input)input.placeholder="Pilihan "+(letters[idx]||idx+1);
  });
 }
 function createQuestionRow(initial){
  const row=document.createElement("div");
  row.className="eval-q-builder-item";
  if(initial?.id)row.dataset.questionId=initial.id;
  const type=initial?.type||"scale";
  row.innerHTML=
   '<div class="eval-q-builder-top"><span class="eval-q-badge">Pertanyaan 1</span>'+
   '<div class="eval-q-builder-controls">'+
    '<button type="button" class="eval-q-move-btn eval-q-up" title="Geser ke atas" aria-label="Geser pertanyaan ke atas"><i class="fa-solid fa-arrow-up"></i></button>'+
    '<button type="button" class="eval-q-move-btn eval-q-down" title="Geser ke bawah" aria-label="Geser pertanyaan ke bawah"><i class="fa-solid fa-arrow-down"></i></button>'+
    '<label class="eval-q-required"><input type="checkbox" class="eval-q-req" '+(initial?.required===false?'':'checked')+'> Wajib diisi</label>'+
    '<button type="button" class="eval-q-remove"><i class="fa-solid fa-trash"></i> Hapus</button>'+
   '</div></div>'+
   '<div class="eval-q-builder-row"><input type="text" class="form-control eval-q-text" maxlength="300" placeholder="Tulis pertanyaan evaluasi…" required value="'+esc(initial?.label||"")+'">'+
   '<select class="form-control eval-q-type"><option value="scale"'+(type==="scale"?" selected":"")+'>Skala 1–5</option><option value="choice"'+(type==="choice"?" selected":"")+'>Pilihan Ganda (A, B, C…)</option><option value="text"'+(type==="text"?" selected":"")+'>Isian (Esai)</option></select></div>'+
   '<div class="eval-q-options-wrap" '+(type==="choice"?"":"hidden")+'><div class="eval-q-options-head"><span>Opsi Pilihan Ganda (A–H)</span><button type="button" class="btn btn-outline eval-q-add-opt"><i class="fa-solid fa-plus"></i> Tambah Opsi</button></div><div class="eval-q-opt-list"></div></div>';
  const typeSel=row.querySelector(".eval-q-type"),optWrap=row.querySelector(".eval-q-options-wrap"),optList=row.querySelector(".eval-q-opt-list");
  const initialOpts=Array.isArray(initial?.options)&&initial.options.length?initial.options:["","",""];
  initialOpts.slice(0,8).forEach(opt=>optList.appendChild(createOptionRow(opt)));
  renumberOptions(optList);
  row.querySelector(".eval-q-add-opt").addEventListener("click",()=>{
   if(optList.children.length>=8){toast("Maksimal 8 opsi (A–H) per pertanyaan.","error");return;}
   optList.appendChild(createOptionRow(""));
   renumberOptions(optList);
  });
  typeSel.addEventListener("change",()=>{
   optWrap.hidden=typeSel.value!=="choice";
   if(typeSel.value==="choice"&&optList.children.length<2){
    while(optList.children.length<3)optList.appendChild(createOptionRow(""));
    renumberOptions(optList);
   }
  });
  row.querySelector(".eval-q-up").addEventListener("click",()=>{
   const prev=row.previousElementSibling;
   if(prev){row.parentElement.insertBefore(row,prev);renumberQuestions();}
  });
  row.querySelector(".eval-q-down").addEventListener("click",()=>{
   const next=row.nextElementSibling;
   if(next){row.parentElement.insertBefore(next,row);renumberQuestions();}
  });
  row.querySelector(".eval-q-remove").addEventListener("click",()=>{
   const list=$("hrdEvalQuestionList");
   if(!list||list.children.length<=1){toast("Minimal harus ada 1 pertanyaan evaluasi.","error");return;}
   row.remove();
   renumberQuestions();
  });
  return row;
 }
 function renumberQuestions(){
  const list=$("hrdEvalQuestionList");if(!list)return;
  const rows=Array.from(list.children);
  rows.forEach((item,idx)=>{
   const badge=item.querySelector(".eval-q-badge");if(badge)badge.textContent="Pertanyaan "+(idx+1);
   const up=item.querySelector(".eval-q-up");if(up)up.disabled=idx===0;
   const down=item.querySelector(".eval-q-down");if(down)down.disabled=idx===rows.length-1;
  });
 }
 function resetHrdBuilder(){
  editingFormId=null;
  editingFormStatus=null;
  selectedTargetUserIds=new Set();
  selectedTargetDivisions=new Set();
  const title=$("hrdEvalBuilderTitle"),sub=$("hrdEvalBuilderSubtitle"),cancelBtn=$("hrdEvalCancelEditBtn"),submitBtn=$("hrdEvalSubmitBtn"),draftBtn=$("hrdEvalSaveDraftBtn");
  if(title)title.innerHTML='<i class="fa-solid fa-clipboard-list"></i> Buat Kuesioner Evaluasi';
  if(sub)sub.textContent="Susun pertanyaan evaluasi secara vertikal agar mudah diisi oleh staf.";
  if(cancelBtn)cancelBtn.classList.add("hidden");
  if(draftBtn)draftBtn.classList.remove("hidden");
  if(submitBtn)submitBtn.innerHTML='<i class="fa-solid fa-paper-plane"></i> Publikasikan Evaluasi';
  $("hrdEvalCreateForm")?.reset();
  if($("hrdEvalStartDate"))$("hrdEvalStartDate").value="";
  if($("hrdEvalDueDate"))$("hrdEvalDueDate").value="";
  if($("hrdEvalInstructions"))$("hrdEvalInstructions").value="";
  const optFalse=document.querySelector('input[name="hrdEvalMandatory"][value="false"]');
  if(optFalse)optFalse.checked=true;
  window.updateHrdMandatoryHint();
  window.onHrdEvalTargetChange();
  const list=$("hrdEvalQuestionList");if(!list)return;
  list.replaceChildren(createQuestionRow({type:"scale",required:true}));
  renumberQuestions();
 }
 window.cancelEditHrdEvaluation=function(){resetHrdBuilder();};
 function startEditHrdEvaluation(form){
  if(!form)return;
  editingFormId=form.id;
  editingFormStatus=form.status||"active";
  selectedTargetUserIds=new Set(Array.isArray(form.targetUserIds)?form.targetUserIds:[]);
  selectedTargetDivisions=new Set(Array.isArray(form.targetDivisions)?form.targetDivisions:[]);
  showHrdView("overview");
  const title=$("hrdEvalBuilderTitle"),sub=$("hrdEvalBuilderSubtitle"),cancelBtn=$("hrdEvalCancelEditBtn"),submitBtn=$("hrdEvalSubmitBtn"),draftBtn=$("hrdEvalSaveDraftBtn");
  if(title)title.innerHTML='<i class="fa-solid fa-pen-to-square"></i> Edit Kuesioner Evaluasi';
  if(sub)sub.textContent="Perbarui informasi, target, kewajiban, atau pertanyaan. ID pertanyaan lama dipertahankan agar jawaban sebelumnya tetap terhubung.";
  if(cancelBtn)cancelBtn.classList.remove("hidden");
  if(draftBtn)draftBtn.classList.toggle("hidden",form.status!=="draft");
  if(submitBtn)submitBtn.innerHTML=form.status==="draft"
   ?'<i class="fa-solid fa-floppy-disk"></i> Simpan Perubahan Draf'
   :'<i class="fa-solid fa-floppy-disk"></i> Simpan Perubahan Evaluasi';
  syncTargetDivisionOptions();
  if($("hrdEvalTitle"))$("hrdEvalTitle").value=form.title||"";
  if($("hrdEvalTarget"))$("hrdEvalTarget").value=form.targetDivision||"ALL";
  if($("hrdEvalDescription"))$("hrdEvalDescription").value=form.description||"";
  if($("hrdEvalInstructions"))$("hrdEvalInstructions").value=form.instructions||"";
  if($("hrdEvalStartDate"))$("hrdEvalStartDate").value=form.startDate||"";
  if($("hrdEvalDueDate"))$("hrdEvalDueDate").value=form.dueDate||"";
  const mRadio=document.querySelector('input[name="hrdEvalMandatory"][value="'+(form.mandatory?"true":"false")+'"]');
  if(mRadio)mRadio.checked=true;
  window.updateHrdMandatoryHint();
  window.onHrdEvalTargetChange();
  const list=$("hrdEvalQuestionList");
  if(list){
   const qs=Array.isArray(form.questions)&&form.questions.length?form.questions:[{type:"scale",required:true}];
   list.replaceChildren(...qs.map(q=>createQuestionRow(q)));
   renumberQuestions();
  }
  $("hrdEvalBuilderSection")?.scrollIntoView({behavior:"smooth",block:"start"});
 }
 window.addHrdEvalQuestion=function(){
  const list=$("hrdEvalQuestionList");if(!list)return;
  if(list.children.length>=25){toast("Maksimal 25 pertanyaan per evaluasi.","error");return;}
  list.appendChild(createQuestionRow({type:"scale",required:true}));
  renumberQuestions();
 };

 function readBuilderPayload(statusOverride){
  const title=$("hrdEvalTitle")?.value.trim()||"";
  const targetDivision=$("hrdEvalTarget")?.value||"ALL";
  const targetDivisions=targetDivision==="DIVISIONS"?[...selectedTargetDivisions]:[];
  const targetUserIds=targetDivision==="SELECTED"?[...selectedTargetUserIds]:[];
  const mandatory=document.querySelector('input[name="hrdEvalMandatory"]:checked')?.value==="true";
  const startDate=$("hrdEvalStartDate")?.value||null;
  const dueDate=$("hrdEvalDueDate")?.value||null;
  const description=$("hrdEvalDescription")?.value.trim()||"";
  const instructions=$("hrdEvalInstructions")?.value.trim()||"";
  if(title.length<3){toast("Judul evaluasi minimal 3 karakter.","error");return null;}
  if(targetDivision==="SELECTED"&&!targetUserIds.length){toast("Pilih minimal satu staf target.","error");return null;}
  if(targetDivision==="DIVISIONS"&&!targetDivisions.length){toast("Pilih minimal satu divisi target.","error");return null;}
  if(startDate&&dueDate&&dueDate<startDate){toast("Tenggat waktu tidak boleh lebih awal daripada tanggal mulai.","error");return null;}
  const rows=Array.from($("hrdEvalQuestionList")?.children||[]);
  const questions=rows.map(row=>{
   const id=row.dataset.questionId||undefined;
   const label=row.querySelector(".eval-q-text")?.value.trim()||"";
   const type=row.querySelector(".eval-q-type")?.value||"scale";
   const required=!!row.querySelector(".eval-q-req")?.checked;
   const options=type==="choice"
    ?Array.from(row.querySelectorAll(".eval-q-opt-input")).map(el=>el.value.trim()).filter(Boolean)
    :[];
   return {id,label,type,required,options};
  });
  if(!questions.length){toast("Minimal harus ada 1 pertanyaan evaluasi.","error");return null;}
  if(questions.some(q=>q.label.length<3)){toast("Setiap pertanyaan minimal 3 karakter.","error");return null;}
  if(questions.some(q=>q.type==="choice"&&new Set(q.options).size<2)){toast("Pertanyaan pilihan ganda minimal memiliki 2 opsi unik.","error");return null;}
  const draftTargetForm={status:"draft",targetDivision,targetDivisions,targetUserIds};
  const estimatedTargetCount=getTargetStaffForForm(draftTargetForm).length;
  return {
   title,description,instructions,targetDivision,targetDivisions,targetUserIds,
   mandatory,startDate,dueDate,questions,
   status:statusOverride,estimatedTargetCount
  };
 }

 async function executeSaveHrdEvaluation(payload,isDraft){
  const button=isDraft?$("hrdEvalSaveDraftBtn"):$("hrdEvalSubmitBtn");
  if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  try{
   const action=editingFormId?"updateEvaluationForm":"createEvaluationForm";
   const body=editingFormId?{formId:editingFormId,...payload}:payload;
   const result=await cloudPost(action,body,1);
   if(!result?.ok)throw new Error(result?.error||"Evaluasi gagal disimpan.");
   const wasEditing=Boolean(editingFormId);
   const createdId=result.form?.id;
   resetHrdBuilder();
   if(!wasEditing&&!isDraft&&createdId){
    notifyApp("eval-pub:"+createdId,"Evaluasi dipublikasikan","\""+payload.title+"\" telah dikirim ke "+payload.estimatedTargetCount+" staf target"+(payload.mandatory?" (Wajib Diisi)":""),"submission","hrd-evaluations");
   }
   toast(
    isDraft?"Draf evaluasi berhasil disimpan.":(wasEditing?"Perubahan evaluasi berhasil disimpan.":"Evaluasi berhasil dipublikasikan ke STAF."),
    "success"
   );
   await loadHrdEvaluations();
  }catch(error){
   toast("Gagal menyimpan evaluasi: "+friendlyCloudError(error),"error");
  }finally{
   if(button){button.disabled=false;button.removeAttribute("aria-busy");}
  }
 }

 window.saveHrdEvaluationDraft=async function(){
  if(!currentUser||currentUser.role!=="HRD"){toast("Hanya HRD yang dapat mengelola evaluasi.","error");return;}
  const payload=readBuilderPayload("draft");
  if(!payload)return;
  await executeSaveHrdEvaluation(payload,true);
 };

 window.submitHrdEvaluationForm=async function(event){
  event.preventDefault();
  if(!currentUser||currentUser.role!=="HRD"){toast("Hanya HRD yang dapat mengelola evaluasi.","error");return;}
  const isEditingDraft=editingFormId&&editingFormStatus==="draft";
  const payload=readBuilderPayload(isEditingDraft?"draft":"active");
  if(!payload)return;
  if(isEditingDraft){
   await executeSaveHrdEvaluation(payload,true);
   return;
  }
  const summaryRows=[
   {label:"Nama Evaluasi",value:payload.title},
   {label:"Target Peserta",value:targetLabel(payload.targetDivision,payload.targetUserIds.length,payload.targetDivisions)},
   {label:"Jumlah Staf Target",value:payload.estimatedTargetCount+" Staf"},
   {label:"Kewajiban",value:payload.mandatory?"WAJIB DIISI":"Tidak Wajib"},
   {label:"Periode",value:(payload.startDate?fmtDateOnly(payload.startDate):"Langsung")+" s.d. "+(payload.dueDate?fmtDateOnly(payload.dueDate):"Tanpa batas")},
   {label:"Jumlah Pertanyaan",value:payload.questions.length+" Pertanyaan"}
  ];
  const msg=editingFormId
   ?"Perubahan pada evaluasi ini akan langsung berlaku bagi seluruh "+payload.estimatedTargetCount+" staf target"+(payload.mandatory?". Status WAJIB DIISI akan mengunci fitur staf yang belum selesai.":"." )
   :"Anda akan memublikasikan \""+payload.title+"\" kepada "+payload.estimatedTargetCount+" staf. "+(payload.mandatory?"Evaluasi ini bersifat WAJIB DIISI sehingga seluruh staf target harus menyelesaikannya sebelum dapat menggunakan fitur NEV Absenku lainnya.":"Evaluasi ini bersifat tidak wajib.");
  showPublishConfirmModal({
   title:editingFormId?"Konfirmasi Perubahan Evaluasi":"Konfirmasi Publikasi Evaluasi",
   message:msg,
   summaryRows,
   confirmLabel:editingFormId?"Ya, Simpan Perubahan":"Ya, Publikasikan",
   onConfirm:()=>executeSaveHrdEvaluation(payload,false)
  });
 };

 /* =========================================================
    CHARTS & FORMATTER (ANONIM UNTUK HASIL UTAMA!)
 ========================================================= */
 function polarPoint(cx,cy,r,angleDeg){
  const rad=(angleDeg-90)*Math.PI/180;
  return {x:cx+r*Math.cos(rad),y:cy+r*Math.sin(rad)};
 }
 function buildPieSvg(slices,total){
  const cx=90,cy=90,r=82;
  if(!total)return '<div class="eval-q-pie-empty">Belum ada respons masuk</div>';
  const nonZero=slices.filter(s=>s.count>0);
  if(nonZero.length===1){
   const s=nonZero[0];
   return '<svg class="eval-q-pie-svg" viewBox="0 0 180 180" role="img" aria-label="Grafik distribusi jawaban"><circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="'+s.color+'" stroke="#ffffff" stroke-width="2"/><text x="'+cx+'" y="'+(cy+5)+'" text-anchor="middle" fill="#ffffff" font-size="13" font-weight="700">100%</text></svg>';
  }
  let startAngle=0,paths="",labels="";
  slices.forEach(s=>{
   if(!s.count)return;
   const pct=s.count/total*100;
   const sweep=s.count/total*360;
   const endAngle=startAngle+sweep;
   const p1=polarPoint(cx,cy,r,startAngle);
   const p2=polarPoint(cx,cy,r,endAngle);
   const largeArc=sweep>180?1:0;
   paths+='<path d="M '+cx+' '+cy+' L '+p1.x.toFixed(2)+' '+p1.y.toFixed(2)+' A '+r+' '+r+' 0 '+largeArc+' 1 '+p2.x.toFixed(2)+' '+p2.y.toFixed(2)+' Z" fill="'+s.color+'" stroke="#ffffff" stroke-width="2"><title>'+esc(s.label)+': '+s.count+' ('+pct.toFixed(1)+'%)</title></path>';
   if(pct>=6){
    const mid=polarPoint(cx,cy,r*0.62,startAngle+sweep/2);
    labels+='<text x="'+mid.x.toFixed(2)+'" y="'+(mid.y+4).toFixed(2)+'" text-anchor="middle" fill="#ffffff" font-size="11.5" font-weight="700">'+pct.toFixed(1)+'%</text>';
   }
   startAngle=endAngle;
  });
  return '<svg class="eval-q-pie-svg" viewBox="0 0 180 180" role="img" aria-label="Grafik distribusi jawaban">'+paths+labels+'</svg>';
 }
 function formatAnswerDisplay(ans,form){
  if(!isNonEmptyAnswer(ans))return "Belum dijawab";
  if(ans.type==="scale")return ans.value+" ("+(scaleHints[Number(ans.value)-1]||"")+")";
  if(ans.type==="choice"){
   const q=(form?.questions||[]).find(item=>item.id===ans.questionId);
   const idx=q&&Array.isArray(q.options)?q.options.indexOf(String(ans.value)):-1;
   return idx>=0&&letters[idx]?letters[idx]+". "+ans.value:String(ans.value);
  }
  return String(ans.value);
 }
 function exportEvaluationExcel(form){
  const submitted=(Array.isArray(form.responses)?form.responses:[]).filter(r=>respStatus(r)==="selesai");
  const headers=["Nama Staf","NIM","Divisi","Mulai Pengisian","Terakhir Diperbarui","Waktu Pengiriman",...(form.questions||[]).map((q,i)=>"P"+(i+1)+". "+q.label)];
  const rows=submitted.map(r=>[
   r.staffName||"-",
   r.staffUsername||"-",
   r.division||"-",
   r.startedAt?fmtDate(r.startedAt):"-",
   r.updatedAt?fmtDate(r.updatedAt):"-",
   r.submittedAt?fmtDate(r.submittedAt):"-",
   ...(form.questions||[]).map(q=>{
    const ans=(r.answers||[]).find(a=>a.questionId===q.id);
    return ans?formatAnswerDisplay(ans,form):"Belum dijawab";
   })
  ]);
  const safeName=String(form.title||"evaluasi").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"evaluasi";
  if(typeof XLSX!=="undefined"&&XLSX.utils){
   const wb=XLSX.utils.book_new();
   const ws=XLSX.utils.aoa_to_sheet([headers,...rows]);
   XLSX.utils.book_append_sheet(wb,ws,"Hasil Evaluasi");
   XLSX.writeFile(wb,"nev-"+safeName+".xlsx");
   toast("Data evaluasi berhasil disimpan sebagai Excel.","success");
   return;
  }
  const csv=[headers,...rows].map(line=>line.map(cell=>'"'+String(cell).replace(/"/g,'""')+'"').join(",")).join("\n");
  const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;link.download="nev-"+safeName+".csv";
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  toast("Data evaluasi individual berhasil disimpan sebagai CSV.","success");
 }
 function exportEvaluationAnonymousExcel(form){
  const submitted=(Array.isArray(form.responses)?form.responses:[]).filter(r=>respStatus(r)==="selesai");
  const counts=computeFormCounts(form);
  const aoa=[
   ["LAPORAN HASIL EVALUASI ANONIM — "+String(form.title||"Evaluasi")],
   ["Target",targetLabel(form.targetDivision,form.targetUserIds?.length,form.targetDivisions)],
   ["Total Target",counts.total,"Selesai",counts.selesai,"Proses",counts.proses,"Belum",counts.belum,"Dibebaskan",counts.dibebaskan],
   []
  ];
  (form.questions||[]).forEach((q,qIdx)=>{
   aoa.push(["Pertanyaan "+(qIdx+1),q.label,"Tipe",typeLabel(q.type)]);
   const rawVals=submitted.map(r=>(r.answers||[]).find(a=>a.questionId===q.id)?.value).filter(v=>v!==null&&v!==undefined&&String(v).trim()!=="");
   if(q.type==="text"){
    aoa.push(["No. Anonim","Jawaban (Tanpa Identitas)"]);
    rawVals.forEach((v,idx)=>aoa.push(["Jawaban "+(idx+1),String(v)]));
    if(!rawVals.length)aoa.push(["-","Belum ada jawaban"]);
   }else{
    const buckets=q.type==="choice"
     ?(q.options||[]).map((opt,oIdx)=>({label:(letters[oIdx]?letters[oIdx]+". ":"")+opt,count:rawVals.filter(v=>String(v)===opt).length}))
     :[1,2,3,4,5].map(n=>({label:n+" — "+scaleHints[n-1],count:rawVals.filter(v=>Number(v)===n).length}));
    const tot=buckets.reduce((s,b)=>s+b.count,0);
    if(q.type==="scale"&&tot>0){
     aoa.push(["Rata-rata",(rawVals.reduce((s,v)=>s+Number(v),0)/tot).toFixed(2)+" / 5"]);
    }
    aoa.push(["Opsi","Jumlah Respons","Persentase"]);
    buckets.forEach(b=>aoa.push([b.label,b.count,(tot?(b.count/tot*100):0).toFixed(1)+"%"]));
   }
   aoa.push([]);
  });
  const safeName=String(form.title||"evaluasi").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"evaluasi";
  if(typeof XLSX!=="undefined"&&XLSX.utils){
   const wb=XLSX.utils.book_new();
   const ws=XLSX.utils.aoa_to_sheet(aoa);
   XLSX.utils.book_append_sheet(wb,ws,"Hasil Anonim");
   XLSX.writeFile(wb,"nev-"+safeName+"-anonim.xlsx");
   toast("Hasil evaluasi anonim berhasil disimpan sebagai Excel.","success");
   return;
  }
  const csv=aoa.map(line=>line.map(cell=>'"'+String(cell).replace(/"/g,'""')+'"').join(",")).join("\n");
  const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;link.download="nev-"+safeName+"-anonim.csv";
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  toast("Hasil evaluasi anonim berhasil disimpan sebagai CSV.","success");
 }

 /* =========================================================
    HRD LOAD + DAFTAR EVALUASI
 ========================================================= */
 window.loadHrdEvaluations=async function(){
  if(!currentUser||currentUser.role!=="HRD")return;
  if(!$("hrdEvalQuestionList")?.children.length)resetHrdBuilder();
  const box=$("hrdEvalFormList");
  if(box&&!activeFormId)box.innerHTML='<div class="complaint-empty">Memuat daftar evaluasi…</div>';
  try{
   const result=await cloudPost("getEvaluationForms",{},1);
   if(!result?.ok)throw new Error(result?.error||"Data evaluasi tidak dapat dimuat.");
   hrdForms=Array.isArray(result.forms)?result.forms:[];
   hrdStaff=Array.isArray(result.staff)?result.staff:[];
   hrdSummary=result.summary||null;
   syncTargetDivisionOptions();
   syncCreatorFilterOptions();
   renderHrdTopSummary();
   renderHrdEvaluations();
   syncEvaluationNotifications("HRD",hrdForms);
   if(activeFormId){
    const current=hrdForms.find(f=>f.id===activeFormId);
    if(!current){activeFormId=null;activeReviewStaffId=null;showHrdView("overview");}
    else if(activeReviewStaffId){renderHrdReviewPage(current,activeReviewStaffId);}
    else{renderHrdDetailPage(current);}
   }else{
    showHrdView("overview");
   }
  }catch(error){
   errorBox("hrdEvalFormList","Gagal memuat evaluasi: "+friendlyCloudError(error));
  }
 };

 function computeFormCounts(form){
  const target=getTargetStaffForForm(form);
  const exempted=new Set(Array.isArray(form.exemptedUserIds)?form.exemptedUserIds:[]);
  const respByStaff=new Map((form.responses||[]).map(r=>[r.staffId,r]));
  let selesai=0,proses=0,belum=0,dibebaskan=0;
  target.forEach(u=>{
   if(exempted.has(u.id)){dibebaskan++;return;}
   const st=respStatus(respByStaff.get(u.id));
   if(st==="selesai")selesai++;
   else if(st==="proses")proses++;
   else belum++;
  });
  return {total:Math.max(0,target.length-dibebaskan),rawTotal:target.length,belum,proses,selesai,dibebaskan};
 }
 function syncCreatorFilterOptions(){
  const sel=$("hrdEvalCreatorFilter");if(!sel)return;
  const current=sel.value||"all";
  const creators=[...new Set(hrdForms.map(f=>f.creatorName||"Admin HRD"))].sort((a,b)=>a.localeCompare(b,"id"));
  sel.innerHTML='<option value="all">Semua Pembuat</option>'+creators.map(c=>'<option value="'+esc(c)+'">'+esc(c)+'</option>').join("");
  if([...sel.options].some(o=>o.value===current))sel.value=current;
 }
 function renderHrdTopSummary(){
  const wrap=$("hrdEvalTopSummary");if(!wrap)return;
  const s=hrdSummary||{
   totalForms:hrdForms.length,
   activeForms:hrdForms.filter(f=>f.status==="active").length,
   mandatoryForms:hrdForms.filter(f=>f.status==="active"&&f.mandatory).length,
   uniqueTargetStaff:new Set(hrdForms.filter(f=>f.status!=="draft").flatMap(f=>getTargetStaffForForm(f).map(u=>u.id))).size,
   notStartedAssignments:hrdForms.filter(f=>f.status==="active").reduce((sum,f)=>sum+computeFormCounts(f).belum,0),
   inProgressAssignments:hrdForms.filter(f=>f.status==="active").reduce((sum,f)=>sum+computeFormCounts(f).proses,0),
   completedAssignments:hrdForms.filter(f=>f.status==="active").reduce((sum,f)=>sum+computeFormCounts(f).selesai,0)
  };
  wrap.innerHTML=
   '<div class="eval-q-stat-card is-total"><span>Total Evaluasi</span><strong>'+s.totalForms+'</strong><small>Semua status</small></div>'+
   '<div class="eval-q-stat-card"><span>Aktif</span><strong>'+s.activeForms+'</strong><small>Sedang berjalan</small></div>'+
   '<div class="eval-q-stat-card is-belum"><span>Evaluasi Wajib</span><strong>'+s.mandatoryForms+'</strong><small>Aktif &amp; mengunci</small></div>'+
   '<div class="eval-q-stat-card"><span>Staf Target</span><strong>'+s.uniqueTargetStaff+'</strong><small>Staf unik</small></div>'+
   '<div class="eval-q-stat-card is-belum"><span>Belum</span><strong>'+s.notStartedAssignments+'</strong><small>Penugasan aktif</small></div>'+
   '<div class="eval-q-stat-card is-proses"><span>Proses</span><strong>'+s.inProgressAssignments+'</strong><small>Draft aktif</small></div>'+
   '<div class="eval-q-stat-card is-selesai"><span>Selesai</span><strong>'+s.completedAssignments+'</strong><small>Terkirim aktif</small></div>'+
   '<p class="eval-q-top-note">Staf Target dihitung unik tanpa duplikasi lintas evaluasi. Angka Belum, Proses, dan Selesai adalah total penugasan pada evaluasi yang berstatus Aktif.</p>';
 }

 window.renderHrdEvaluations=function(){
  const box=$("hrdEvalFormList");if(!box)return;
  const filter=$("hrdEvalStatusFilter")?.value||"all";
  const mandFilter=$("hrdEvalMandatoryFilter")?.value||"all";
  const creatorFilter=$("hrdEvalCreatorFilter")?.value||"all";
  const sortOrder=$("hrdEvalSortOrder")?.value||"newest";
  const q=String($("hrdEvalSearch")?.value||"").trim().toLowerCase();
  let rows=hrdForms.filter(f=>{
   if(filter!=="all"&&f.status!==filter)return false;
   if(mandFilter==="mandatory"&&!f.mandatory)return false;
   if(mandFilter==="optional"&&f.mandatory)return false;
   if(creatorFilter!=="all"&&(f.creatorName||"Admin HRD")!==creatorFilter)return false;
   if(q&&!String(f.title||"").toLowerCase().includes(q)&&!String(f.description||"").toLowerCase().includes(q))return false;
   return true;
  });
  rows.sort((a,b)=>{
   const cmp=String(a.createdAt||"").localeCompare(String(b.createdAt||""));
   return sortOrder==="oldest"?cmp:-cmp;
  });
  if(!rows.length){
   box.innerHTML=emptyBox("Belum ada kuesioner evaluasi","Buat kuesioner baru melalui formulir di atas atau ubah filter pencarian.");
   return;
  }
  box.innerHTML=rows.map(form=>{
   const counts=computeFormCounts(form);
   const qTotal=Array.isArray(form.questions)?form.questions.length:0;
   const isDraft=form.status==="draft";
   const active=form.status==="active";
   const pct=counts.total>0?Math.round(counts.selesai/counts.total*100):0;
   return '<article class="eval-q-card is-clickable" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div>'+
     '<div class="eval-q-pill-row">'+mandatoryBadgeHtml(form)+dueDateBadgeHtml(form)+'<span class="complaint-category">'+esc(targetLabel(form.targetDivision,form.targetUserIds?.length,form.targetDivisions))+'</span><span class="complaint-category">'+qTotal+' Pertanyaan</span></div>'+
     '<h4 class="eval-q-card-title">'+esc(form.title)+'</h4>'+
     '<div class="eval-q-card-meta"><span>Oleh '+esc(form.creatorName||"HRD")+'</span><span>&bull;</span><span>Dibuat '+esc(fmtDate(form.createdAt))+'</span>'+(form.publishedAt?'<span>&bull;</span><span>Terbit '+esc(fmtDateOnly(String(form.publishedAt).slice(0,10)))+'</span>':'')+'</div>'+
    '</div>'+formStatusBadgeHtml(form)+'</div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    (isDraft?'':'<div class="eval-q-prog-wrap" style="max-width:none;"><div class="eval-q-prog-meta"><span>Progres: <strong>'+counts.selesai+'/'+counts.total+'</strong> staf selesai'+(counts.dibebaskan?' · '+counts.dibebaskan+' dibebaskan':'')+'</span><span>'+pct+'%</span></div><div class="eval-q-prog-track"><div class="eval-q-prog-fill is-selesai" style="width:'+pct+'%"></div></div></div>')+
    '<div class="eval-q-mini-stats">'+
     '<div class="eval-q-mini-stat"><span>Target Staf</span><strong>'+counts.total+'</strong></div>'+
     '<div class="eval-q-mini-stat is-selesai"><span>Selesai</span><strong>'+counts.selesai+'</strong></div>'+
     '<div class="eval-q-mini-stat is-proses"><span>Proses</span><strong>'+counts.proses+'</strong></div>'+
     '<div class="eval-q-mini-stat is-belum"><span>Belum</span><strong>'+counts.belum+'</strong></div>'+
    '</div>'+
    '<div class="eval-q-actions">'+
     (isDraft
      ?'<button type="button" class="btn btn-primary eval-btn-publish"><i class="fa-solid fa-paper-plane"></i> Publikasikan</button>'
      :'<button type="button" class="btn btn-primary eval-btn-open"><i class="fa-solid fa-chart-pie"></i> Lihat Detail</button>')+
     '<button type="button" class="btn btn-outline eval-btn-edit"><i class="fa-solid fa-pen"></i> Edit</button>'+
     (isDraft?'':'<button type="button" class="btn btn-secondary eval-btn-toggle"><i class="fa-solid '+(active?"fa-lock":"fa-lock-open")+'"></i> '+(active?"Tutup":"Aktifkan")+'</button>')+
     '<button type="button" class="btn btn-outline eval-btn-duplicate"><i class="fa-solid fa-copy"></i> Duplikat</button>'+
     (isDraft?'':'<button type="button" class="btn btn-outline eval-btn-export"><i class="fa-solid fa-file-excel"></i> Simpan Data</button>')+
     '<button type="button" class="btn btn-danger eval-btn-delete"><i class="fa-solid fa-trash"></i> Hapus</button>'+
    '</div></article>';
  }).join("");

  box.querySelectorAll(".eval-btn-publish").forEach(btn=>btn.addEventListener("click",()=>{
   const form=hrdForms.find(f=>f.id===btn.closest(".eval-q-card")?.dataset.formId);
   if(form)confirmAndPublishDraft(form,btn);
  }));
  box.querySelectorAll(".eval-btn-open").forEach(btn=>btn.addEventListener("click",()=>{
   const id=btn.closest(".eval-q-card")?.dataset.formId;
   const form=hrdForms.find(f=>f.id===id);
   if(!form)return;
   activeFormId=form.id;
   activeReviewStaffId=null;
   staffState={search:"",status:"all",division:"all",sort:"name_asc",page:1,perPage:10};
   renderHrdDetailPage(form);
  }));
  box.querySelectorAll(".eval-btn-edit").forEach(btn=>btn.addEventListener("click",()=>{
   const form=hrdForms.find(f=>f.id===btn.closest(".eval-q-card")?.dataset.formId);
   if(form)startEditHrdEvaluation(form);
  }));
  box.querySelectorAll(".eval-btn-toggle").forEach(btn=>btn.addEventListener("click",()=>toggleFormStatus(btn.closest(".eval-q-card")?.dataset.formId,btn)));
  box.querySelectorAll(".eval-btn-duplicate").forEach(btn=>btn.addEventListener("click",()=>duplicateForm(btn.closest(".eval-q-card")?.dataset.formId,btn)));
  box.querySelectorAll(".eval-btn-export").forEach(btn=>btn.addEventListener("click",()=>{
   const form=hrdForms.find(f=>f.id===btn.closest(".eval-q-card")?.dataset.formId);
   if(form)exportEvaluationExcel(form);
  }));
  box.querySelectorAll(".eval-btn-delete").forEach(btn=>btn.addEventListener("click",()=>deleteWholeForm(btn.closest(".eval-q-card")?.dataset.formId,btn)));
 };

 function confirmAndPublishDraft(form,btn){
  const counts=computeFormCounts(form);
  showPublishConfirmModal({
   title:"Konfirmasi Publikasi Draf",
   message:"Anda akan memublikasikan \""+form.title+"\" kepada "+counts.rawTotal+" staf. "+(form.mandatory?"Evaluasi ini bersifat WAJIB DIISI sehingga seluruh staf target harus menyelesaikannya sebelum menggunakan fitur lain.":"Evaluasi ini bersifat tidak wajib."),
   summaryRows:[
    {label:"Nama Evaluasi",value:form.title},
    {label:"Target Peserta",value:targetLabel(form.targetDivision,form.targetUserIds?.length,form.targetDivisions)},
    {label:"Jumlah Staf Target",value:counts.rawTotal+" Staf"},
    {label:"Kewajiban",value:form.mandatory?"WAJIB DIISI":"Tidak Wajib"},
    {label:"Periode",value:(form.startDate?fmtDateOnly(form.startDate):"Langsung")+" s.d. "+(form.dueDate?fmtDateOnly(form.dueDate):"Tanpa batas")},
    {label:"Pertanyaan",value:(form.questions?.length||0)+" Pertanyaan"}
   ],
   confirmLabel:"Ya, Publikasikan",
   onConfirm:async()=>{
    if(btn)btn.disabled=true;
    try{
     const res=await cloudPost("updateEvaluationFormStatus",{formId:form.id,status:"active"},1);
     if(!res?.ok)throw new Error(res?.error||"Draf gagal dipublikasikan.");
     notifyApp("eval-pub:"+form.id,"Evaluasi dipublikasikan","\""+form.title+"\" telah aktif untuk "+counts.rawTotal+" staf target.","submission","hrd-evaluations");
     toast("Evaluasi berhasil dipublikasikan ke STAF.","success");
     await loadHrdEvaluations();
    }catch(e){toast("Gagal memublikasikan evaluasi: "+friendlyCloudError(e),"error");}finally{if(btn&&btn.isConnected)btn.disabled=false;}
   }
  });
 }

 async function duplicateForm(formId,btn){
  if(!formId)return;
  if(btn)btn.disabled=true;
  try{
   const res=await cloudPost("duplicateEvaluationForm",{formId},1);
   if(!res?.ok)throw new Error(res?.error||"Evaluasi gagal diduplikasi.");
   toast("Evaluasi berhasil diduplikasi sebagai Draf.","success");
   await loadHrdEvaluations();
  }catch(e){toast("Gagal menduplikasi: "+friendlyCloudError(e),"error");}finally{if(btn&&btn.isConnected)btn.disabled=false;}
 }

 async function toggleFormStatus(formId,btn){
  const form=hrdForms.find(f=>f.id===formId);if(!form)return;
  const next=form.status==="active"?"closed":"active";
  const counts=computeFormCounts(form);
  const proceed=async()=>{
   if(btn)btn.disabled=true;
   try{
    const res=await cloudPost("updateEvaluationFormStatus",{formId:form.id,status:next},1);
    if(!res?.ok)throw new Error(res?.error||"Status gagal diperbarui.");
    toast(next==="closed"?"Evaluasi ditutup. Penguncian wajib dihentikan tanpa menghapus riwayat.":"Evaluasi diaktifkan kembali.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal mengubah status: "+friendlyCloudError(e),"error");}finally{if(btn&&btn.isConnected)btn.disabled=false;}
  };
  if(next==="closed"&&counts.belum+counts.proses>0){
   showPublishConfirmModal({
    title:"Tutup Evaluasi?",
    message:"Terdapat "+(counts.belum+counts.proses)+" staf yang belum menyelesaikan evaluasi. Menutup evaluasi akan menghentikan pengiriman baru dan membebaskan kunci wajib tanpa menghapus jawaban yang sudah masuk.",
    summaryRows:[
     {label:"Nama Evaluasi",value:form.title},
     {label:"Selesai",value:counts.selesai+" Staf"},
     {label:"Belum / Proses",value:(counts.belum+counts.proses)+" Staf"},
     {label:"Kewajiban",value:form.mandatory?"Wajib Diisi":"Tidak Wajib"}
    ],
    confirmLabel:"Ya, Tutup Evaluasi",
    onConfirm:proceed
   });
   return;
  }
  await proceed();
 }
 async function deleteWholeForm(formId,btn){
  const form=hrdForms.find(f=>f.id===formId);
  if(!form||!confirm('Apakah Anda yakin ingin menghapus evaluasi "'+form.title+'" beserta seluruh respons staf?'))return;
  if(btn)btn.disabled=true;
  try{
   const res=await cloudPost("deleteEvaluationForm",{formId:form.id},1);
   if(!res?.ok)throw new Error(res?.error||"Evaluasi gagal dihapus.");
   if(activeFormId===form.id){activeFormId=null;activeReviewStaffId=null;}
   toast("Evaluasi dan seluruh responsnya berhasil dihapus.","success");
   await loadHrdEvaluations();
  }catch(e){toast("Gagal menghapus evaluasi: "+friendlyCloudError(e),"error");}finally{if(btn&&btn.isConnected)btn.disabled=false;}
 }

 /* =========================================================
    DETAIL EVALUASI: HASIL PERTANYAAN (ANONIM) + DAFTAR STAF
 ========================================================= */
 function renderQuestionResultCard(q,qIdx,submittedResponses){
  const rawVals=submittedResponses
   .map(r=>(r.answers||[]).find(a=>a.questionId===q.id)?.value)
   .filter(v=>v!==null&&v!==undefined&&String(v).trim()!=="");

  // Esai: 100% ANONIM, tampil penuh, dengan tombol lihat selengkapnya jika panjang
  if(q.type==="text"){
   const listHtml=rawVals.length
    ?'<div class="eval-q-essay-list">'+rawVals.map((val,idx)=>{
      const text=String(val);
      const key=q.id+":"+idx;
      const isLong=text.length>280;
      const expanded=expandedEssays.has(key);
      const display=isLong&&!expanded?text.slice(0,280)+"…":text;
      return '<div class="eval-q-essay-card"><span class="eval-q-essay-num">Jawaban '+(idx+1)+'</span><p class="eval-q-essay-text">'+esc(display)+'</p>'+
       (isLong?'<button type="button" class="eval-q-essay-toggle" data-essay-key="'+esc(key)+'">'+(expanded?"Tampilkan Lebih Sedikit":"Lihat Selengkapnya")+'</button>':'')+
      '</div>';
     }).join("")+'</div>'
    :'<div class="hrd-attach-empty">Belum ada jawaban esai yang masuk untuk pertanyaan ini.</div>';
   return '<article class="eval-q-result-card">'+
    '<div class="eval-q-result-head"><div><h4>Pertanyaan '+(qIdx+1)+': '+esc(q.label)+'</h4><div class="eval-q-result-meta"><span class="complaint-category">'+esc(typeLabel(q.type))+'</span><span>Jumlah respons: <strong>'+rawVals.length+'</strong></span></div></div></div>'+
    listHtml+
   '</article>';
  }

  // Skala 1-5 atau Pilihan Ganda: Pie + Horizontal Bar Chart (tanpa identitas!)
  let buckets=[];
  if(q.type==="choice"){
   buckets=(q.options||[]).map((opt,oIdx)=>({
    label:(letters[oIdx]?letters[oIdx]+". ":"")+opt,
    count:rawVals.filter(v=>String(v)===opt).length,
    color:chartPalette[oIdx%chartPalette.length]
   }));
  }else{
   buckets=[1,2,3,4,5].map((n,sIdx)=>({
    label:n+" — "+scaleHints[n-1],
    count:rawVals.filter(v=>Number(v)===n).length,
    color:chartPalette[sIdx%chartPalette.length]
   }));
  }
  const total=buckets.reduce((sum,b)=>sum+b.count,0);
  const avgVal=q.type==="scale"&&total>0?(rawVals.reduce((s,v)=>s+Number(v),0)/total).toFixed(2):null;
  const bars=buckets.map(b=>{
   const pct=total?(b.count/total*100):0;
   return '<div class="eval-q-bar-row"><div class="eval-q-bar-top"><span class="eval-q-bar-label"><span class="eval-q-legend-dot" style="background:'+b.color+'"></span>'+esc(b.label)+'</span><span class="eval-q-bar-val">'+b.count+' respons ('+pct.toFixed(1)+'%)</span></div><div class="eval-q-bar-track"><div class="eval-q-bar-fill" style="width:'+pct.toFixed(1)+'%;background:'+b.color+'"></div></div></div>';
  }).join("");
  return '<article class="eval-q-result-card">'+
   '<div class="eval-q-result-head"><div><h4>Pertanyaan '+(qIdx+1)+': '+esc(q.label)+'</h4><div class="eval-q-result-meta"><span class="complaint-category">'+esc(typeLabel(q.type))+'</span><span>Jumlah respons: <strong>'+total+'</strong></span>'+(avgVal?'<span class="eval-q-avg-pill">Rata-rata: '+avgVal+' / 5</span>':'')+'</div></div></div>'+
   (total?'<div class="eval-q-chart-body"><div class="eval-q-pie-wrap">'+buildPieSvg(buckets,total)+'</div><div class="eval-q-bar-list">'+bars+'</div></div>':
    '<div class="eval-q-pie-empty">Belum ada respons untuk pertanyaan ini.</div><div class="eval-q-bar-list">'+bars+'</div>')+
  '</article>';
 }

 function buildStaffRows(form){
  const target=getTargetStaffForForm(form);
  const exempted=new Set(Array.isArray(form.exemptedUserIds)?form.exemptedUserIds:[]);
  const questions=Array.isArray(form.questions)?form.questions:[];
  const reqQuestions=questions.filter(q=>q.required!==false);
  const respByStaff=new Map((form.responses||[]).map(r=>[r.staffId,r]));
  const combined=target.slice();
  // Keep previously-targeted staff who were exempted after publish visible
  exempted.forEach(exId=>{
   if(!combined.some(u=>u.id===exId)){
    const u=hrdStaff.find(s=>s.id===exId);
    if(u)combined.push(u);
   }
  });
  return combined.map(u=>{
   const resp=respByStaff.get(u.id)||null;
   const isEx=exempted.has(u.id);
   const status=isEx?"dibebaskan":respStatus(resp);
   const answeredCount=resp?questions.filter(q=>{
    const a=(resp.answers||[]).find(item=>item.questionId===q.id);
    return isNonEmptyAnswer(a);
   }).length:0;
   const reqAnsweredCount=resp?reqQuestions.filter(q=>{
    const a=(resp.answers||[]).find(item=>item.questionId===q.id);
    return isNonEmptyAnswer(a);
   }).length:0;
   const latestTime=resp?(resp.submittedAt||resp.updatedAt||resp.startedAt||""):"";
   return {
    staffId:u.id,
    name:u.name||"-",
    username:u.username||"-",
    division:u.division||"-",
    resp,
    isExempted:isEx,
    status,
    answeredCount,
    totalQuestions:questions.length,
    reqAnsweredCount,
    totalRequired:reqQuestions.length,
    progressRatio:questions.length?answeredCount/questions.length:0,
    latestTime
   };
  });
 }

 function renderStaffProgressTable(form){
  const container=$("hrdEvalStaffTableWrap");
  if(!container)return;
  const allRows=buildStaffRows(form);
  const search=staffState.search.trim().toLowerCase();
  let rows=allRows.filter(r=>{
   if(staffState.status!=="all"&&r.status!==staffState.status)return false;
   if(staffState.division!=="all"&&r.division!==staffState.division)return false;
   if(search&&!r.name.toLowerCase().includes(search)&&!r.username.toLowerCase().includes(search))return false;
   return true;
  });
  rows.sort((a,b)=>{
   switch(staffState.sort){
    case "name_desc":return b.name.localeCompare(a.name,"id");
    case "prog_asc":return a.progressRatio-b.progressRatio||a.name.localeCompare(b.name,"id");
    case "prog_desc":return b.progressRatio-a.progressRatio||a.name.localeCompare(b.name,"id");
    case "time_desc":return String(b.latestTime||"").localeCompare(String(a.latestTime||""));
    case "time_asc":return String(a.latestTime||"9999").localeCompare(String(b.latestTime||"9999"));
    default:return a.name.localeCompare(b.name,"id");
   }
  });
  if(!rows.length){
   container.innerHTML=emptyBox("Tidak ada staf yang sesuai dengan pencarian atau filter.","Ubah kata kunci pencarian, status, atau divisi.");
   return;
  }
  const perPage=staffState.perPage==="all"?rows.length:Number(staffState.perPage)||10;
  const totalPages=Math.max(1,Math.ceil(rows.length/perPage));
  staffState.page=Math.min(Math.max(1,staffState.page),totalPages);
  const start=(staffState.page-1)*perPage;
  const slice=rows.slice(start,start+perPage);
  const end=start+slice.length;

  const tbody=slice.map((row,i)=>{
   const num=start+i+1;
   const r=row.resp;
   let historyHtml='<span class="eval-q-history-empty">Belum ada aktivitas.</span>';
   if(row.status==="selesai"&&r){
    historyHtml=(r.startedAt?'<div>Mulai: '+esc(fmtDate(r.startedAt))+'</div>':'')+'<div>Selesai: '+esc(fmtDate(r.submittedAt))+'</div>';
   }else if(row.status==="proses"&&r){
    historyHtml=(r.startedAt?'<div>Mulai: '+esc(fmtDate(r.startedAt))+'</div>':'')+'<div>Diperbarui: '+esc(fmtDate(r.updatedAt))+'</div>';
   }
   const pct=Math.round(row.progressRatio*100);
   const statusBadge=row.status==="selesai"
    ?'<span class="eval-q-status selesai">SELESAI</span>'
    :row.status==="proses"
     ?'<span class="eval-q-status proses">PROSES</span>'
     :row.status==="dibebaskan"
      ?'<span class="eval-q-status dibebaskan">DIBEBASKAN</span>'
      :'<span class="eval-q-status belum">BELUM</span>';
   const fillCls=row.status==="selesai"?"is-selesai":row.status==="proses"?"is-proses":"";
   const hasResp=Boolean(r);
   const exemptBtn=row.status==="selesai"?"":'<button type="button" class="btn btn-outline eval-row-exempt" data-next="'+(row.isExempted?"false":"true")+'" title="'+(row.isExempted?"Kembalikan kewajiban evaluasi":"Bebaskan dari kewajiban")+'">'+(row.isExempted?'<i class="fa-solid fa-user-check"></i>':'<i class="fa-solid fa-user-slash"></i>')+'</button>';
   return '<tr data-staff-id="'+esc(row.staffId)+'" data-resp-id="'+(r?esc(r.id):"")+'">'+
    '<td>'+num+'</td>'+
    '<td><div class="eval-q-staff-name">'+esc(row.name)+'</div></td>'+
    '<td style="white-space:nowrap;">'+esc(row.username||"-")+'</td>'+
    '<td><span class="eval-q-div-badge">'+esc(row.division||"-")+'</span></td>'+
    '<td><div class="eval-q-history-cell">'+historyHtml+'</div></td>'+
    '<td><div class="eval-q-prog-wrap"><span class="eval-q-prog-text">'+row.answeredCount+'/'+row.totalQuestions+'</span><div class="eval-q-prog-track"><div class="eval-q-prog-fill '+fillCls+'" style="width:'+pct+'%"></div></div><span class="eval-q-prog-sub">Wajib: '+row.reqAnsweredCount+'/'+row.totalRequired+'</span></div></td>'+
    '<td>'+statusBadge+'</td>'+
    '<td><div class="eval-q-table-actions">'+
     '<button type="button" class="btn btn-outline eval-row-review"'+(hasResp?'':' disabled title="Belum ada jawaban"')+'><i class="fa-solid fa-eye"></i> Review</button>'+
     exemptBtn+
     '<button type="button" class="btn btn-danger eval-row-delete"'+(hasResp?'':' disabled title="Belum ada jawaban"')+' aria-label="Hapus jawaban staf"><i class="fa-solid fa-trash"></i></button>'+
    '</div></td>'+
   '</tr>';
  }).join("");

  container.innerHTML=
   '<div class="complaint-table-meta"><span>Menampilkan <strong>'+(start+1)+'–'+end+'</strong> dari <strong>'+rows.length+'</strong> staf</span><span>Halaman '+staffState.page+' / '+totalPages+'</span></div>'+
   '<div class="table-wrapper"><table class="eval-q-staff-table"><thead><tr><th style="width:44px;">No.</th><th>Nama Staf</th><th>NIM</th><th>Divisi</th><th>Riwayat Pengisian</th><th>Terisi</th><th>Status</th><th style="width:186px;">Aksi</th></tr></thead><tbody>'+tbody+'</tbody></table></div>'+
   (totalPages>1?'<div class="complaint-pagination"><span style="font-size:12px;color:#64748b;">Total '+rows.length+' staf</span><div class="complaint-pagination-btns"><button type="button" class="btn btn-outline" id="evalStaffPrev"'+(staffState.page<=1?" disabled":"")+'>&laquo; Sebelumnya</button><button type="button" class="btn btn-outline" id="evalStaffNext"'+(staffState.page>=totalPages?" disabled":"")+'>Berikutnya &raquo;</button></div></div>':'');

  $("evalStaffPrev")?.addEventListener("click",()=>{staffState.page--;renderStaffProgressTable(form);});
  $("evalStaffNext")?.addEventListener("click",()=>{staffState.page++;renderStaffProgressTable(form);});
  container.querySelectorAll(".eval-row-review").forEach(btn=>btn.addEventListener("click",()=>{
   const sid=btn.closest("tr")?.dataset.staffId;
   if(sid){activeReviewStaffId=sid;renderHrdReviewPage(form,sid);}
  }));
  container.querySelectorAll(".eval-row-exempt").forEach(btn=>btn.addEventListener("click",async()=>{
   const sid=btn.closest("tr")?.dataset.staffId;
   const nextEx=btn.dataset.next==="true";
   if(!sid)return;
   const msg=nextEx?"Bebaskan staf ini dari kewajiban evaluasi ini? Riwayat jawaban tidak akan dihapus.":"Kembalikan kewajiban evaluasi untuk staf ini?";
   if(!confirm(msg))return;
   btn.disabled=true;
   try{
    const res=await cloudPost("exemptEvaluationStaff",{formId:form.id,staffId:sid,exempted:nextEx},1);
    if(!res?.ok)throw new Error(res?.error||"Gagal memperbarui status pembebasan.");
    toast(nextEx?"Staf dibebaskan dari evaluasi ini.":"Staf dikembalikan ke daftar target evaluasi.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal memperbarui status: "+friendlyCloudError(e),"error");if(btn.isConnected)btn.disabled=false;}
  }));
  container.querySelectorAll(".eval-row-delete").forEach(btn=>btn.addEventListener("click",async()=>{
   const respId=btn.closest("tr")?.dataset.respId;
   if(!respId||!confirm("Apakah Anda yakin ingin menghapus jawaban staf ini dari evaluasi yang dipilih?"))return;
   btn.disabled=true;
   try{
    const res=await cloudPost("deleteEvaluationResponse",{responseId:respId},1);
    if(!res?.ok)throw new Error(res?.error||"Jawaban gagal dihapus.");
    toast("Jawaban staf berhasil dihapus.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal menghapus jawaban: "+friendlyCloudError(e),"error");if(btn.isConnected)btn.disabled=false;}
  }));
 }

 function renderHrdDetailPage(form){
  const wrap=$("hrdEvalDetailContainer");if(!wrap)return;
  showHrdView("detail");
  const allRows=buildStaffRows(form);
  const activeRows=allRows.filter(r=>!r.isExempted);
  const total=activeRows.length;
  const selesai=activeRows.filter(r=>r.status==="selesai").length;
  const proses=activeRows.filter(r=>r.status==="proses").length;
  const belum=activeRows.filter(r=>r.status==="belum").length;
  const dibebaskan=allRows.filter(r=>r.isExempted).length;
  const pct=total>0?Math.round(selesai/total*100):0;
  const submittedResponses=(form.responses||[]).filter(r=>respStatus(r)==="selesai");
  const questions=Array.isArray(form.questions)?form.questions:[];
  const active=form.status==="active";
  const divisions=[...new Set(allRows.map(r=>r.division).filter(d=>d&&d!=="-"))].sort((a,b)=>a.localeCompare(b,"id"));

  wrap.innerHTML=
   '<div class="eval-q-back-bar"><button type="button" class="btn btn-outline" id="evalDetailBack"><i class="fa-solid fa-arrow-left"></i> Kembali ke Daftar Evaluasi</button>'+
    '<div class="eval-q-actions">'+
     '<button type="button" class="btn btn-outline" id="evalDetailEdit"><i class="fa-solid fa-pen"></i> Edit</button>'+
     '<button type="button" class="btn btn-secondary" id="evalDetailToggle"><i class="fa-solid '+(active?"fa-lock":"fa-lock-open")+'"></i> '+(active?"Tutup Kuesioner":"Aktifkan Kembali")+'</button>'+
     '<button type="button" class="btn btn-outline" id="evalDetailExportAnon"><i class="fa-solid fa-shield-halved"></i> Simpan Anonim</button>'+
     '<button type="button" class="btn btn-primary" id="evalDetailExport"><i class="fa-solid fa-file-excel"></i> Simpan Individual</button>'+
     '<button type="button" class="btn btn-danger" id="evalDetailDelete"><i class="fa-solid fa-trash"></i> Hapus Evaluasi</button>'+
    '</div></div>'+
   '<section class="section-card">'+
    '<div class="eval-q-card-head"><div>'+
     '<div class="eval-q-pill-row">'+mandatoryBadgeHtml(form)+dueDateBadgeHtml(form)+'<span class="complaint-category">'+esc(targetLabel(form.targetDivision,form.targetUserIds?.length,form.targetDivisions))+'</span><span class="complaint-category">'+questions.length+' Pertanyaan</span><span class="complaint-category">'+selesai+' / '+total+' Selesai ('+pct+'%)</span></div>'+
     '<h3 style="margin:8px 0 4px;font-size:20px;color:#0f172a;">'+esc(form.title)+'</h3>'+
     '<div class="eval-q-card-meta"><span>Oleh '+esc(form.creatorName||"HRD")+'</span><span>&bull;</span><span>Dibuat '+esc(fmtDate(form.createdAt))+'</span>'+(form.publishedAt?'<span>&bull;</span><span>Terbit '+esc(fmtDateOnly(String(form.publishedAt).slice(0,10)))+'</span>':'')+(form.startDate?'<span>&bull;</span><span>Mulai '+esc(fmtDateOnly(form.startDate))+'</span>':'')+(form.closedAt?'<span>&bull;</span><span>Ditutup '+esc(fmtDateOnly(String(form.closedAt).slice(0,10)))+'</span>':'')+'</div>'+
    '</div>'+formStatusBadgeHtml(form)+'</div>'+
    (form.description?'<p class="eval-q-desc" style="margin-top:12px;">'+esc(form.description)+'</p>':'')+
    (form.instructions?'<p class="eval-q-instructions" style="margin-top:10px;"><strong>Instruksi Pengisian:</strong> '+esc(form.instructions)+'</p>':'')+
    (form.expired&&active?'<div class="eval-q-staf-lock-note" style="margin-top:12px;background:#fff7ed;border-color:#fed7aa;color:#9a3412;"><i class="fa-solid fa-clock"></i><span><strong>Tenggat waktu telah berakhir.</strong> Staf tidak lagi terkunci oleh evaluasi ini. Perpanjang tenggat melalui tombol <strong>Edit</strong> atau tutup evaluasi jika sudah selesai.</span></div>':'')+
    '<div class="eval-q-anon-banner" style="margin-top:12px;"><i class="fa-solid fa-user-shield"></i><span><strong>Privasi Hasil Evaluasi:</strong> Seluruh statistik, grafik, dan jawaban esai di bawah ditampilkan secara <strong>anonim</strong> tanpa nama, NIM, maupun divisi responden. Untuk meninjau jawaban individual, gunakan tombol <strong>Review</strong> pada tabel <strong>Daftar Staf dan Riwayat Pengisian</strong> di bagian paling bawah.</span></div>'+
   '</section>'+
   '<section class="eval-q-results-stack">'+questions.map((q,idx)=>renderQuestionResultCard(q,idx,submittedResponses)).join("")+'</section>'+
   '<section class="section-card" id="evalStaffSection">'+
    '<div class="section-header"><div><h3>Daftar Staf dan Riwayat Pengisian</h3><p>Daftar seluruh staf yang menjadi target evaluasi beserta progres dan riwayat pengisiannya'+(dibebaskan?' ('+dibebaskan+' staf berstatus Dibebaskan)':'')+'.</p></div><span style="font-size:12px;color:#64748b;">Klik <strong>Review</strong> untuk melihat jawaban setiap staf secara individual.</span></div>'+
    '<div class="eval-q-staff-stats">'+
     '<div class="eval-q-stat-card is-total"><span>Total Staf</span><strong>'+total+'</strong><small>'+(dibebaskan?dibebaskan+' dibebaskan':'Target aktif')+'</small></div>'+
     '<div class="eval-q-stat-card is-belum"><span>Belum</span><strong>'+belum+'</strong><small>Belum mengisi</small></div>'+
     '<div class="eval-q-stat-card is-proses"><span>Proses</span><strong>'+proses+'</strong><small>Draft / sebagian</small></div>'+
     '<div class="eval-q-stat-card is-selesai"><span>Selesai</span><strong>'+selesai+'</strong><small>'+pct+'% selesai</small></div>'+
    '</div>'+
    '<div class="eval-q-staff-toolbar">'+
     '<input id="evalStaffSearch" type="search" class="form-control" placeholder="Cari nama staf atau NIM…" value="'+esc(staffState.search)+'">'+
     '<select id="evalStaffStatusFilter" class="form-control"><option value="all">Semua Status</option><option value="belum">Belum</option><option value="proses">Proses</option><option value="selesai">Selesai</option><option value="dibebaskan">Dibebaskan</option></select>'+
     '<select id="evalStaffDivFilter" class="form-control"><option value="all">Semua Divisi</option>'+divisions.map(d=>'<option value="'+esc(d)+'">'+esc(d)+'</option>').join("")+'</select>'+
     '<select id="evalStaffSort" class="form-control"><option value="name_asc">Nama A–Z</option><option value="name_desc">Nama Z–A</option><option value="prog_asc">Progres Terendah</option><option value="prog_desc">Progres Tertinggi</option><option value="time_desc">Pengisian Terbaru</option><option value="time_asc">Pengisian Terlama</option></select>'+
     '<select id="evalStaffPerPage" class="form-control"><option value="10">10 baris</option><option value="25">25 baris</option><option value="50">50 baris</option><option value="all">Semua</option></select>'+
    '</div>'+
    '<div id="hrdEvalStaffTableWrap"></div>'+
   '</section>';

  $("evalStaffStatusFilter").value=staffState.status;
  $("evalStaffDivFilter").value=divisions.includes(staffState.division)?staffState.division:"all";
  $("evalStaffSort").value=staffState.sort;
  $("evalStaffPerPage").value=String(staffState.perPage);

  $("evalDetailBack").addEventListener("click",()=>{activeFormId=null;activeReviewStaffId=null;showHrdView("overview");renderHrdEvaluations();});
  $("evalDetailEdit").addEventListener("click",()=>startEditHrdEvaluation(form));
  $("evalDetailToggle").addEventListener("click",()=>toggleFormStatus(form.id,$("evalDetailToggle")));
  $("evalDetailExportAnon").addEventListener("click",()=>exportEvaluationAnonymousExcel(form));
  $("evalDetailExport").addEventListener("click",()=>exportEvaluationExcel(form));
  $("evalDetailDelete").addEventListener("click",()=>deleteWholeForm(form.id,$("evalDetailDelete")));

  $("evalStaffSearch").addEventListener("input",e=>{staffState.search=e.target.value;staffState.page=1;renderStaffProgressTable(form);});
  $("evalStaffStatusFilter").addEventListener("change",e=>{staffState.status=e.target.value;staffState.page=1;renderStaffProgressTable(form);});
  $("evalStaffDivFilter").addEventListener("change",e=>{staffState.division=e.target.value;staffState.page=1;renderStaffProgressTable(form);});
  $("evalStaffSort").addEventListener("change",e=>{staffState.sort=e.target.value;staffState.page=1;renderStaffProgressTable(form);});
  $("evalStaffPerPage").addEventListener("change",e=>{staffState.perPage=e.target.value;staffState.page=1;renderStaffProgressTable(form);});

  wrap.querySelectorAll(".eval-q-essay-toggle").forEach(btn=>btn.addEventListener("click",()=>{
   const key=btn.dataset.essayKey;
   if(expandedEssays.has(key))expandedEssays.delete(key);else expandedEssays.add(key);
   renderHrdDetailPage(form);
  }));

  renderStaffProgressTable(form);
 }

 /* =========================================================
    HALAMAN REVIEW JAWABAN INDIVIDUAL
 ========================================================= */
 function renderHrdReviewPage(form,staffId){
  const wrap=$("hrdEvalReviewContainer");if(!wrap)return;
  const rows=buildStaffRows(form);
  const row=rows.find(r=>r.staffId===staffId);
  if(!row||!row.resp){
   activeReviewStaffId=null;
   renderHrdDetailPage(form);
   return;
  }
  showHrdView("review");
  const resp=row.resp;
  const questions=Array.isArray(form.questions)?form.questions:[];
  const stBadge=row.status==="selesai"?'<span class="eval-q-status selesai">SELESAI</span>':'<span class="eval-q-status proses">PROSES</span>';

  wrap.innerHTML=
   '<div class="eval-q-back-bar"><button type="button" class="btn btn-outline" id="evalReviewBack"><i class="fa-solid fa-arrow-left"></i> Kembali ke Detail Evaluasi</button>'+
    '<button type="button" class="btn btn-danger" id="evalReviewDelete"><i class="fa-solid fa-trash"></i> Hapus Jawaban Staf</button></div>'+
   '<section class="hrd-review-section">'+
    '<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">1</span> Informasi Staf &amp; Evaluasi</span>'+stBadge+'</div>'+
    '<div class="eval-q-review-meta">'+
     '<div class="hrd-field"><span class="hrd-field-label">Nama Staf</span><span class="hrd-field-value">'+esc(row.name)+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">NIM</span><span class="hrd-field-value">'+esc(row.username||"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Divisi</span><span class="hrd-field-value">'+esc(row.division||"-")+'</span></div>'+
     '<div class="hrd-field is-full"><span class="hrd-field-label">Nama Evaluasi</span><span class="hrd-field-value">'+esc(form.title||"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Tanggal Mulai Pengisian</span><span class="hrd-field-value">'+esc(resp.startedAt?fmtDate(resp.startedAt):"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Terakhir Diperbarui</span><span class="hrd-field-value">'+esc(resp.updatedAt?fmtDate(resp.updatedAt):"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Waktu Pengiriman</span><span class="hrd-field-value">'+esc(resp.submittedAt?fmtDate(resp.submittedAt):"Belum dikirim")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Status Pengisian</span><span class="hrd-field-value">'+stBadge+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Pertanyaan Dijawab</span><span class="hrd-field-value">'+row.answeredCount+' / '+row.totalQuestions+'</span></div>'+
    '</div>'+
   '</section>'+
   '<section class="hrd-review-section">'+
    '<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">2</span> Detail Jawaban Individual</span><span class="complaint-category">'+questions.length+' Pertanyaan</span></div>'+
    '<div class="eval-q-review-qa">'+questions.map((q,idx)=>{
     const ans=(resp.answers||[]).find(a=>a.questionId===q.id);
     const answered=isNonEmptyAnswer(ans);
     return '<div class="hrd-qa-item"><div class="hrd-qa-header"><div class="hrd-qa-q"><span class="hrd-qa-num">Pertanyaan '+(idx+1)+'</span><span>'+esc(q.label)+'</span></div><span class="hrd-qa-type">'+esc(typeLabel(q.type))+'</span></div>'+
      '<div class="hrd-qa-a"><span class="hrd-qa-a-label">Jawaban</span>'+(answered?esc(formatAnswerDisplay(ans,form)):'<span style="color:#94a3b8;font-style:italic;">Belum dijawab</span>')+'</div></div>';
    }).join("")+'</div>'+
   '</section>';

  $("evalReviewBack").addEventListener("click",()=>{activeReviewStaffId=null;renderHrdDetailPage(form);$("evalStaffSection")?.scrollIntoView({behavior:"smooth",block:"start"});});
  $("evalReviewDelete").addEventListener("click",async()=>{
   if(!confirm("Apakah Anda yakin ingin menghapus jawaban staf ini dari evaluasi yang dipilih?"))return;
   try{
    const res=await cloudPost("deleteEvaluationResponse",{responseId:resp.id},1);
    if(!res?.ok)throw new Error(res?.error||"Jawaban gagal dihapus.");
    activeReviewStaffId=null;
    toast("Jawaban staf berhasil dihapus.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal menghapus jawaban: "+friendlyCloudError(e),"error");}
  });
 }

 /* =========================================================
    STAF VIEW (CARD LIST, DRAFT/PROSES, SUBMIT, & MANDATORY LOCK)
 ========================================================= */
 function isMandatoryLocked(){
  return Boolean(currentUser&&currentUser.role==="STAF"&&pendingMandatoryList.length>0);
 }
 function syncLockBodyClass(){
  const locked=isMandatoryLocked();
  document.body.classList.toggle("nev-mandatory-locked",locked);
  if(locked&&typeof window.toggleSidebar==="function")window.toggleSidebar(false);
 }
 function pushLockHistory(){
  try{
   if(!history.state||!history.state.nevMandatoryLock){
    history.pushState({nevMandatoryLock:true},"",window.location.href);
   }
  }catch(_){}
 }
 function removeMandatoryModal(){
  $("mandatoryEvalModal")?.remove();
 }
 function removeCompleteModal(){
  $("evalCompleteModal")?.remove();
 }
 function renderMandatoryModal(){
  if(!isMandatoryLocked()){removeMandatoryModal();return;}
  const first=pendingMandatoryList[0];
  const remaining=pendingMandatoryList.length;
  const isProses=first.myStatus==="proses";
  const statusText=isProses
   ?"PROSES ("+(first.answeredCount||0)+"/"+(first.totalQuestions||first.questionCount||0)+")"
   :"BELUM DIISI";
  const countHtml=remaining>1
   ?'<div class="mandatory-eval-count"><i class="fa-solid fa-layer-group"></i> Masih terdapat '+remaining+' evaluasi wajib yang harus diselesaikan.</div>'
   :"";
  const dueHtml=first.dueDate
   ?'<div class="mandatory-eval-meta-item"><span>Tenggat Waktu</span><strong style="color:#b91c1c;">'+esc(fmtDateOnly(first.dueDate))+'</strong></div>'
   :"";
  let modal=$("mandatoryEvalModal");
  if(!modal){
   modal=document.createElement("div");
   modal.id="mandatoryEvalModal";
   modal.className="mandatory-eval-backdrop";
   modal.setAttribute("role","alertdialog");
   modal.setAttribute("aria-modal","true");
   modal.setAttribute("aria-labelledby","mandatoryEvalTitle");
   modal.addEventListener("click",e=>{e.stopPropagation();});
   document.body.appendChild(modal);
  }
  modal.innerHTML=
   '<div class="mandatory-eval-card">'+
    '<div class="mandatory-eval-icon"><i class="fa-solid fa-clipboard-check"></i></div>'+
    '<h2 id="mandatoryEvalTitle">Evaluasi Wajib!</h2>'+
    '<p class="mandatory-eval-desc">Ada evaluasi dari HRD yang harus kamu selesaikan sebelum dapat menggunakan seluruh fitur NEV Absenku.</p>'+
    countHtml+
    '<div class="mandatory-eval-info">'+
     '<div class="mandatory-eval-info-title">'+esc(first.title||"Evaluasi HRD")+'</div>'+
     '<div class="mandatory-eval-meta-grid">'+
      '<div class="mandatory-eval-meta-item"><span>Pembuat</span><strong>'+esc(first.creatorName||"Admin HRD")+'</strong></div>'+
      '<div class="mandatory-eval-meta-item"><span>Dipublikasikan</span><strong>'+esc(fmtDateOnly(first.createdAt?String(first.createdAt).slice(0,10):""))+'</strong></div>'+
      '<div class="mandatory-eval-meta-item"><span>Jumlah Pertanyaan</span><strong>'+(first.questionCount||first.totalQuestions||0)+' Pertanyaan</strong></div>'+
      '<div class="mandatory-eval-meta-item"><span>Status Pengisian</span><strong style="color:'+(isProses?"#b45309":"#b91c1c")+';">'+esc(statusText)+'</strong></div>'+
      dueHtml+
     '</div>'+
    '</div>'+
    '<button type="button" class="btn btn-primary mandatory-eval-cta" id="mandatoryEvalStartBtn">'+(isProses?'<i class="fa-solid fa-pen-to-square"></i> LANJUTKAN EVALUASI':'<i class="fa-solid fa-clipboard-list"></i> ISI EVALUASI SEKARANG')+'</button>'+
    '<button type="button" class="mandatory-eval-logout" id="mandatoryEvalLogoutBtn"><i class="fa-solid fa-right-from-bracket"></i> Keluar (Logout)</button>'+
    '<p class="mandatory-eval-foot">Evaluasi ini wajib diselesaikan dan tidak dapat dilewati.</p>'+
   '</div>';
  $("mandatoryEvalStartBtn")?.addEventListener("click",async()=>{
   mandatoryModalDismissedForFill=true;
   removeMandatoryModal();
   activeStafFormId=first.id;
   activeStafMode="fill";
   if(typeof window.showPage==="function")window.showPage("staf-evaluations");
   await window.loadStafEvaluations({openFormId:first.id,openMode:"fill"});
  });
  $("mandatoryEvalLogoutBtn")?.addEventListener("click",()=>{
   if(typeof window.logout==="function")window.logout();
  });
 }
 function showEvalCompleteModal(){
  removeCompleteModal();
  const modal=document.createElement("div");
  modal.id="evalCompleteModal";
  modal.className="mandatory-eval-backdrop";
  modal.setAttribute("role","dialog");
  modal.setAttribute("aria-modal","true");
  modal.setAttribute("aria-labelledby","evalCompleteTitle");
  modal.innerHTML=
   '<div class="mandatory-eval-card">'+
    '<div class="mandatory-eval-icon is-success"><i class="fa-solid fa-circle-check"></i></div>'+
    '<h2 id="evalCompleteTitle">Evaluasi Berhasil Dikirim!</h2>'+
    '<p class="mandatory-eval-desc">Terima kasih telah menyelesaikan evaluasi. Seluruh fitur NEV Absenku sekarang dapat digunakan kembali.</p>'+
    '<button type="button" class="btn btn-primary mandatory-eval-cta" id="evalCompleteDashBtn"><i class="fa-solid fa-house"></i> KEMBALI KE DASHBOARD</button>'+
   '</div>';
  document.body.appendChild(modal);
  $("evalCompleteDashBtn")?.addEventListener("click",async()=>{
   const btn=$("evalCompleteDashBtn");
   if(btn){btn.disabled=true;btn.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> Membuka Dashboard…';}
   try{
    if(typeof window.fetchCloudAll==="function")await window.fetchCloudAll();
    if(typeof window.renderAll==="function")window.renderAll();
   }catch(_){}
   removeCompleteModal();
   if(typeof window.showPage==="function")window.showPage("staf-dashboard");
  });
 }
 function setPendingMandatory(list,opts={}){
  const items=Array.isArray(list)?list.filter(Boolean):[];
  if(!currentUser||currentUser.role!=="STAF"||items.length===0){
   clearMandatory();
   return;
  }
  const wasLocked=isMandatoryLocked();
  pendingMandatoryList=items;
  window.__nevInitialMandatory=items;
  if(!wasLocked)pushLockHistory();
  syncLockBodyClass();
  if(opts.showModal!==false){
   mandatoryModalDismissedForFill=false;
   renderMandatoryModal();
  }else if(!mandatoryModalDismissedForFill){
   renderMandatoryModal();
  }
 }
 function clearMandatory(){
  pendingMandatoryList=[];
  mandatoryModalDismissedForFill=false;
  window.__nevInitialMandatory=[];
  removeMandatoryModal();
  syncLockBodyClass();
 }
 function onMandatoryBlocked(list){
  const items=Array.isArray(list)?list.filter(Boolean):[];
  if(items.length===0)return;
  const onFillPage=document.getElementById("page-staf-evaluations")?.classList.contains("active")&&activeStafMode==="fill";
  setPendingMandatory(items,{showModal:!onFillPage});
 }
 document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&isMandatoryLocked()&&$("mandatoryEvalModal")){
   e.preventDefault();
   e.stopPropagation();
  }
 },true);
 window.addEventListener("popstate",()=>{
  if(!isMandatoryLocked())return;
  pushLockHistory();
  const onEvalPage=document.getElementById("page-staf-evaluations")?.classList.contains("active");
  if(!onEvalPage&&typeof window.showPage==="function")window.showPage("staf-evaluations");
  if(!mandatoryModalDismissedForFill||!onEvalPage){
   mandatoryModalDismissedForFill=false;
   renderMandatoryModal();
  }
 });
 window.NEVMandatoryEval={
  isLocked:isMandatoryLocked,
  getPending:()=>pendingMandatoryList.slice(),
  setPending:setPendingMandatory,
  handleBlocked:onMandatoryBlocked,
  ensureModal:()=>{if(isMandatoryLocked()){mandatoryModalDismissedForFill=false;renderMandatoryModal();}},
  clear:clearMandatory
 };

 function renderStafField(formId,q,idx,existingAnswer){
  const name="eval_"+formId+"_"+q.id,req=q.required!==false;
  const reqMark=req?'<em>*</em>':" <small>(opsional)</small>";
  const existingVal=existingAnswer?.value;
  if(q.type==="scale"){
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="scale" data-q-req="'+req+'"><div class="eval-q-field-label">Pertanyaan '+(idx+1)+': '+esc(q.label)+reqMark+'</div><div class="eval-q-scale-row">'+[1,2,3,4,5].map(n=>{
    const checked=Number(existingVal)===n?" checked":"";
    return '<label class="eval-q-scale-opt"><input type="radio" name="'+esc(name)+'" value="'+n+'"'+checked+(req&&n===1?" required":"")+'><strong>'+n+'</strong><small style="font-size:9.5px;font-weight:500">'+scaleHints[n-1]+'</small></label>';
   }).join("")+'</div></div>';
  }
  if(q.type==="choice"){
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="choice" data-q-req="'+req+'"><div class="eval-q-field-label">Pertanyaan '+(idx+1)+': '+esc(q.label)+reqMark+'</div><div class="eval-q-choice-list">'+(q.options||[]).map((opt,oIdx)=>{
    const checked=String(existingVal||"")===String(opt)?" checked":"";
    return '<label class="eval-q-choice-opt"><input type="radio" name="'+esc(name)+'" value="'+esc(opt)+'"'+checked+(req&&oIdx===0?" required":"")+'><strong class="eval-q-choice-letter">'+(letters[oIdx]?letters[oIdx]+".":"")+'</strong><span>'+esc(opt)+'</span></label>';
   }).join("")+'</div></div>';
  }
  return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="text" data-q-req="'+req+'"><label class="eval-q-field-label" for="'+esc(name)+'">Pertanyaan '+(idx+1)+': '+esc(q.label)+reqMark+'</label><textarea id="'+esc(name)+'" class="form-control eval-q-textarea" rows="3" maxlength="2000" placeholder="Tulis jawaban Anda…"'+(req?" required":"")+'>'+esc(existingVal||"")+'</textarea></div>';
 }

 function collectFormAnswers(formEl){
  return Array.from(formEl.querySelectorAll(".eval-q-field")).map(field=>{
   const qId=field.dataset.qId,type=field.dataset.qType;
   const value=type==="text"
    ?(field.querySelector(".eval-q-textarea")?.value.trim()||"")
    :(field.querySelector("input[type=radio]:checked")?.value||"");
   return {questionId:qId,value};
  });
 }

 function countAnsweredForForm(form,resp){
  const qs=Array.isArray(form?.questions)?form.questions:[];
  const reqQs=qs.filter(q=>q.required!==false);
  const ans=Array.isArray(resp?.answers)?resp.answers:[];
  const answered=qs.filter(q=>isNonEmptyAnswer(ans.find(a=>a.questionId===q.id))).length;
  const reqAnswered=reqQs.filter(q=>isNonEmptyAnswer(ans.find(a=>a.questionId===q.id))).length;
  return {answered,total:qs.length,reqAnswered,reqTotal:reqQs.length};
 }

 function updateStafSummary(){
  const wrap=$("stafEvalSummary");if(!wrap)return;
  if(activeStafMode!=="list"||!stafForms.length){wrap.innerHTML="";wrap.classList.add("hidden");return;}
  wrap.classList.remove("hidden");
  const total=stafForms.length;
  const belum=stafForms.filter(f=>respStatus(f.myResponse)==="belum").length;
  const proses=stafForms.filter(f=>respStatus(f.myResponse)==="proses").length;
  const selesai=stafForms.filter(f=>respStatus(f.myResponse)==="selesai").length;
  wrap.innerHTML=
   '<div class="eval-q-stat-card is-total"><span>Total Evaluasi</span><strong>'+total+'</strong><small>Ditujukan kepada Anda</small></div>'+
   '<div class="eval-q-stat-card is-belum"><span>Belum Diisi</span><strong>'+belum+'</strong><small>Menunggu pengisian</small></div>'+
   '<div class="eval-q-stat-card is-proses"><span>Proses</span><strong>'+proses+'</strong><small>Draft tersimpan</small></div>'+
   '<div class="eval-q-stat-card is-selesai"><span>Selesai</span><strong>'+selesai+'</strong><small>Berhasil dikirim</small></div>';
 }

 window.loadStafEvaluations=async function(opts={}){
  if(!currentUser||currentUser.role!=="STAF")return;
  const box=$("stafEvalList");
  if(box&&!opts.silent)box.innerHTML='<div class="complaint-empty">Memuat kuesioner evaluasi…</div>';
  try{
   const result=await cloudPost("getEvaluationForms",{},1);
   if(!result?.ok)throw new Error(result?.error||"Kuesioner evaluasi tidak dapat dimuat.");
   stafForms=Array.isArray(result.forms)?result.forms:[];
   syncEvaluationNotifications("STAF",stafForms);
   const pending=Array.isArray(result.mandatoryEvaluations)?result.mandatoryEvaluations:[];
   if(pending.length>0){
    const openingForm=Boolean(opts.openFormId)||activeStafMode==="fill";
    setPendingMandatory(pending,{showModal:!openingForm});
   }else{
    clearMandatory();
   }
   if(opts.openFormId){
    activeStafFormId=opts.openFormId;
    activeStafMode=opts.openMode||"fill";
   }else if(activeStafFormId&&!stafForms.some(f=>f.id===activeStafFormId)){
    activeStafFormId=null;
    activeStafMode="list";
   }
   renderStafEvaluations();
  }catch(error){
   errorBox("stafEvalList","Gagal memuat kuesioner: "+friendlyCloudError(error));
  }
 };

 function renderStafDetailFill(box,form){
  const resp=form.myResponse;
  const status=respStatus(resp);
  const prog=countAnsweredForForm(form,resp);
  const answerById=new Map((resp?.answers||[]).map(a=>[a.questionId,a]));
  const statusBadge=status==="selesai"
   ?'<span class="eval-q-status selesai">SELESAI</span>'
   :status==="proses"
    ?'<span class="eval-q-status proses">PROSES</span>'
    :'<span class="eval-q-status belum">BELUM DIISI</span>';
  const backHtml='<div class="eval-q-back-bar"><button type="button" class="btn btn-outline" id="stafEvalBackBtn"><i class="fa-solid fa-arrow-left"></i> Kembali ke Daftar Evaluasi</button></div>';
  const headHtml=
   '<div class="eval-q-card-head"><div>'+
    '<div class="eval-q-pill-row">'+mandatoryBadgeHtml(form)+dueDateBadgeHtml(form)+'<span class="complaint-category">'+esc(targetLabel(form.targetDivision,null,form.targetDivisions))+'</span><span class="complaint-category">'+prog.total+' Pertanyaan</span></div>'+
    '<h4 class="eval-q-card-title" style="margin-top:8px;font-size:18px;">'+esc(form.title)+'</h4>'+
    '<span class="eval-q-card-meta">Dari '+esc(form.creatorName||"Admin HRD")+' · '+esc(fmtDate(form.createdAt))+'</span>'+
   '</div>'+statusBadge+'</div>'+
   (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
   (form.instructions?'<p class="eval-q-instructions"><strong>Instruksi:</strong> '+esc(form.instructions)+'</p>':'');

  if(activeStafMode==="view"||status==="selesai"){
   const qs=Array.isArray(form.questions)?form.questions:[];
   box.innerHTML=backHtml+
    '<article class="eval-q-fill-card">'+headHtml+
     '<div class="complaint-awaiting" style="margin:0"><i class="fa-solid fa-circle-check"></i> Dikirim pada <strong>'+esc(fmtDate(resp?.submittedAt))+'</strong> &bull; '+prog.answered+'/'+prog.total+' pertanyaan terjawab.</div>'+
     '<div class="eval-q-staf-field-readonly">'+qs.map((q,idx)=>{
      const ans=answerById.get(q.id);
      const answered=isNonEmptyAnswer(ans);
      return '<div class="hrd-qa-item"><div class="hrd-qa-header"><div class="hrd-qa-q"><span class="hrd-qa-num">Pertanyaan '+(idx+1)+'</span><span>'+esc(q.label)+'</span></div><span class="hrd-qa-type">'+esc(typeLabel(q.type))+'</span></div>'+
       '<div class="hrd-qa-a"><span class="hrd-qa-a-label">Jawaban Anda</span>'+(answered?esc(formatAnswerDisplay(ans,form)):'<span style="color:#94a3b8;font-style:italic;">Tidak dijawab</span>')+'</div></div>';
     }).join("")+'</div>'+
    '</article>';
   $("stafEvalBackBtn")?.addEventListener("click",()=>{activeStafFormId=null;activeStafMode="list";renderStafEvaluations();});
   return;
  }

  if(form.status==="closed"){
   box.innerHTML=backHtml+'<article class="eval-q-fill-card">'+headHtml+'<div class="complaint-awaiting">Evaluasi ini sudah ditutup oleh HRD.</div></article>';
   $("stafEvalBackBtn")?.addEventListener("click",()=>{activeStafFormId=null;activeStafMode="list";renderStafEvaluations();});
   return;
  }
  if(form.isExempted){
   box.innerHTML=backHtml+'<article class="eval-q-fill-card">'+headHtml+'<div class="complaint-awaiting">Anda dibebaskan dari kewajiban mengisi evaluasi ini.</div></article>';
   $("stafEvalBackBtn")?.addEventListener("click",()=>{activeStafFormId=null;activeStafMode="list";renderStafEvaluations();});
   return;
  }
  if(form.expired){
   box.innerHTML=backHtml+'<article class="eval-q-fill-card">'+headHtml+'<div class="complaint-awaiting">Tenggat waktu evaluasi ini telah berakhir.</div></article>';
   $("stafEvalBackBtn")?.addEventListener("click",()=>{activeStafFormId=null;activeStafMode="list";renderStafEvaluations();});
   return;
  }
  if(form.notStarted){
   box.innerHTML=backHtml+'<article class="eval-q-fill-card">'+headHtml+'<div class="complaint-awaiting">Pengisian evaluasi baru dibuka pada '+esc(fmtDateOnly(form.startDate))+'.</div></article>';
   $("stafEvalBackBtn")?.addEventListener("click",()=>{activeStafFormId=null;activeStafMode="list";renderStafEvaluations();});
   return;
  }

  box.innerHTML=backHtml+
   '<article class="eval-q-fill-card" data-form-id="'+esc(form.id)+'">'+headHtml+
    (form.mandatory?'<div class="eval-q-staf-lock-note"><i class="fa-solid fa-lock"></i><span><strong>Evaluasi Wajib:</strong> Selesaikan seluruh pertanyaan wajib dan tekan <strong>Kirim Jawaban Evaluasi</strong> untuk membuka seluruh fitur NEV Absenku.</span></div>':'')+
    (status==="proses"&&resp?.updatedAt?'<div class="hrd-review-note"><i class="fa-regular fa-clock"></i><span>Draft terakhir disimpan pada <strong>'+esc(fmtDate(resp.updatedAt))+'</strong> ('+prog.answered+'/'+prog.total+' terisi). Lanjutkan pengisian lalu tekan <strong>Kirim Jawaban Evaluasi</strong>.</span></div>':'')+
    '<div id="stafEvalSubmitError"></div>'+
    '<form class="eval-q-fill-form" id="stafEvalActiveForm" data-form-id="'+esc(form.id)+'">'+
     (form.questions||[]).map((q,idx)=>renderStafField(form.id,q,idx,answerById.get(q.id))).join("")+
     '<div class="eval-q-staf-actions">'+
      '<button type="button" class="btn btn-outline eval-btn-draft" id="stafEvalDraftBtn"><i class="fa-solid fa-floppy-disk"></i> Simpan Draft</button>'+
      '<button type="submit" class="btn btn-primary" id="stafEvalSubmitBtn"><i class="fa-solid fa-paper-plane"></i> Kirim Jawaban Evaluasi</button>'+
     '</div>'+
    '</form>'+
   '</article>';

  $("stafEvalBackBtn")?.addEventListener("click",()=>{activeStafFormId=null;activeStafMode="list";renderStafEvaluations();});

  const formEl=$("stafEvalActiveForm");
  const draftBtn=$("stafEvalDraftBtn");
  const submitBtn=$("stafEvalSubmitBtn");
  const errWrap=$("stafEvalSubmitError");

  draftBtn?.addEventListener("click",async()=>{
   if(!formEl)return;
   const answers=collectFormAnswers(formEl);
   draftBtn.disabled=true;
   if(errWrap)errWrap.innerHTML="";
   try{
    const res=await cloudPost("saveEvaluationDraft",{formId:form.id,answers},1);
    if(!res?.ok)throw new Error(res?.error||"Draft gagal disimpan.");
    const idx=stafForms.findIndex(f=>f.id===form.id);
    if(idx>=0)stafForms[idx]={...stafForms[idx],myResponse:res.response};
    const pIdx=pendingMandatoryList.findIndex(p=>p.id===form.id);
    if(pIdx>=0){
     const pCount=countAnsweredForForm(form,res.response);
     pendingMandatoryList[pIdx]={...pendingMandatoryList[pIdx],myStatus:"proses",answeredCount:pCount.answered,totalQuestions:pCount.total};
    }
    toast("Draft evaluasi disimpan. Anda dapat melanjutkannya nanti.","success");
    renderStafEvaluations();
   }catch(error){
    const msg=friendlyCloudError(error);
    toast("Gagal menyimpan draft: "+msg,"error");
    if(errWrap)errWrap.innerHTML='<div class="eval-q-staf-retry"><span><i class="fa-solid fa-triangle-exclamation"></i> Draft gagal disimpan: '+esc(msg)+'. Jawaban Anda tetap aman di formulir.</span></div>';
   }finally{if(draftBtn.isConnected)draftBtn.disabled=false;}
  });

  const doSubmit=async()=>{
   if(!formEl||!formEl.reportValidity())return;
   if(!formEl.dataset.pendingRequestId){
    const uid=window.crypto?.randomUUID?window.crypto.randomUUID():Date.now()+"-"+Math.random().toString(36).slice(2);
    formEl.dataset.pendingRequestId="EVR-"+uid;
   }
   const wasLocked=isMandatoryLocked();
   const answers=collectFormAnswers(formEl);
   if(submitBtn){submitBtn.disabled=true;submitBtn.setAttribute("aria-busy","true");}
   if(draftBtn)draftBtn.disabled=true;
   if(errWrap)errWrap.innerHTML="";
   try{
    const res=await cloudPost("submitEvaluationResponse",{requestId:formEl.dataset.pendingRequestId,formId:form.id,answers},1);
    if(!res?.ok)throw new Error(res?.error||"Jawaban evaluasi gagal dikirim.");
    delete formEl.dataset.pendingRequestId;
    const nextPending=Array.isArray(res.mandatoryEvaluations)
     ?res.mandatoryEvaluations
     :pendingMandatoryList.filter(p=>p.id!==form.id);
    const fIdx=stafForms.findIndex(f=>f.id===form.id);
    if(fIdx>=0)stafForms[fIdx]={...stafForms[fIdx],myResponse:res.response};
    notifyApp("eval-staf-done:"+form.id,"Evaluasi berhasil dikirim","Terima kasih, jawaban Anda untuk \""+form.title+"\" telah tersimpan.","attendance","staf-evaluations");
    if(nextPending.length>0){
     setPendingMandatory(nextPending,{showModal:false});
     mandatoryModalDismissedForFill=true;
     removeMandatoryModal();
     const nextId=nextPending[0].id;
     toast("Evaluasi berhasil dikirim! Membuka evaluasi wajib berikutnya ("+nextPending.length+" tersisa).","success");
     await window.loadStafEvaluations({openFormId:nextId,openMode:"fill",silent:true});
    }else if(wasLocked){
     clearMandatory();
     activeStafFormId=null;
     activeStafMode="list";
     renderStafEvaluations();
     showEvalCompleteModal();
    }else{
     clearMandatory();
     activeStafFormId=null;
     activeStafMode="list";
     toast("Terima kasih, jawaban evaluasi Anda berhasil dikirim.","success");
     renderStafEvaluations();
    }
   }catch(error){
    const msg=friendlyCloudError(error);
    toast("Gagal mengirim jawaban: "+msg,"error");
    if(errWrap){
     errWrap.innerHTML='<div class="eval-q-staf-retry"><span><i class="fa-solid fa-wifi"></i> Gagal mengirim jawaban: '+esc(msg)+'. Status belum berubah dan jawaban Anda tetap tersimpan di halaman ini.</span><button type="button" class="btn btn-primary" id="stafEvalRetryBtn"><i class="fa-solid fa-rotate-right"></i> Coba Lagi</button></div>';
     $("stafEvalRetryBtn")?.addEventListener("click",doSubmit);
    }
   }finally{
    if(submitBtn&&submitBtn.isConnected){submitBtn.disabled=false;submitBtn.removeAttribute("aria-busy");}
    if(draftBtn&&draftBtn.isConnected)draftBtn.disabled=false;
   }
  };

  formEl?.addEventListener("submit",event=>{
   event.preventDefault();
   doSubmit();
  });
 }

 function renderStafEvaluations(){
  const box=$("stafEvalList");if(!box)return;
  updateStafSummary();
  if(!stafForms.length){
   box.className="eval-q-list-grid";
   box.innerHTML=emptyBox("Belum ada kuesioner evaluasi dari HRD","Evaluasi yang ditujukan kepada Anda akan tampil di sini.");
   return;
  }
  if(activeStafFormId&&(activeStafMode==="fill"||activeStafMode==="view")){
   const active=stafForms.find(f=>f.id===activeStafFormId);
   if(active){
    box.className="eval-q-detail-wrap";
    renderStafDetailFill(box,active);
    return;
   }
   activeStafFormId=null;
   activeStafMode="list";
   updateStafSummary();
  }
  box.className="eval-q-list-grid";
  box.innerHTML=stafForms.map(form=>{
   const resp=form.myResponse;
   const status=respStatus(resp);
   const prog=countAnsweredForForm(form,resp);
   const pct=prog.total?Math.round(prog.answered/prog.total*100):0;
   const fillCls=status==="selesai"?"is-selesai":status==="proses"?"is-proses":"";
   const badge=status==="selesai"
    ?'<span class="eval-q-status selesai">SELESAI</span>'
    :status==="proses"
     ?'<span class="eval-q-status proses">PROSES</span>'
     :'<span class="eval-q-status belum">BELUM DIISI</span>';
   let footLeft='<small>Belum ada aktivitas pengisian</small>';
   let actionHtml='<button type="button" class="btn btn-primary eval-staf-open-btn" data-mode="fill"><i class="fa-solid fa-clipboard-list"></i> Isi Evaluasi</button>';
   if(status==="selesai"){
    footLeft='<small><i class="fa-solid fa-circle-check" style="color:#15803d;"></i> Dikirim '+esc(fmtDate(resp?.submittedAt))+'</small>';
    actionHtml='<button type="button" class="btn btn-outline eval-staf-open-btn" data-mode="view"><i class="fa-solid fa-eye"></i> Lihat Jawaban</button>';
   }else if(form.isExempted&&status!=="selesai"){
    footLeft='<small><i class="fa-solid fa-user-check"></i> Anda dibebaskan dari evaluasi ini</small>';
    actionHtml='<span class="eval-q-status dibebaskan">Dibebaskan</span>';
   }else if(form.status==="closed"){
    footLeft='<small><i class="fa-solid fa-lock"></i> Evaluasi ditutup oleh HRD</small>';
    actionHtml='<span class="eval-q-status closed">Ditutup</span>';
   }else if(form.expired){
    footLeft='<small><i class="fa-solid fa-clock" style="color:#c2410c;"></i> Tenggat berakhir '+esc(fmtDateOnly(form.dueDate))+'</small>';
    actionHtml='<span class="eval-q-status expired">Lewat Tenggat</span>';
   }else if(form.notStarted){
    footLeft='<small><i class="fa-regular fa-calendar"></i> Dibuka '+esc(fmtDateOnly(form.startDate))+'</small>';
    actionHtml='<span class="eval-q-status proses">Terjadwal</span>';
   }else if(status==="proses"){
    footLeft='<small><i class="fa-regular fa-clock" style="color:#b45309;"></i> Diperbarui '+esc(fmtDate(resp?.updatedAt))+'</small>';
    actionHtml='<button type="button" class="btn btn-primary eval-staf-open-btn" data-mode="fill"><i class="fa-solid fa-pen-to-square"></i> Lanjutkan Evaluasi</button>';
   }
   return '<article class="eval-q-card" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div>'+
     '<div class="eval-q-pill-row">'+mandatoryBadgeHtml(form)+dueDateBadgeHtml(form)+'<span class="complaint-category">'+esc(targetLabel(form.targetDivision,null,form.targetDivisions))+'</span><span class="complaint-category">'+prog.total+' Pertanyaan</span></div>'+
     '<h4 class="eval-q-card-title" style="margin-top:8px;">'+esc(form.title)+'</h4>'+
     '<div class="eval-q-card-meta"><span>Dari '+esc(form.creatorName||"Admin HRD")+'</span><span>&bull;</span><span>'+esc(fmtDateOnly(form.createdAt?String(form.createdAt).slice(0,10):""))+'</span></div>'+
    '</div>'+badge+'</div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    '<div class="eval-q-prog-wrap" style="max-width:none;">'+
     '<div class="eval-q-prog-meta"><span>Progres: <strong>'+prog.answered+'/'+prog.total+'</strong> terjawab</span><span>'+pct+'%</span></div>'+
     '<div class="eval-q-prog-track"><div class="eval-q-prog-fill '+fillCls+'" style="width:'+pct+'%"></div></div>'+
    '</div>'+
    '<div class="eval-q-card-foot">'+footLeft+actionHtml+'</div>'+
   '</article>';
  }).join("");

  box.querySelectorAll(".eval-staf-open-btn").forEach(btn=>btn.addEventListener("click",()=>{
   const fid=btn.closest(".eval-q-card")?.dataset.formId;
   const mode=btn.dataset.mode||"fill";
   if(!fid)return;
   activeStafFormId=fid;
   activeStafMode=mode;
   if(isMandatoryLocked()&&pendingMandatoryList.some(p=>p.id===fid)){
    mandatoryModalDismissedForFill=true;
    removeMandatoryModal();
   }
   renderStafEvaluations();
   window.scrollTo({top:0,behavior:"smooth"});
  }));
 }

 if(Array.isArray(window.__nevInitialMandatory)&&window.__nevInitialMandatory.length>0){
  setPendingMandatory(window.__nevInitialMandatory,{showModal:true});
 }
})();
