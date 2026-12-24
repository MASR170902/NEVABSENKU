/* NEV Evaluasi Staf — HRD membuat kuesioner dinamis, STAF mengisi kuesioner. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const scaleHints=["Sangat Kurang","Kurang","Cukup","Baik","Sangat Baik"];
 let hrdForms=[],hrdStaff=[],stafForms=[];

 function fmtDate(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return "-";
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(date);
 }
 function targetLabel(div){return !div||div==="ALL"?"Semua Staf":"Divisi "+div;}
 function emptyBox(msg){return '<div class="complaint-empty"><i class="fa-regular fa-clipboard"></i><strong>'+esc(msg)+'</strong></div>';}
 function errorBox(id,msg){const el=$(id);if(el)el.innerHTML='<div class="complaint-empty complaint-error">'+esc(msg)+'</div>';}

 function createQuestionRow(initial){
  const row=document.createElement("div");
  row.className="eval-q-builder-item";
  const type=initial?.type||"scale";
  row.innerHTML=
   '<div class="eval-q-builder-top"><span class="eval-q-badge">Pertanyaan</span><div style="display:flex;align-items:center;gap:10px"><label class="eval-q-required"><input type="checkbox" class="eval-q-req" '+(initial?.required===false?'':'checked')+'> Wajib diisi</label><button type="button" class="eval-q-remove"><i class="fa-solid fa-trash"></i> Hapus</button></div></div>'+
   '<div class="eval-q-builder-row"><input type="text" class="form-control eval-q-text" maxlength="300" placeholder="Tulis pertanyaan evaluasi…" required value="'+esc(initial?.label||"")+'">'+
   '<select class="form-control eval-q-type"><option value="scale"'+(type==="scale"?" selected":"")+'>Skala 1–5</option><option value="choice"'+(type==="choice"?" selected":"")+'>Pilihan Ganda</option><option value="text"'+(type==="text"?" selected":"")+'>Isian / Esai</option></select></div>'+
   '<div class="eval-q-options-wrap" '+(type==="choice"?"":"hidden")+'><label>Opsi pilihan ganda (pisahkan dengan baris baru, 2–8 opsi)<textarea class="form-control eval-q-options" rows="3" placeholder="Sangat Baik&#10;Baik&#10;Perlu Perbaikan">'+esc((initial?.options||[]).join("\n"))+'</textarea></label></div>';
  const typeSel=row.querySelector(".eval-q-type"),optWrap=row.querySelector(".eval-q-options-wrap");
  typeSel.addEventListener("change",()=>{optWrap.hidden=typeSel.value!=="choice";});
  row.querySelector(".eval-q-remove").addEventListener("click",()=>{
   const list=$("hrdEvalQuestionList");
   if(!list||list.children.length<=1){toast("Minimal harus ada 1 pertanyaan evaluasi.","error");return;}
   row.remove();renumberQuestions();
  });
  return row;
 }
 function renumberQuestions(){
  const list=$("hrdEvalQuestionList");if(!list)return;
  Array.from(list.children).forEach((item,idx)=>{
   const badge=item.querySelector(".eval-q-badge");if(badge)badge.textContent="Pertanyaan #"+(idx+1);
  });
 }
 function resetHrdBuilder(){
  const list=$("hrdEvalQuestionList");if(!list)return;
  list.replaceChildren(createQuestionRow({type:"scale",required:true}));
  renumberQuestions();
 }
 window.addHrdEvalQuestion=function(){
  const list=$("hrdEvalQuestionList");if(!list)return;
  if(list.children.length>=25){toast("Maksimal 25 pertanyaan per evaluasi.","error");return;}
  list.appendChild(createQuestionRow({type:"scale",required:true}));
  renumberQuestions();
 };

 window.submitHrdEvaluationForm=async function(event){
  event.preventDefault();
  if(!currentUser||currentUser.role!=="HRD"){toast("Hanya HRD yang dapat membuat evaluasi.","error");return;}
  const title=$("hrdEvalTitle")?.value.trim()||"";
  const targetDivision=$("hrdEvalTarget")?.value||"ALL";
  const description=$("hrdEvalDescription")?.value.trim()||"";
  const rows=Array.from($("hrdEvalQuestionList")?.children||[]);
  const questions=rows.map(row=>{
   const label=row.querySelector(".eval-q-text")?.value.trim()||"";
   const type=row.querySelector(".eval-q-type")?.value||"scale";
   const required=!!row.querySelector(".eval-q-req")?.checked;
   const options=type==="choice"?(row.querySelector(".eval-q-options")?.value||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[];
   return {label,type,required,options};
  });
  if(title.length<3){toast("Judul evaluasi minimal 3 karakter.","error");return;}
  if(questions.some(q=>q.label.length<3)){toast("Setiap pertanyaan minimal 3 karakter.","error");return;}
  if(questions.some(q=>q.type==="choice"&&q.options.length<2)){toast("Pertanyaan pilihan ganda minimal memiliki 2 opsi.","error");return;}
  const button=$("hrdEvalSubmitBtn");
  if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  try{
   const result=await cloudPost("createEvaluationForm",{title,description,targetDivision,questions},1);
   if(!result?.ok)throw new Error(result?.error||"Evaluasi gagal dibuat.");
   $("hrdEvalCreateForm")?.reset();
   resetHrdBuilder();
   toast("Form evaluasi berhasil dibuat dan dikirim ke STAF.","success");
   await loadHrdEvaluations();
  }catch(error){
   toast("Gagal membuat evaluasi: "+friendlyCloudError(error),"error");
  }finally{
   if(button){button.disabled=false;button.removeAttribute("aria-busy");}
  }
 };

 function renderHrdScaleSummary(form){
  const scaleQs=(form.questions||[]).filter(q=>q.type==="scale");
  if(!scaleQs.length||!form.responses?.length)return "";
  return '<div class="eval-q-stats-grid">'+scaleQs.map(q=>{
   const vals=form.responses.map(r=>(r.answers||[]).find(a=>a.questionId===q.id)?.value).filter(v=>Number.isInteger(v));
   const avg=vals.length?(vals.reduce((s,v)=>s+v,0)/vals.length).toFixed(2):"-";
   return '<div class="eval-q-stat-box"><strong>'+esc(avg)+' / 5</strong><span>'+esc(q.label)+'</span></div>';
  }).join("")+'</div>';
 }

 function exportEvaluationExcel(form){
  const responses=Array.isArray(form.responses)?form.responses:[];
  const headers=["Nama Staf","Username/NIM","Divisi","Waktu Kirim",...(form.questions||[]).map((q,i)=>"P"+(i+1)+". "+q.label)];
  const rows=responses.map(r=>[
   r.staffName||"-",
   r.staffUsername||"-",
   r.division||"-",
   fmtDate(r.submittedAt),
   ...(form.questions||[]).map(q=>{
    const ans=(r.answers||[]).find(a=>a.questionId===q.id)?.value;
    return ans===null||ans===undefined||ans===""?"-":String(ans);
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
  toast("Data evaluasi berhasil disimpan sebagai CSV.","success");
 }

 window.loadHrdEvaluations=async function(){
  if(!currentUser||currentUser.role!=="HRD")return;
  if(!$("hrdEvalQuestionList")?.children.length)resetHrdBuilder();
  const box=$("hrdEvalFormList");
  if(box)box.innerHTML='<div class="complaint-empty">Memuat daftar evaluasi…</div>';
  try{
   const result=await cloudPost("getEvaluationForms",{},1);
   if(!result?.ok)throw new Error(result?.error||"Data evaluasi tidak dapat dimuat.");
   hrdForms=Array.isArray(result.forms)?result.forms:[];
   hrdStaff=Array.isArray(result.staff)?result.staff:[];
   renderHrdEvaluations();
  }catch(error){
   errorBox("hrdEvalFormList","Gagal memuat evaluasi: "+friendlyCloudError(error));
  }
 };

 window.renderHrdEvaluations=function(){
  const box=$("hrdEvalFormList");if(!box)return;
  const filter=$("hrdEvalStatusFilter")?.value||"all";
  const rows=hrdForms.filter(f=>filter==="all"||f.status===filter);
  if(!rows.length){box.innerHTML=emptyBox("Belum ada kuesioner evaluasi");return;}
  box.innerHTML=rows.map(form=>{
   const responses=Array.isArray(form.responses)?form.responses:[];
   const respondedIds=new Set(responses.map(r=>r.staffId));
   const targetUsers=hrdStaff.filter(u=>!form.targetDivision||form.targetDivision==="ALL"||u.division===form.targetDivision);
   const pendingUsers=targetUsers.filter(u=>!respondedIds.has(u.id));
   const active=form.status==="active";
   return '<article class="eval-q-card" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div><div class="eval-q-pill-row"><span class="complaint-category">'+esc(targetLabel(form.targetDivision))+'</span><span class="complaint-category">'+(form.questions?.length||0)+' Pertanyaan</span><span class="complaint-category">'+responses.length+' / '+targetUsers.length+' Terisi</span></div><h4 class="eval-q-card-title">'+esc(form.title)+'</h4><span class="eval-q-card-meta">Dibuat '+esc(fmtDate(form.createdAt))+' oleh '+esc(form.creatorName||"HRD")+'</span></div><span class="eval-q-status '+(active?"active":"closed")+'">'+(active?"Aktif":"Ditutup")+'</span></div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    renderHrdScaleSummary(form)+
    '<div class="eval-q-actions"><button type="button" class="btn btn-secondary eval-btn-toggle"><i class="fa-solid '+(active?"fa-lock":"fa-lock-open")+'"></i> '+(active?"Tutup Kuesioner":"Aktifkan Kembali")+'</button><button type="button" class="btn btn-primary eval-btn-export"><i class="fa-solid fa-file-excel"></i> Simpan Data</button><button type="button" class="btn btn-danger eval-btn-delete"><i class="fa-solid fa-trash"></i> Hapus Evaluasi</button></div>'+
    (pendingUsers.length?'<div class="eval-q-missing-box"><strong>Belum mengisi ('+pendingUsers.length+'):</strong> '+pendingUsers.map(u=>esc(u.name)).join(", ")+'</div>':'')+
    '<div class="eval-q-responses">'+(responses.length?responses.map(resp=>
     '<div class="eval-q-resp-card" data-resp-id="'+esc(resp.id)+'"><div class="eval-q-resp-head"><div><strong>'+esc(resp.staffName||"-")+'</strong><small>'+esc(resp.staffUsername||"-")+' · '+esc(resp.division||"-")+' · '+esc(fmtDate(resp.submittedAt))+'</small></div><button type="button" class="eval-q-remove eval-resp-delete"><i class="fa-solid fa-trash"></i> Hapus Jawaban</button></div>'+
     '<div class="eval-q-answer-list">'+(resp.answers||[]).map(ans=>'<div class="eval-q-answer-item"><b>'+esc(ans.label)+'</b><span>'+esc(ans.value===null||ans.value===""?"-":ans.type==="scale"?ans.value+" / 5":ans.value)+'</span></div>').join("")+'</div></div>'
    ).join(""):'<div class="complaint-awaiting">Belum ada staf yang mengisi kuesioner ini.</div>')+'</div></article>';
  }).join("");

  box.querySelectorAll(".eval-btn-toggle").forEach(btn=>btn.addEventListener("click",async()=>{
   const card=btn.closest(".eval-q-card"),form=hrdForms.find(f=>f.id===card?.dataset.formId);if(!form)return;
   const next=form.status==="active"?"closed":"active";btn.disabled=true;
   try{
    const res=await cloudPost("updateEvaluationFormStatus",{formId:form.id,status:next},1);
    if(!res?.ok)throw new Error(res?.error||"Status gagal diperbarui.");
    toast(next==="closed"?"Evaluasi ditutup.":"Evaluasi diaktifkan kembali.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal mengubah status: "+friendlyCloudError(e),"error");}finally{if(btn.isConnected)btn.disabled=false;}
  }));
  box.querySelectorAll(".eval-btn-export").forEach(btn=>btn.addEventListener("click",()=>{
   const card=btn.closest(".eval-q-card"),form=hrdForms.find(f=>f.id===card?.dataset.formId);
   if(form)exportEvaluationExcel(form);
  }));
  box.querySelectorAll(".eval-btn-delete").forEach(btn=>btn.addEventListener("click",async()=>{
   const card=btn.closest(".eval-q-card"),form=hrdForms.find(f=>f.id===card?.dataset.formId);
   if(!form||!confirm('Hapus evaluasi "'+form.title+'" beserta seluruh jawaban stafnya? Pastikan sudah disimpan jika masih diperlukan.'))return;
   btn.disabled=true;
   try{
    const res=await cloudPost("deleteEvaluationForm",{formId:form.id},1);
    if(!res?.ok)throw new Error(res?.error||"Evaluasi gagal dihapus.");
    toast("Evaluasi dan seluruh jawabannya berhasil dihapus.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal menghapus evaluasi: "+friendlyCloudError(e),"error");}finally{if(btn.isConnected)btn.disabled=false;}
  }));
  box.querySelectorAll(".eval-resp-delete").forEach(btn=>btn.addEventListener("click",async()=>{
   const respId=btn.closest(".eval-q-resp-card")?.dataset.respId;if(!respId||!confirm("Hapus jawaban staf ini?"))return;
   btn.disabled=true;
   try{
    const res=await cloudPost("deleteEvaluationResponse",{responseId:respId},1);
    if(!res?.ok)throw new Error(res?.error||"Jawaban gagal dihapus.");
    toast("Jawaban staf berhasil dihapus.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal menghapus jawaban: "+friendlyCloudError(e),"error");}finally{if(btn.isConnected)btn.disabled=false;}
  }));
 };

 function renderStafField(formId,q,idx){
  const name="eval_"+formId+"_"+q.id,req=q.required!==false;
  const reqMark=req?'<em>*</em>':" <small>(opsional)</small>";
  if(q.type==="scale"){
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="scale" data-q-req="'+req+'"><div class="eval-q-field-label">'+(idx+1)+'. '+esc(q.label)+reqMark+'</div><div class="eval-q-scale-row">'+[1,2,3,4,5].map(n=>'<label class="eval-q-scale-opt"><input type="radio" name="'+esc(name)+'" value="'+n+'"'+(req&&n===1?" required":"")+'><strong>'+n+'</strong><small style="font-size:9px;font-weight:500">'+scaleHints[n-1]+'</small></label>').join("")+'</div></div>';
  }
  if(q.type==="choice"){
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="choice" data-q-req="'+req+'"><div class="eval-q-field-label">'+(idx+1)+'. '+esc(q.label)+reqMark+'</div><div class="eval-q-choice-list">'+(q.options||[]).map((opt,oIdx)=>'<label class="eval-q-choice-opt"><input type="radio" name="'+esc(name)+'" value="'+esc(opt)+'"'+(req&&oIdx===0?" required":"")+'><span>'+esc(opt)+'</span></label>').join("")+'</div></div>';
  }
  return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="text" data-q-req="'+req+'"><label class="eval-q-field-label" for="'+esc(name)+'">'+(idx+1)+'. '+esc(q.label)+reqMark+'</label><textarea id="'+esc(name)+'" class="form-control eval-q-textarea" rows="3" maxlength="2000" placeholder="Tulis jawaban Anda…"'+(req?" required":"")+'></textarea></div>';
 }

 window.loadStafEvaluations=async function(){
  if(!currentUser||currentUser.role!=="STAF")return;
  const box=$("stafEvalList");
  if(box)box.innerHTML='<div class="complaint-empty">Memuat kuesioner evaluasi…</div>';
  try{
   const result=await cloudPost("getEvaluationForms",{},1);
   if(!result?.ok)throw new Error(result?.error||"Kuesioner evaluasi tidak dapat dimuat.");
   stafForms=Array.isArray(result.forms)?result.forms:[];
   renderStafEvaluations();
  }catch(error){
   errorBox("stafEvalList","Gagal memuat kuesioner: "+friendlyCloudError(error));
  }
 };

 function renderStafEvaluations(){
  const box=$("stafEvalList");if(!box)return;
  if(!stafForms.length){box.innerHTML=emptyBox("Belum ada kuesioner evaluasi dari HRD");return;}
  box.innerHTML=stafForms.map(form=>{
   const resp=form.myResponse;
   return '<article class="eval-q-card" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div><div class="eval-q-pill-row"><span class="complaint-category">'+esc(targetLabel(form.targetDivision))+'</span><span class="complaint-category">'+(form.questions?.length||0)+' Pertanyaan</span></div><h4 class="eval-q-card-title">'+esc(form.title)+'</h4><span class="eval-q-card-meta">Dari '+esc(form.creatorName||"HRD")+' · '+esc(fmtDate(form.createdAt))+'</span></div><span class="eval-q-status '+(resp?"done":"todo")+'">'+(resp?"Sudah Diisi":"Perlu Diisi")+'</span></div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    (resp?'<div class="eval-q-answer-list"><div class="complaint-awaiting" style="margin:0">Dikirim pada '+esc(fmtDate(resp.submittedAt))+'</div>'+(resp.answers||[]).map(ans=>'<div class="eval-q-answer-item"><b>'+esc(ans.label)+'</b><span>'+esc(ans.value===null||ans.value===""?"-":ans.type==="scale"?ans.value+" / 5":ans.value)+'</span></div>').join("")+'</div>':
     '<form class="eval-q-fill-form" data-form-id="'+esc(form.id)+'">'+(form.questions||[]).map((q,idx)=>renderStafField(form.id,q,idx)).join("")+'<button type="submit" class="btn btn-primary"><i class="fa-solid fa-paper-plane"></i> Kirim Jawaban Evaluasi</button></form>')+
   '</article>';
  }).join("");

  box.querySelectorAll(".eval-q-fill-form").forEach(formEl=>formEl.addEventListener("submit",async event=>{
   event.preventDefault();
   const formId=formEl.dataset.formId;
   if(!formEl.dataset.pendingRequestId){
    const uid=window.crypto?.randomUUID?window.crypto.randomUUID():Date.now()+"-"+Math.random().toString(36).slice(2);
    formEl.dataset.pendingRequestId="EVR-"+uid;
   }
   const answers=Array.from(formEl.querySelectorAll(".eval-q-field")).map(field=>{
    const qId=field.dataset.qId,type=field.dataset.qType;
    let value="";
    if(type==="text")value=field.querySelector(".eval-q-textarea")?.value.trim()||"";
    else value=field.querySelector("input[type=radio]:checked")?.value||"";
    return {questionId:qId,value};
   });
   const btn=formEl.querySelector("button[type=submit]");
   if(btn){btn.disabled=true;btn.setAttribute("aria-busy","true");}
   try{
    const res=await cloudPost("submitEvaluationResponse",{requestId:formEl.dataset.pendingRequestId,formId,answers},1);
    if(!res?.ok)throw new Error(res?.error||"Jawaban evaluasi gagal dikirim.");
    delete formEl.dataset.pendingRequestId;
    toast("Terima kasih, jawaban evaluasi Anda berhasil dikirim.","success");
    await loadStafEvaluations();
   }catch(error){
    toast("Gagal mengirim jawaban: "+friendlyCloudError(error),"error");
   }finally{
    if(btn&&btn.isConnected){btn.disabled=false;btn.removeAttribute("aria-busy");}
   }
  }));
 }
})();
