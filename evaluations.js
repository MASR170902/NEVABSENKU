/* NEV Evaluasi Staf — HRD membuat kuesioner dinamis, STAF mengisi kuesioner. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const scaleHints=["Sangat Kurang","Kurang","Cukup","Baik","Sangat Baik"];
 const letters="ABCDEFGH";
 const chartPalette=["#3366cc","#dc3912","#ff9900","#109618","#990099","#0099c6","#dd4477","#66aa00"];
 let hrdForms=[],hrdStaff=[],stafForms=[];

 function fmtDate(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return "-";
  return new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(date);
 }
 function targetLabel(div){return !div||div==="ALL"?"Semua Staf":"Divisi "+div;}
 function emptyBox(msg){return '<div class="complaint-empty"><i class="fa-regular fa-clipboard"></i><strong>'+esc(msg)+'</strong></div>';}
 function errorBox(id,msg){const el=$(id);if(el)el.innerHTML='<div class="complaint-empty complaint-error">'+esc(msg)+'</div>';}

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
  const type=initial?.type||"scale";
  row.innerHTML=
   '<div class="eval-q-builder-top"><span class="eval-q-badge">Pertanyaan</span><div style="display:flex;align-items:center;gap:10px"><label class="eval-q-required"><input type="checkbox" class="eval-q-req" '+(initial?.required===false?'':'checked')+'> Wajib diisi</label><button type="button" class="eval-q-remove"><i class="fa-solid fa-trash"></i> Hapus</button></div></div>'+
   '<div class="eval-q-builder-row"><input type="text" class="form-control eval-q-text" maxlength="300" placeholder="Tulis pertanyaan evaluasi…" required value="'+esc(initial?.label||"")+'">'+
   '<select class="form-control eval-q-type"><option value="scale"'+(type==="scale"?" selected":"")+'>Skala 1–5</option><option value="choice"'+(type==="choice"?" selected":"")+'>Pilihan Ganda (A, B, C...)</option><option value="text"'+(type==="text"?" selected":"")+'>Isian / Esai</option></select></div>'+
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
   const options=type==="choice"
    ?Array.from(row.querySelectorAll(".eval-q-opt-input")).map(el=>el.value.trim()).filter(Boolean)
    :[];
   return {label,type,required,options};
  });
  if(title.length<3){toast("Judul evaluasi minimal 3 karakter.","error");return;}
  if(questions.some(q=>q.label.length<3)){toast("Setiap pertanyaan minimal 3 karakter.","error");return;}
  if(questions.some(q=>q.type==="choice"&&new Set(q.options).size<2)){toast("Pertanyaan pilihan ganda minimal memiliki 2 opsi unik.","error");return;}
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

 function polarPoint(cx,cy,r,angleDeg){
  const rad=(angleDeg-90)*Math.PI/180;
  return {x:cx+r*Math.cos(rad),y:cy+r*Math.sin(rad)};
 }
 function buildPieSvg(slices,total){
  const cx=90,cy=90,r=82;
  if(!total)return '<div class="eval-q-pie-empty">Belum ada respons</div>';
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

 function renderHrdQuestionCharts(form){
  const responses=Array.isArray(form.responses)?form.responses:[];
  const questions=Array.isArray(form.questions)?form.questions:[];
  if(!questions.length||!responses.length)return "";
  return '<div class="eval-q-charts-grid">'+questions.map((q,qIdx)=>{
   const rawVals=responses.map(r=>(r.answers||[]).find(a=>a.questionId===q.id)?.value).filter(v=>v!==null&&v!==undefined&&v!=="");
   if(q.type==="text"){
    return '<div class="eval-q-chart-card"><h5>'+esc((qIdx+1)+". "+q.label)+'</h5><small class="eval-q-chart-count">'+rawVals.length+' jawaban teks diterima (lihat detail pada daftar responden di bawah)</small></div>';
   }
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
   const avgLine=q.type==="scale"&&total>0?' · Rata-rata: <strong>'+(rawVals.reduce((s,v)=>s+Number(v),0)/total).toFixed(2)+' / 5</strong>':"";
   const legend=buckets.map(b=>{
    const pct=total?(b.count/total*100).toFixed(1):"0.0";
    return '<div class="eval-q-legend-item"><span class="eval-q-legend-dot" style="background:'+b.color+'"></span><span class="eval-q-legend-label">'+esc(b.label)+'</span><span class="eval-q-legend-val">'+pct+'% ('+b.count+')</span></div>';
   }).join("");
   return '<div class="eval-q-chart-card"><h5>'+esc((qIdx+1)+". "+q.label)+'</h5><small class="eval-q-chart-count">'+total+' respons'+avgLine+'</small><div class="eval-q-chart-body"><div class="eval-q-pie-wrap">'+buildPieSvg(buckets,total)+'</div><div class="eval-q-legend">'+legend+'</div></div></div>';
  }).join("")+'</div>';
 }

 function formatAnswerDisplay(ans,form){
  if(ans.value===null||ans.value===undefined||ans.value==="")return "-";
  if(ans.type==="scale")return ans.value+" / 5 ("+(scaleHints[Number(ans.value)-1]||"")+")";
  if(ans.type==="choice"){
   const q=(form?.questions||[]).find(item=>item.id===ans.questionId);
   const idx=q&&Array.isArray(q.options)?q.options.indexOf(String(ans.value)):-1;
   return idx>=0&&letters[idx]?letters[idx]+". "+ans.value:String(ans.value);
  }
  return String(ans.value);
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
    const ans=(r.answers||[]).find(a=>a.questionId===q.id);
    return ans?formatAnswerDisplay(ans,form):"-";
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

 function questionTypeLabel(type){
  if(type==="scale")return "Skala 1–5";
  if(type==="choice")return "Pilihan Ganda";
  return "Isian / Esai";
 }
 function closeHrdEvalReviewModal(){
  const modal=$("hrdEvalReviewModal");
  if(modal)modal.classList.remove("show");
 }
 function openHrdEvalReviewModal(form,resp){
  let modal=$("hrdEvalReviewModal");
  if(!modal){
   modal=document.createElement("div");
   modal.id="hrdEvalReviewModal";
   modal.className="modal";
   modal.innerHTML=
    '<div class="modal-box hrd-review-dialog" role="dialog" aria-modal="true" aria-labelledby="hrdEvalReviewTitle">'+
     '<div class="modal-header"><div><h3 id="hrdEvalReviewTitle">Review Evaluasi Staf</h3><p class="hrd-modal-subtitle">Detail lengkap jawaban kuesioner evaluasi yang dikirimkan staf.</p></div><button type="button" class="modal-close" id="hrdEvalModalClose" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button></div>'+
     '<div class="modal-body" id="hrdEvalModalBody"></div>'+
     '<div class="modal-footer"><button type="button" class="btn btn-danger" id="hrdEvalModalDelete" style="margin-right:auto;"><i class="fa-solid fa-trash"></i> Hapus Jawaban</button><button type="button" class="btn btn-outline" id="hrdEvalModalCancel">Tutup</button></div>'+
    '</div>';
   document.body.appendChild(modal);
   $("hrdEvalModalClose").addEventListener("click",closeHrdEvalReviewModal);
   $("hrdEvalModalCancel").addEventListener("click",closeHrdEvalReviewModal);
   modal.addEventListener("click",e=>{if(e.target===modal)closeHrdEvalReviewModal();});
   document.addEventListener("keydown",e=>{if(e.key==="Escape"&&modal.classList.contains("show"))closeHrdEvalReviewModal();});
  }
  const formQuestions=Array.isArray(form.questions)?form.questions:[];
  const respAnswers=Array.isArray(resp.answers)?resp.answers:[];
  const usedIds=new Set();
  const qaItems=[];
  formQuestions.forEach((q,idx)=>{
   const ans=respAnswers.find(a=>a.questionId===q.id);
   if(ans)usedIds.add(ans.questionId);
   qaItems.push({
    num:idx+1,
    label:q.label||ans?.label||("Pertanyaan #"+(idx+1)),
    type:q.type||ans?.type||"text",
    value:ans?formatAnswerDisplay(ans,form):"-"
   });
  });
  respAnswers.forEach(ans=>{
   if(usedIds.has(ans.questionId))return;
   qaItems.push({
    num:qaItems.length+1,
    label:ans.label||("Pertanyaan #"+(qaItems.length+1)),
    type:ans.type||"text",
    value:formatAnswerDisplay(ans,form)
   });
  });
  const formStatusLabel=form.status==="active"?"Kuesioner Aktif":"Kuesioner Ditutup";
  $("hrdEvalModalBody").innerHTML=
   '<section class="hrd-review-section">'+
    '<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">1</span> Informasi Staf</span><span class="eval-q-status done">Sudah Diisi</span></div>'+
    '<div class="hrd-field-grid">'+
     '<div class="hrd-field"><span class="hrd-field-label">Nama Staf</span><span class="hrd-field-value">'+esc(resp.staffName||"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">NIM / Username</span><span class="hrd-field-value">'+esc(resp.staffUsername||"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Kelompok Peminatan / Divisi</span><span class="hrd-field-value">'+esc(resp.division||"-")+'</span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Tanggal Pengisian</span><span class="hrd-field-value">'+esc(fmtDate(resp.submittedAt))+'</span></div>'+
     '<div class="hrd-field is-full"><span class="hrd-field-label">Periode / Judul Evaluasi</span><span class="hrd-field-value">'+esc(form.title||"-")+'</span></div>'+
     (form.description?'<div class="hrd-field is-full"><span class="hrd-field-label">Deskripsi / Instruksi Evaluasi</span><span class="hrd-field-value is-text">'+esc(form.description)+'</span></div>':'')+
    '</div>'+
   '</section>'+
   '<section class="hrd-review-section">'+
    '<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">2</span> Detail Evaluasi</span><span class="complaint-category">'+qaItems.length+' Aspek</span></div>'+
    '<div class="hrd-qa-list">'+
     (qaItems.length?qaItems.map(item=>
      '<div class="hrd-qa-item">'+
       '<div class="hrd-qa-header"><div class="hrd-qa-q"><span class="hrd-qa-num">#'+item.num+'</span><span>'+esc(item.label)+'</span></div><span class="hrd-qa-type">'+esc(questionTypeLabel(item.type))+'</span></div>'+
       '<div class="hrd-qa-a"><span class="hrd-qa-a-label">Jawaban Staf</span>'+esc(item.value)+'</div>'+
      '</div>'
     ).join(""):'<div class="hrd-attach-empty">Tidak ada jawaban yang tersimpan pada respons ini.</div>')+
    '</div>'+
   '</section>'+
   '<section class="hrd-review-section is-action">'+
    '<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">3</span> Status Evaluasi &amp; Tindak Lanjut HRD</span></div>'+
    '<div class="hrd-field-grid">'+
     '<div class="hrd-field"><span class="hrd-field-label">Status Pengisian Staf</span><span class="hrd-field-value"><span class="eval-q-status done">Sudah Diisi</span></span></div>'+
     '<div class="hrd-field"><span class="hrd-field-label">Status Kuesioner</span><span class="hrd-field-value"><span class="eval-q-status '+(form.status==="active"?"active":"closed")+'">'+esc(formStatusLabel)+'</span></span></div>'+
    '</div>'+
    '<div class="hrd-review-note"><i class="fa-solid fa-circle-info"></i><span>Kuesioner ini menyimpan jawaban staf tanpa kolom skor/catatan penilaian HRD terpisah. Gunakan tombol <strong>Simpan Data</strong> pada kartu evaluasi untuk mengunduh rekap Excel/CSV.</span></div>'+
   '</section>';
  $("hrdEvalModalDelete").onclick=async()=>{
   if(!confirm('Hapus jawaban evaluasi dari "'+(resp.staffName||"staf")+'"?'))return;
   const btn=$("hrdEvalModalDelete");
   btn.disabled=true;
   try{
    const res=await cloudPost("deleteEvaluationResponse",{responseId:resp.id},1);
    if(!res?.ok)throw new Error(res?.error||"Jawaban gagal dihapus.");
    closeHrdEvalReviewModal();
    toast("Jawaban staf berhasil dihapus.","success");
    await loadHrdEvaluations();
   }catch(e){toast("Gagal menghapus jawaban: "+friendlyCloudError(e),"error");}finally{btn.disabled=false;}
  };
  modal.classList.add("show");
  const modalBody=$("hrdEvalModalBody");if(modalBody)modalBody.scrollTop=0;
 }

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
   const qTotal=Array.isArray(form.questions)?form.questions.length:0;
   return '<article class="eval-q-card" data-form-id="'+esc(form.id)+'">'+
    '<div class="eval-q-card-head"><div><div class="eval-q-pill-row"><span class="complaint-category">'+esc(targetLabel(form.targetDivision))+'</span><span class="complaint-category">'+qTotal+' Pertanyaan</span><span class="complaint-category">'+responses.length+' / '+targetUsers.length+' Terisi</span></div><h4 class="eval-q-card-title">'+esc(form.title)+'</h4><span class="eval-q-card-meta">Dibuat '+esc(fmtDate(form.createdAt))+' oleh '+esc(form.creatorName||"HRD")+'</span></div><span class="eval-q-status '+(active?"active":"closed")+'">'+(active?"Aktif":"Ditutup")+'</span></div>'+
    (form.description?'<p class="eval-q-desc">'+esc(form.description)+'</p>':'')+
    '<div class="eval-q-actions"><button type="button" class="btn btn-secondary eval-btn-toggle"><i class="fa-solid '+(active?"fa-lock":"fa-lock-open")+'"></i> '+(active?"Tutup Kuesioner":"Aktifkan Kembali")+'</button><button type="button" class="btn btn-primary eval-btn-export"><i class="fa-solid fa-file-excel"></i> Simpan Data</button><button type="button" class="btn btn-danger eval-btn-delete"><i class="fa-solid fa-trash"></i> Hapus Evaluasi</button></div>'+
    renderHrdQuestionCharts(form)+
    (pendingUsers.length?'<div class="eval-q-missing-box"><strong>Belum mengisi ('+pendingUsers.length+'):</strong> '+pendingUsers.map(u=>esc(u.name)).join(", ")+'</div>':'')+
    '<div class="eval-q-resp-section"><div class="eval-q-resp-section-head"><h5>Daftar Jawaban Staf ('+responses.length+')</h5><span style="font-size:12px;color:#64748b;">Klik <strong>Review</strong> untuk melihat setiap pertanyaan &amp; jawaban secara terpisah.</span></div>'+
    (responses.length
     ?'<div class="table-wrapper"><table class="data-table eval-q-resp-table"><thead><tr><th style="width:42px;">No</th><th>Nama Staf</th><th>NIM</th><th>Divisi</th><th>Tgl. Pengisian</th><th>Terisi</th><th style="width:136px;">Aksi</th></tr></thead><tbody>'+
      responses.map((resp,idx)=>{
       const ansCount=Array.isArray(resp.answers)?resp.answers.filter(a=>a.value!==null&&a.value!==undefined&&a.value!=="").length:0;
       return '<tr data-resp-id="'+esc(resp.id)+'">'+
        '<td>'+(idx+1)+'</td>'+
        '<td><strong>'+esc(resp.staffName||"-")+'</strong></td>'+
        '<td>'+esc(resp.staffUsername||"-")+'</td>'+
        '<td>'+esc(resp.division||"-")+'</td>'+
        '<td>'+esc(fmtDate(resp.submittedAt))+'</td>'+
        '<td style="white-space:nowrap;">'+ansCount+' / '+(qTotal||ansCount)+'</td>'+
        '<td><div class="row-actions"><button type="button" class="btn btn-outline eval-resp-review" style="padding:6px 10px;font-size:12px;"><i class="fa-solid fa-eye"></i> Review</button><button type="button" class="btn btn-danger eval-resp-delete" style="padding:6px 9px;" aria-label="Hapus jawaban staf"><i class="fa-solid fa-trash"></i></button></div></td>'+
       '</tr>';
      }).join("")+
      '</tbody></table></div>'
     :'<div class="complaint-awaiting">Belum ada staf yang mengisi kuesioner ini.</div>')+
    '</div></article>';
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
  box.querySelectorAll(".eval-resp-review").forEach(btn=>btn.addEventListener("click",()=>{
   const card=btn.closest(".eval-q-card"),row=btn.closest("tr");
   const form=hrdForms.find(f=>f.id===card?.dataset.formId);
   const resp=(form?.responses||[]).find(r=>r.id===row?.dataset.respId);
   if(form&&resp)openHrdEvalReviewModal(form,resp);
  }));
  box.querySelectorAll(".eval-resp-delete").forEach(btn=>btn.addEventListener("click",async()=>{
   const respId=btn.closest("tr")?.dataset.respId;if(!respId||!confirm("Hapus jawaban staf ini?"))return;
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
   return '<div class="eval-q-field" data-q-id="'+esc(q.id)+'" data-q-type="choice" data-q-req="'+req+'"><div class="eval-q-field-label">'+(idx+1)+'. '+esc(q.label)+reqMark+'</div><div class="eval-q-choice-list">'+(q.options||[]).map((opt,oIdx)=>'<label class="eval-q-choice-opt"><input type="radio" name="'+esc(name)+'" value="'+esc(opt)+'"'+(req&&oIdx===0?" required":"")+'><strong class="eval-q-choice-letter">'+(letters[oIdx]?letters[oIdx]+".":"")+'</strong><span>'+esc(opt)+'</span></label>').join("")+'</div></div>';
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
    (resp?'<div class="eval-q-answer-list"><div class="complaint-awaiting" style="margin:0">Dikirim pada '+esc(fmtDate(resp.submittedAt))+'</div>'+(resp.answers||[]).map(ans=>'<div class="eval-q-answer-item"><b>'+esc(ans.label)+'</b><span>'+esc(formatAnswerDisplay(ans,form))+'</span></div>').join("")+'</div>':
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
