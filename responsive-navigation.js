/* NEV Absenku — responsive navigation.
 * One mobile navigation instance; page transitions always use showPage().
 * No auth replacement, no data access, no polling and no repeated observers.
 */
(function(){
  "use strict";

  const MOBILE_QUERY="(max-width: 800px)";
  const NAV={
    "STAF":[
      {page:"staf-dashboard",label:"Dashboard",short:"Home",icon:"fa-house"},
      {page:"staf-calendar",label:"Kalender",short:"Kalender",icon:"fa-calendar-days"},
      {page:"staf-scan",label:"Scan QR",short:"Scan QR",icon:"fa-qrcode"},
      {page:"staf-history",label:"Riwayat",short:"Riwayat",icon:"fa-clock-rotate-left"},
      {page:"staf-profile",label:"Profil",short:"Profil",icon:"fa-user"}
    ],
    "HRD":[
      {page:"hrd-dashboard",label:"Dashboard",short:"Dashboard",icon:"fa-chart-line"},
      {page:"staff-recap",label:"Anggota",short:"Anggota",icon:"fa-users"},
      {page:"hrd-permit",label:"Persetujuan",short:"Setuju",icon:"fa-clipboard-check"},
      {page:"documents",label:"Pusat Dokumen",short:"Dokumen",icon:"fa-folder-open"},
      {action:"more",label:"Lainnya",short:"Lainnya",icon:"fa-ellipsis"}
    ],
    "KOOR KP":[
      {page:"koor-dashboard",label:"Dashboard",short:"Dashboard",icon:"fa-house"},
      {page:"koor-qr",label:"Buat QR",short:"QR",icon:"fa-qrcode"},
      {page:"koor-attendance",label:"Absensi",short:"Absensi",icon:"fa-clipboard-list"},
      {page:"staff-recap",label:"Anggota",short:"Anggota",icon:"fa-users"},
      {action:"more",label:"Lainnya",short:"Lainnya",icon:"fa-ellipsis"}
    ]
  };

  let navEl=null;
  let scrimEl=null;
  let renderedRole=null;
  let escapeBound=false;
  let scrimBound=false;

  function getRole(){
    const app=document.getElementById("app");
    const role=app && app.dataset.role;
    return role && Object.prototype.hasOwnProperty.call(NAV,role) ? role : null;
  }

  function isAppVisible(){
    const app=document.getElementById("app");
    return !!(app && !app.classList.contains("hidden") && getComputedStyle(app).display!=="none");
  }

  function isLoginVisible(){
    const login=document.getElementById("loginScreen");
    return !!(login && !login.classList.contains("hidden") && getComputedStyle(login).display!=="none");
  }

  function syncLoginState(){
    const loginVisible=isLoginVisible() || !isAppVisible();
    document.body.classList.toggle("nev-login-visible",loginVisible);
    if(loginVisible && navEl) navEl.hidden=true;
    return loginVisible;
  }

  function isMobile(){
    return window.matchMedia ? window.matchMedia(MOBILE_QUERY).matches : window.innerWidth<=800;
  }

  function activePage(){
    const page=document.querySelector(".page.active");
    return page ? page.id.replace(/^page-/,"") : "";
  }

  function ensureElements(){
    if(!navEl){
      navEl=document.getElementById("nevBottomNav");
      if(!navEl){
        navEl=document.createElement("nav");
        navEl.id="nevBottomNav";
        navEl.setAttribute("aria-label","Navigasi utama");
        document.body.appendChild(navEl);
      }
    }

    if(!scrimEl){
      scrimEl=document.getElementById("nevSidebarScrim");
      if(!scrimEl){
        scrimEl=document.createElement("button");
        scrimEl.type="button";
        scrimEl.id="nevSidebarScrim";
        scrimEl.className="nev-sidebar-scrim";
        scrimEl.setAttribute("aria-label","Tutup menu navigasi");
        scrimEl.hidden=true;
        document.body.appendChild(scrimEl);
      }
      if(!scrimBound){
        scrimEl.addEventListener("click",closeSidebar);
        scrimBound=true;
      }
    }

    if(!escapeBound){
      document.addEventListener("keydown",event=>{
        if(event.key==="Escape" && document.getElementById("sidebar")?.classList.contains("open")) closeSidebar();
      });
      escapeBound=true;
    }
  }

  function closeSidebar(){
    if(typeof window.toggleSidebar==="function") window.toggleSidebar(false);
  }

  function createButton(item,role){
    const button=document.createElement("button");
    button.type="button";
    button.className="nev-nav-item";
    button.setAttribute("aria-label",item.label);
    button.innerHTML='<i class="fa-solid '+item.icon+'" aria-hidden="true"></i><span></span>';
    button.querySelector("span").textContent=item.short || item.label;

    if(item.page){
      button.dataset.page=item.page;
      button.addEventListener("click",()=>{
        if(typeof window.showPage==="function") window.showPage(item.page);
      });
    }else if(item.action==="more"){
      button.dataset.action="more";
      button.setAttribute("aria-controls","sidebar");
      button.setAttribute("aria-haspopup","true");
      button.addEventListener("click",()=>{
        if(role==="STAF" && isMobile() && typeof window.staffOpenMore==="function"){
          window.staffOpenMore();
          return;
        }
        if(typeof window.toggleSidebar==="function") window.toggleSidebar();
      });
    }else if(item.disabled){
      button.disabled=true;
      button.classList.add("is-disabled");
      button.title=item.hint || item.label+" belum tersedia";
      button.setAttribute("aria-disabled","true");
    }
    return button;
  }

  function renderRole(role){
    if(renderedRole===role) return;
    navEl.replaceChildren();
    NAV[role].forEach(item=>navEl.appendChild(createButton(item,role)));
    renderedRole=role;
  }

  function updateActive(){
    if(!navEl) return;
    const page=activePage();
    let direct=false;
    navEl.querySelectorAll(".nev-nav-item[data-page]").forEach(button=>{
      const active=!!page && button.dataset.page===page;
      button.classList.toggle("is-active",active);
      if(active){
        button.setAttribute("aria-current","page");
        direct=true;
      }else button.removeAttribute("aria-current");
    });

    const more=navEl.querySelector('.nev-nav-item[data-action="more"]');
    if(more){
      const sidebar=document.getElementById("sidebar");
      const open=!!(sidebar && sidebar.classList.contains("open"));
      const morePage=!!page && !direct;
      more.classList.toggle("is-active",open || morePage);
      more.setAttribute("aria-expanded",String(open));
      if(morePage) more.setAttribute("aria-current","page");
      else more.removeAttribute("aria-current");
    }
  }

  function syncSidebar(){
    const sidebar=document.getElementById("sidebar");
    const staffMobile=getRole()==="STAF" && isMobile();
    if(staffMobile && sidebar) sidebar.classList.remove("open");
    const open=!!(sidebar && sidebar.classList.contains("open"));
    const mobileOpen=open && isMobile() && isAppVisible() && !staffMobile;
    if(scrimEl) scrimEl.hidden=!mobileOpen;

    const trigger=document.querySelector(".mobile-menu");
    if(trigger){
      trigger.setAttribute("aria-expanded",String(open));
      trigger.setAttribute("aria-label",open ? "Tutup menu navigasi" : "Buka menu navigasi");
    }

    document.body.classList.toggle("nev-sidebar-open",mobileOpen);
    updateActive();
  }

  function sync(){
    ensureElements();
    const role=getRole();
    if(syncLoginState() || !role || !isAppVisible()){
      navEl.hidden=true;
      scrimEl.hidden=true;
      document.body.classList.remove("nev-mobile-nav-active","nev-sidebar-open");
      renderedRole=null;
      return;
    }

    renderRole(role);
    navEl.hidden=!isMobile();
    document.body.classList.toggle("nev-mobile-nav-active",isMobile());
    syncSidebar();
    updateActive();
  }

  function logout(){
    document.body.classList.add("nev-login-visible");
    if(navEl) navEl.hidden=true;
    if(scrimEl) scrimEl.hidden=true;
    document.body.classList.remove("nev-mobile-nav-active","nev-sidebar-open");
    renderedRole=null;
  }

  function onResize(){
    if(!isMobile() && typeof window.toggleSidebar==="function") window.toggleSidebar(false);
    sync();
  }

  function init(){
    ensureElements();
    window.nevNavigationSync=sync;
    window.nevNavigationLogout=logout;
    syncLoginState();
    window.addEventListener("resize",onResize,{passive:true});
    window.addEventListener("pageshow",sync);
    sync();
  }

  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",init,{once:true});
  else init();
})();
