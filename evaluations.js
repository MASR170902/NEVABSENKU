/* NEV Evaluasi Staf — Daftar, Detail Anonim per Pertanyaan, Tabel Progres Staf, Review Individual, & Draft STAF. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const scaleHints=["Sangat Kurang","Kurang","Cukup","Baik","Sangat Baik"];
 const letters="ABCDEFGH";
 const chartPalette=["#dc2626","#ea580c","#d97706","#2563eb","#16a34a","#7c3aed","#0891b2","#db2777"];

 let hrdForms=[],hrdStaff=[],stafForms=[];
 let editingFormId=null;
 let activeFormId=null;
 let activeReviewStaffId=null;
 let staffState={search:"",status:"all",division:"all",sort:"name_asc",page:1,perPage:10};
 const expandedEssays=new Set();

 function fmtDate(value){
  if(!value)return "-";
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return "-";
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(date);
 }
 function targetLabel(div){return !div||div==="ALL"?"Semua Staf":"Divisi "+div;}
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
 function getTargetStaffForForm(form){
  return hrdStaff.filter(u=>!form.targetDivision||form.targetDivision==="ALL"||u.division===form.targetDivision);
 }
 function syncTargetDivisionOptions(){
  const sel=$("hrdEvalTarget");
  if(!sel)return;
  const current=sel.value||"ALL";
  const divs=new Set(["Networking","Cyber","Sysadmin"]);
  hrdStaff.forEach(u=>{if(u.division)divs.add(String(u.division));});
  sel.innerHTML='<option value="ALL">Semua Staf</option>'+
   [...divs].sort((a,b)=>a.localeCompare(b)).map(d=>'<option value="'+esc(d)+'">Divisi '+esc(d)+'</option>').join("");
  if([...sel.options].some(o=>o.value===current))sel.value=current;
 }
 function showHrdView(view){
  const builder=$("hrdEvalBuilderSection");
  const overview=$("hrdEvalOverviewSection");
  const detail=$("hrdEvalDetailSection");
  const review=$("hrdEvalReviewSection");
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
  const title=$("hrdEvalBuilderTitle"),sub=$("hrdEvalBuilderSubtitle"),cancelBtn=$("hrdEvalCancelEditBtn"),submitBtn=$("hrdEvalSubmitBtn");
  if(title)title.innerHTML='<i class="fa-solid fa-clipboard-list"></i> Buat Kuesioner Evaluasi';
  if(sub)sub.textContent="Susun pertanyaan evaluasi secara vertikal agar mudah diisi oleh staf.";
  if(cancelBtn)cancelBtn.classList.add("hidden");
  if(submitBtn)submitBtn.innerHTML='<i class="fa-solid fa-paper-plane"></i> Publikasikan Evaluasi';
  $("hrdEvalCreateForm")?.reset();
  const list=$("hrdEvalQuestionList");if(!list)return;
  list.replaceChildren(createQuestionRow({type:"scale",required:true}));
  renumberQuestions();
 }
 window.cancelEditHrdEvaluation=function(){resetHrdBuilder();};
 function startEditHrdEvaluation(form){
  if(!form)return;
  editingFormId=form.id;
  showHrdView("overview");
  const title=$("hrdEvalBuilderTitle"),sub=$("hrdEvalBuilderSubtitle"),cancelBtn=$("hrdEvalCancelEditBtn"),submitBtn=$("hrdEvalSubmitBtn");
  if(title)title.innerHTML='<i class="fa-solid fa-pen-to-square"></i> Edit Kuesioner Evaluasi';
  if(sub)sub.textContent="Perbarui judul, deskripsi, target, atau pertanyaan. ID pertanyaan lama dipertahankan agar jawaban sebelumnya tetap terhubung.";
  if(cancelBtn)cancelBtn.classList.remove("hidden");
  if(submitBtn)submitBtn.innerHTML='<i class="fa-solid fa-floppy-disk"></i> Simpan Perubahan Evaluasi';
  syncTargetDivisionOptions();
  if($("hrdEvalTitle"))$("hrdEvalTitle").value=form.title||"";
  if($("hrdEvalTarget"))$("hrdEvalTarget").value=form.targetDivision||"ALL";
  if($("hrdEvalDescription"))$("hrdEvalDescription").value=form.description||"";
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

 window.submitHrdEvaluationForm=async function(event){
  event.preventDefault();
  if(!currentUser||currentUser.role!=="HRD"){toast("Hanya HRD yang dapat mengelola evaluasi.","error");return;}
  const title=$("hrdEvalTitle")?.value.trim()||"";
  const targetDivision=$("hrdEvalTarget")?.value||"ALL";
  const description=$("hrdEvalDescription")?.value.trim()||"";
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
  if(title.length<3){toast("Judul evaluasi minimal 3 karakter.","error");return;}
  if(questions.some(q=>q.label.length<3)){toast("Setiap pertanyaan minimal 3 karakter.","error");return;}
  if(questions.some(q=>q.type==="choice"&&new Set(q.options).size<2)){toast("Pertanyaan pilihan ganda minimal memiliki 2 opsi unik.","error");return;}
  const button=$("hrdEvalSubmitBtn");
  if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  try{
   const action=editingFormId?"updateEvaluationForm":"createEvaluationForm";
   const payload=editingFormId?{formId:editingFormId,title,description,targetDivision,questions}:{title,description,targetDivision,questions};
   const result=await cloudPost(action,payload,1);
   if(!result?.ok)throw new Error(result?.error||"Evaluasi gagal disimpan.");
   const wasEditing=Boolean(editingFormId);
   resetHrdBuilder();
   toast(wasEditing?"Perubahan evaluasi berhasil disimpan.":"Form evaluasi berhasil dipublikasikan ke STAF.","success");
   await loadHrdEvaluations();
  }catch(error){
   toast("Gagal menyimpan evaluasi: "+friendlyCloudError(error),"error");
  }finally{
   if(button){button.disabled=false;button.removeAttribute("aria-busy");}
  }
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
  toast("Data evaluasi berhasil disimpan sebagai CSV.","success");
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
   syncTargetDivisionOptions();
   renderHrdEvaluations();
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
  const respByStaff=new Map((form.responses||[]).map(r=>[r.staffId,r]));
  let selesai=0,proses=0,belum=0;
  target.forEach(u=>{
   const st=respStatus(respByStaff.get(u.id));
   if(st==="selesai")selesai++;
   else if(st==="proses")proses++;
   else belum++;
  });
  return {total:target.length,belum,proses,selesai};
 }

 window.renderHrdEvaluations=function(){
  const box=$("hrdEvalFormList");if(!box)return;
  const filter=$("hrdEvalStatusFilter")?.value||"all";
  const q=String($("hrdEvalSearch")?.value||"").trim().toLowerCase();
  const rows=hrdForms.filter(f=>{
   if(filter!=="all"&&f.status!==filter)return false;
   if(q&&!String(f.title||"").toLowerCase().includes(q)&&!String(f.description||"").toLowerCase().includes(q))return false;
   return true;
  });
  if(!rows.length){
   box.innerHTML=emptyBox("Belum ada kuesioner evaluasi","Buat kuesioner baru melalui formulir di atas atau ubah filter pencarian.");
   return;
  }
  box.innerHTML=rows.map(form=>{
   const counts=computeFormCounts(form);
   const qTotal=Array.isArray(form.questions)?form.questions.length:0;
   const active=form.status==="active";
   return '<article class="eval-q-card is-clickable" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div>'+
     '<div class="eval-q-pill-row"><span class="complaint-category">'+esc(targetLabel(form.targetDivision))+'</span><span class="complaint-category">'+qTotal+' Pertanyaan</span></div>'+
     '<h4 class="eval-q-card-title">'+esc(form.title)+'</h4>'+
     '<div class="eval-q-card-meta"><span>Dibuat '+esc(fmtDate(form.createdAt))+'</span><span>&bull;</span><span>Oleh '+esc(form.creatorName||"HRD")+'</span></div>'+
    '</div><span class="eval-q-status '+(active?"active":"closed")+'">'+(active?"Aktif":"Ditutup")+'</span></div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    '<div class="eval-q-mini-stats">'+
     '<div class="eval-q-mini-stat"><span>Target Staf</span><strong>'+counts.total+'</strong></div>'+
     '<div class="eval-q-mini-stat is-selesai"><span>Selesai</span><strong>'+counts.selesai+'</strong></div>'+
     '<div class="eval-q-mini-stat is-proses"><span>Proses</span><strong>'+counts.proses+'</strong></div>'+
     '<div class="eval-q-mini-stat is-belum"><span>Belum</span><strong>'+counts.belum+'</strong></div>'+
    '</div>'+
    '<div class="eval-q-actions">'+
     '<button type="button" class="btn btn-primary eval-btn-open"><i class="fa-solid fa-chart-pie"></i> Lihat Detail</button>'+
     '<button type="button" class="btn btn-outline eval-btn-edit"><i class="fa-solid fa-pen"></i> Edit</button>'+
     '<button type="button" class="btn btn-secondary eval-btn-toggle"><i class="fa-solid '+(active?"fa-lock":"fa-lock-open")+'"></i> '+(active?"Tutup":"Aktifkan")+'</button>'+
     '<button type="button" class="btn btn-outline eval-btn-export"><i class="fa-solid fa-file-excel"></i> Simpan Data</button>'+
     '<button type="button" class="btn btn-danger eval-btn-delete"><i class="fa-solid fa-trash"></i> Hapus</button>'+
    '</div></article>';
  }).join("");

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
  box.querySelectorAll(".eval-btn-export").forEach(btn=>btn.addEventListener("click",()=>{
   const form=hrdForms.find(f=>f.id===btn.closest(".eval-q-card")?.dataset.formId);
   if(form)exportEvaluationExcel(form);
  }));
  box.querySelectorAll(".eval-btn-delete").forEach(btn=>btn.addEventListener("click",()=>deleteWholeForm(btn.closest(".eval-q-card")?.dataset.formId,btn)));
 };

 async function toggleFormStatus(formId,btn){
  const form=hrdForms.find(f=>f.id===formId);if(!form)return;
  const next=form.status==="active"?"closed":"active";
  if(btn)btn.disabled=true;
  try{
   const res=await cloudPost("updateEvaluationFormStatus",{formId:form.id,status:next},1);
   if(!res?.ok)throw new Error(res?.error||"Status gagal diperbarui.");
   toast(next==="closed"?"Evaluasi ditutup.":"Evaluasi diaktifkan kembali.","success");
   await loadHrdEvaluations();
  }catch(e){toast("Gagal mengubah status: "+friendlyCloudError(e),"error");}finally{if(btn&&btn.isConnected)btn.disabled=false;}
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
  const questions=Array.isArray(form.questions)?form.questions:[];
  const reqQuestions=questions.filter(q=>q.required!==false);
  const respByStaff=new Map((form.responses||[]).map(r=>[r.staffId,r]));
  return target.map(u=>{
   const resp=respByStaff.get(u.id)||null;
   const status=respStatus(resp);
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
   const statusBadge=row.status==="selesai"?'<span class="eval-q-status selesai">SELESAI</span>':row.status==="proses"?'<span class="eval-q-status proses">PROSES</span>':'<span class="eval-q-status belum">BELUM</span>';
   const fillCls=row.status==="selesai"?"is-selesai":row.status==="proses"?"is-proses":"";
   const hasResp=Boolean(r);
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
     '<button type="button" class="btn btn-danger eval-row-delete"'+(hasResp?'':' disabled title="Belum ada jawaban"')+' aria-label="Hapus jawaban staf"><i class="fa-solid fa-trash"></i></button>'+
    '</div></td>'+
   '</tr>';
  }).join("");

  container.innerHTML=
   '<div class="complaint-table-meta"><span>Menampilkan <strong>'+(start+1)+'–'+end+'</strong> dari <strong>'+rows.length+'</strong> staf</span><span>Halaman '+staffState.page+' / '+totalPages+'</span></div>'+
   '<div class="table-wrapper"><table class="eval-q-staff-table"><thead><tr><th style="width:48px;">No.</th><th>Nama Staf</th><th>NIM</th><th>Divisi</th><th>Riwayat Pengisian</th><th>Terisi</th><th>Status</th><th style="width:152px;">Aksi</th></tr></thead><tbody>'+tbody+'</tbody></table></div>'+
   (totalPages>1?'<div class="complaint-pagination"><span style="font-size:12px;color:#64748b;">Total '+rows.length+' staf</span><div class="complaint-pagination-btns"><button type="button" class="btn btn-outline" id="evalStaffPrev"'+(staffState.page<=1?" disabled":"")+'>&laquo; Sebelumnya</button><button type="button" class="btn btn-outline" id="evalStaffNext"'+(staffState.page>=totalPages?" disabled":"")+'>Berikutnya &raquo;</button></div></div>':'');

  $("evalStaffPrev")?.addEventListener("click",()=>{staffState.page--;renderStaffProgressTable(form);});
  $("evalStaffNext")?.addEventListener("click",()=>{staffState.page++;renderStaffProgressTable(form);});
  container.querySelectorAll(".eval-row-review").forEach(btn=>btn.addEventListener("click",()=>{
   const sid=btn.closest("tr")?.dataset.staffId;
   if(sid){activeReviewStaffId=sid;renderHrdReviewPage(form,sid);}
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
  const total=allRows.length;
  const selesai=allRows.filter(r=>r.status==="selesai").length;
  const proses=allRows.filter(r=>r.status==="proses").length;
  const belum=allRows.filter(r=>r.status==="belum").length;
  const submittedResponses=(form.responses||[]).filter(r=>respStatus(r)==="selesai");
  const questions=Array.isArray(form.questions)?form.questions:[];
  const active=form.status==="active";
  const divisions=[...new Set(allRows.map(r=>r.division).filter(d=>d&&d!=="-"))].sort((a,b)=>a.localeCompare(b,"id"));

  wrap.innerHTML=
   '<div class="eval-q-back-bar"><button type="button" class="btn btn-outline" id="evalDetailBack"><i class="fa-solid fa-arrow-left"></i> Kembali ke Daftar Evaluasi</button>'+
    '<div class="eval-q-actions">'+
     '<button type="button" class="btn btn-outline" id="evalDetailEdit"><i class="fa-solid fa-pen"></i> Edit</button>'+
     '<button type="button" class="btn btn-secondary" id="evalDetailToggle"><i class="fa-solid '+(active?"fa-lock":"fa-lock-open")+'"></i> '+(active?"Tutup Kuesioner":"Aktifkan Kembali")+'</button>'+
     '<button type="button" class="btn btn-primary" id="evalDetailExport"><i class="fa-solid fa-file-excel"></i> Simpan Data</button>'+
     '<button type="button" class="btn btn-danger" id="evalDetailDelete"><i class="fa-solid fa-trash"></i> Hapus Evaluasi</button>'+
    '</div></div>'+
   '<section class="section-card">'+
    '<div class="eval-q-card-head"><div>'+
     '<div class="eval-q-pill-row"><span class="complaint-category">'+esc(targetLabel(form.targetDivision))+'</span><span class="complaint-category">'+questions.length+' Pertanyaan</span><span class="complaint-category">'+selesai+' / '+total+' Selesai</span></div>'+
     '<h3 style="margin:8px 0 4px;font-size:20px;color:#0f172a;">'+esc(form.title)+'</h3>'+
     '<div class="eval-q-card-meta"><span>Dibuat '+esc(fmtDate(form.createdAt))+'</span><span>&bull;</span><span>Oleh '+esc(form.creatorName||"HRD")+'</span></div>'+
    '</div><span class="eval-q-status '+(active?"active":"closed")+'">'+(active?"Aktif":"Ditutup")+'</span></div>'+
    (form.description?'<p class="eval-q-desc" style="margin-top:12px;">'+esc(form.description)+'</p>':'')+
    '<div class="eval-q-anon-banner" style="margin-top:12px;"><i class="fa-solid fa-user-shield"></i><span><strong>Privasi Hasil Evaluasi:</strong> Seluruh statistik, grafik, dan jawaban esai di bawah ditampilkan secara <strong>anonim</strong> tanpa nama, NIM, maupun divisi responden. Untuk meninjau jawaban individual, gunakan tombol <strong>Review</strong> pada tabel <strong>Daftar Staf dan Riwayat Pengisian</strong> di bagian paling bawah.</span></div>'+
   '</section>'+
   '<section class="eval-q-results-stack">'+questions.map((q,idx)=>renderQuestionResultCard(q,idx,submittedResponses)).join("")+'</section>'+
   '<section class="section-card" id="evalStaffSection">'+
    '<div class="section-header"><div><h3>Daftar Staf dan Riwayat Pengisian</h3><p>Daftar seluruh staf yang menjadi target evaluasi beserta progres dan riwayat pengisiannya.</p></div><span style="font-size:12px;color:#64748b;">Klik <strong>Review</strong> untuk melihat jawaban setiap staf secara individual.</span></div>'+
    '<div class="eval-q-staff-stats">'+
     '<div class="eval-q-stat-card is-total"><span>Total Staf</span><strong>'+total+'</strong><small>Target evaluasi</small></div>'+
     '<div class="eval-q-stat-card is-belum"><span>Belum</span><strong>'+belum+'</strong><small>Belum mengisi</small></div>'+
     '<div class="eval-q-stat-card is-proses"><span>Proses</span><strong>'+proses+'</strong><small>Draft / sebagian</small></div>'+
     '<div class="eval-q-stat-card is-selesai"><span>Selesai</span><strong>'+selesai+'</strong><small>Terkirim lengkap</small></div>'+
    '</div>'+
    '<div class="eval-q-staff-toolbar">'+
     '<input id="evalStaffSearch" type="search" class="form-control" placeholder="Cari nama staf atau NIM…" value="'+esc(staffState.search)+'">'+
     '<select id="evalStaffStatusFilter" class="form-control"><option value="all">Semua Status</option><option value="belum">Belum</option><option value="proses">Proses</option><option value="selesai">Selesai</option></select>'+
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
    STAF VIEW (SIMPAN DRAFT / PROSES + KIRIM / SELESAI)
 ========================================================= */
 function renderStafField(formId,q,idx,existingAnswer){
  const name="eval_"+formId+"_"+q.id,req=q.required!==false;
  const reqMark=req?'<em>*</em>':" <small>(opsional)</small>";
  const existingVal=existingAnswer?.value;
  if(q.type==="scale"){
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="scale" data-q-req="'+req+'"><div class="eval-q-field-label">'+(idx+1)+'. '+esc(q.label)+reqMark+'</div><div class="eval-q-scale-row">'+[1,2,3,4,5].map(n=>{
    const checked=Number(existingVal)===n?" checked":"";
    return '<label class="eval-q-scale-opt"><input type="radio" name="'+esc(name)+'" value="'+n+'"'+checked+(req&&n===1?" required":"")+'><strong>'+n+'</strong><small style="font-size:9.5px;font-weight:500">'+scaleHints[n-1]+'</small></label>';
   }).join("")+'</div></div>';
  }
  if(q.type==="choice"){
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="choice" data-q-req="'+req+'"><div class="eval-q-field-label">'+(idx+1)+'. '+esc(q.label)+reqMark+'</div><div class="eval-q-choice-list">'+(q.options||[]).map((opt,oIdx)=>{
    const checked=String(existingVal||"")===String(opt)?" checked":"";
    return '<label class="eval-q-choice-opt"><input type="radio" name="'+esc(name)+'" value="'+esc(opt)+'"'+checked+(req&&oIdx===0?" required":"")+'><strong class="eval-q-choice-letter">'+(letters[oIdx]?letters[oIdx]+".":"")+'</strong><span>'+esc(opt)+'</span></label>';
   }).join("")+'</div></div>';
  }
  return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="text" data-q-req="'+req+'"><label class="eval-q-field-label" for="'+esc(name)+'">'+(idx+1)+'. '+esc(q.label)+reqMark+'</label><textarea id="'+esc(name)+'" class="form-control eval-q-textarea" rows="3" maxlength="2000" placeholder="Tulis jawaban Anda…"'+(req?" required":"")+'>'+esc(existingVal||"")+'</textarea></div>';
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
   const status=respStatus(resp);
   const badge=status==="selesai"?'<span class="eval-q-status selesai">Selesai</span>':status==="proses"?'<span class="eval-q-status proses">Proses (Draft)</span>':'<span class="eval-q-status todo">Belum Diisi</span>';
   const answerById=new Map((resp?.answers||[]).map(a=>[a.questionId,a]));
   return '<article class="eval-q-card" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div><div class="eval-q-pill-row"><span class="complaint-category">'+esc(targetLabel(form.targetDivision))+'</span><span class="complaint-category">'+(form.questions?.length||0)+' Pertanyaan</span></div><h4 class="eval-q-card-title">'+esc(form.title)+'</h4><span class="eval-q-card-meta">Dari '+esc(form.creatorName||"HRD")+' · '+esc(fmtDate(form.createdAt))+'</span></div>'+badge+'</div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    (status==="selesai"
     ?'<div class="eval-q-answer-list"><div class="complaint-awaiting" style="margin:0">Dikirim pada '+esc(fmtDate(resp.submittedAt))+'</div>'+(resp.answers||[]).map((ans,idx)=>'<div class="eval-q-answer-item"><b>Pertanyaan '+(idx+1)+': '+esc(ans.label)+'</b><span>'+esc(formatAnswerDisplay(ans,form))+'</span></div>').join("")+'</div>'
     :(form.status==="closed"
       ?'<div class="complaint-awaiting">Evaluasi ini sudah ditutup oleh HRD.</div>'
       :'<form class="eval-q-fill-form" data-form-id="'+esc(form.id)+'">'+
         (status==="proses"&&resp.updatedAt?'<div class="hrd-review-note"><i class="fa-regular fa-clock"></i><span>Draft terakhir disimpan pada <strong>'+esc(fmtDate(resp.updatedAt))+'</strong>. Lanjutkan pengisian lalu tekan <strong>Kirim Jawaban Evaluasi</strong>.</span></div>':'')+
         (form.questions||[]).map((q,idx)=>renderStafField(form.id,q,idx,answerById.get(q.id))).join("")+
         '<div class="eval-q-staf-actions">'+
          '<button type="button" class="btn btn-outline eval-btn-draft"><i class="fa-solid fa-floppy-disk"></i> Simpan Draft</button>'+
          '<button type="submit" class="btn btn-primary"><i class="fa-solid fa-paper-plane"></i> Kirim Jawaban Evaluasi</button>'+
         '</div></form>'))+
   '</article>';
  }).join("");

  box.querySelectorAll(".eval-btn-draft").forEach(btn=>btn.addEventListener("click",async()=>{
   const formEl=btn.closest(".eval-q-fill-form");
   if(!formEl)return;
   const formId=formEl.dataset.formId;
   const answers=collectFormAnswers(formEl);
   btn.disabled=true;
   try{
    const res=await cloudPost("saveEvaluationDraft",{formId,answers},1);
    if(!res?.ok)throw new Error(res?.error||"Draft gagal disimpan.");
    toast("Draft evaluasi disimpan. Anda dapat melanjutkannya nanti.","success");
    await loadStafEvaluations();
   }catch(error){
    toast("Gagal menyimpan draft: "+friendlyCloudError(error),"error");
   }finally{if(btn.isConnected)btn.disabled=false;}
  }));

  box.querySelectorAll(".eval-q-fill-form").forEach(formEl=>formEl.addEventListener("submit",async event=>{
   event.preventDefault();
   const formId=formEl.dataset.formId;
   if(!formEl.dataset.pendingRequestId){
    const uid=window.crypto?.randomUUID?window.crypto.randomUUID():Date.now()+"-"+Math.random().toString(36).slice(2);
    formEl.dataset.pendingRequestId="EVR-"+uid;
   }
   const answers=collectFormAnswers(formEl);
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
   }finally{if(btn&&btn.isConnected){btn.disabled=false;btn.removeAttribute("aria-busy");}}
  }));
 }
})();
