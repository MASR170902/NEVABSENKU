import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root=resolve(process.cwd());
const mime={
  ".html":"text/html; charset=utf-8",
  ".js":"text/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8",
  ".png":"image/png",
  ".svg":"image/svg+xml"
};

const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url||"/","http://127.0.0.1");
    const requested=decodeURIComponent(url.pathname==="/"?"/index.html":url.pathname);
    const file=resolve(root,"."+requested);
    if(file!==root && !file.startsWith(root+sep)){
      res.writeHead(403).end("Forbidden");return;
    }
    const info=await stat(file);
    if(!info.isFile()){res.writeHead(404).end("Not found");return}
    const bytes=await readFile(file);
    res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream","Cache-Control":"no-store"});
    res.end(bytes);
  }catch(e){
    res.writeHead(404).end("Not found");
  }
});
await new Promise(resolveListen=>server.listen(0,"127.0.0.1",resolveListen));
const address=server.address();
const baseUrl="http://127.0.0.1:"+address.port;

const viewports=[
  {width:360,height:780},
  {width:390,height:844},
  {width:430,height:932},
  {width:768,height:1024},
  {width:1024,height:768},
  {width:1440,height:900},
  {width:1920,height:1080}
];
const roles=[
  {role:"STAF",home:"staf-dashboard",secondary:"settings",direct:"staf-calendar",forbidden:"hrd-dashboard"},
  {role:"HRD",home:"hrd-dashboard",secondary:"settings",direct:"staff-recap",forbidden:"koor-dashboard"},
  {role:"KOOR KP",home:"koor-dashboard",secondary:"settings",direct:"koor-qr",forbidden:"hrd-dashboard"}
];

let browser;
const results=[];
try{
  browser=await chromium.launch({headless:true});
  for(const viewport of viewports){
    const context=await browser.newContext({viewport,permissions:[],acceptDownloads:true});
    const page=await context.newPage();
    const pageErrors=[];
    page.on("pageerror",error=>pageErrors.push(error.message));
    let mockUser=null;
    await page.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin===baseUrl && url.pathname==="/api/backup/sql"){
        return route.fulfill({
          status:200,
          contentType:"application/gzip",
          headers:{"Cache-Control":"no-store","Content-Disposition":'attachment; filename="nev-absenku-backup-qa.sql.gz"'},
          body:Buffer.from([0x1f,0x8b,0x08,0x00])
        });
      }
      if(url.origin===baseUrl && url.pathname!=="/api")return route.continue();
      if(url.origin===baseUrl && url.pathname==="/api"){
        const request=route.request();
        if(request.method()==="GET"){
          return route.fulfill({
            status:200,contentType:"application/json",
            headers:{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type","Access-Control-Allow-Methods":"GET,POST,OPTIONS"},
            body:JSON.stringify({ok:true,version:"responsive-qa"})
          });
        }
        let payload={};
        try{payload=JSON.parse(request.postData()||"{}")}catch(e){}
        if(payload.action==="login"){
          const data=payload.data||{};
          const qaRoles={"qa-staf":"STAF","qa-hrd":"HRD","qa-koor":"KOOR KP"};
          const role=qaRoles[data.username];
          if(!role || data.password!=="qa" || (data.role && data.role!==role)){
            return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({ok:false,error:"Kredensial QA tidak valid."})});
          }
          mockUser={id:"RESPONSIVE-QA-"+role.replace(/\s/g,"-"),username:data.username,name:"Responsive QA",role,division:role==="HRD"?null:"Network"};
          return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({ok:true,user:mockUser,authToken:"QA-SESSION-"+role.replace(/\s/g,"-")})});
        }
        if(payload.action==="getAll"){
          return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({
            ok:true,version:"responsive-qa",users:mockUser?[mockUser]:[],sessions:[],attendance:[],permits:[],warnings:[],
            settings:{officeLat:null,officeLng:null,radius:100,geofenceEnabled:false}
          })});
        }
        if(payload.action==="getDatabaseBackupSnapshot"){
          return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({
            ok:true,createdAt:"2026-12-05T00:00:00.000Z",note:"snapshot QA",
            tables:{Users:[{id:"QA-1",name:"QA"}],Media:[]}
          })});
        }
        return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({ok:true})});
      }
      return route.abort();
    });

    await page.goto(baseUrl+"/index.html",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>typeof window.login==="function" && typeof window.showPage==="function");
    await page.waitForTimeout(80);
    const isMobile=viewport.width<=800;
    assert.equal(await page.locator("#loginScreen.nev-login-screen .nev-login-layout").count(),1,viewport.width+"px login must use the refreshed centered layout");
    assert.equal(await page.locator("#loginScreen .nev-login-brand").count(),1,viewport.width+"px login must display the brand header");
    assert.equal(await page.locator("#loginScreen .nev-login-card").count(),1,viewport.width+"px login must display the login card");
    assert.equal(await page.locator("#loginScreen .role-btn").count(),0,viewport.width+"px login must resolve role from account credentials without role buttons");
    const loginMetrics=await page.evaluate(()=>{
      const screen=document.getElementById("loginScreen");
      const card=screen?.querySelector(".nev-login-card");
      const btn=document.getElementById("loginSubmitBtn");
      const cr=card?.getBoundingClientRect();
      const br=btn?.getBoundingClientRect();
      return {
        overflowX:document.documentElement.scrollWidth>window.innerWidth+1,
        cardTop:cr?.top??0,
        cardBottom:cr?.bottom??0,
        btnBottom:br?.bottom??0,
        vh:window.innerHeight
      };
    });
    assert.equal(loginMetrics.overflowX,false,viewport.width+"px login screen must not overflow horizontally");
    if(isMobile){
      assert.ok(loginMetrics.cardTop>=0 && loginMetrics.cardBottom<=loginMetrics.vh+1,viewport.width+"px mobile login card must fit within viewport");
      assert.ok(loginMetrics.btnBottom<=loginMetrics.vh+1,viewport.width+"px mobile login button must fit within viewport");
      assert.equal(await page.locator("#nevBottomNav").evaluate(el=>el.hidden || getComputedStyle(el).display==="none"),true,viewport.width+"px mobile footer must be hidden on login screen");
    }

    // Confirm a failed login stays on the login screen; no production credentials are used.
    await page.locator("#loginUsername").fill("invalid");
    await page.locator("#loginPassword").fill("invalid");
    await page.locator("#loginSubmitBtn").click();
    await page.waitForFunction(()=>!document.getElementById("loginSubmitBtn").disabled);
    assert.equal(await page.locator("#app").evaluate(el=>el.classList.contains("hidden")),true,viewport.width+"px invalid login must not open the app");

    for(const entry of roles){
      const qaUsername={"STAF":"qa-staf","HRD":"qa-hrd","KOOR KP":"qa-koor"}[entry.role];
      assert.equal(await page.evaluate(()=>loginRole),"",viewport.width+"px login must not force a client-side role");
      await page.locator("#loginUsername").fill(qaUsername);
      await page.locator("#loginPassword").fill("qa");
      await page.locator("#loginSubmitBtn").click();
      await page.waitForFunction(role=>document.getElementById("app")?.dataset.role===role&&!document.getElementById("app").classList.contains("hidden"),entry.role,{timeout:10000});
      await page.evaluate(()=>window.NEVNotifications?.refresh());
      const active=await page.locator(".page.active").getAttribute("id");
      assert.equal(active,"page-"+entry.home,viewport.width+"px "+entry.role+" should open its own dashboard");

      const mobileNav=page.locator("#nevBottomNav");
      const navState=await mobileNav.evaluate(el=>({hidden:el.hidden,display:getComputedStyle(el).display,count:el.querySelectorAll(".nev-nav-item").length,rect:(()=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}})()}));
      if(isMobile){
        assert.equal(navState.hidden,false,viewport.width+"px "+entry.role+" mobile nav should be visible");
        assert.equal(navState.display,"grid",viewport.width+"px "+entry.role+" mobile nav should use grid layout");
        assert.equal(navState.count,5,viewport.width+"px "+entry.role+" should have five navigation slots");
        assert.ok(navState.rect.height>=60,viewport.width+"px "+entry.role+" bottom nav should have touch height");
        assert.ok(Math.abs(navState.rect.bottom-viewport.height)<=2,viewport.width+"px "+entry.role+" bottom nav should be anchored to bottom");
        const disabled=await mobileNav.locator(".nev-nav-item:disabled").count();
        assert.equal(disabled,0,viewport.width+"px "+entry.role+" should not expose disabled navigation slots");
        if(entry.role==="HRD"){
          assert.equal(await mobileNav.locator('.nev-nav-item[data-page="documents"]:not(:disabled)').count(),1,
            viewport.width+"px HRD should have an active document-center slot");
        }
        const activeButton=mobileNav.locator('.nev-nav-item[aria-current="page"]');
        assert.equal(await activeButton.count(),1,viewport.width+"px "+entry.role+" should indicate one active destination");
        assert.equal(await activeButton.getAttribute("data-page"),entry.home,viewport.width+"px "+entry.role+" dashboard indicator mismatch");

        const touchSizes=await mobileNav.locator(".nev-nav-item").evaluateAll(nodes=>nodes.map(el=>{
          const r=el.getBoundingClientRect();return {width:r.width,height:r.height};
        }));
        assert.ok(touchSizes.every(x=>x.width>=48&&x.height>=44),viewport.width+"px "+entry.role+" touch targets should be comfortable");
        const cloudBadge=page.locator("#cloudBadge");
        if(entry.role==="STAF"){
          assert.equal(await cloudBadge.evaluate(el=>el.hidden||getComputedStyle(el).display==="none"),true,
            viewport.width+"px STAF mobile sync badge must be visually hidden without disabling synchronization");
        }else{
          await cloudBadge.waitFor({state:"visible",timeout:5000});
          const floatingLayers=await page.evaluate(()=>{
            const badge=document.getElementById("cloudBadge"),nav=document.getElementById("nevBottomNav");
            const b=badge.getBoundingClientRect(),n=nav.getBoundingClientRect();
            return {badgeBottom:b.bottom,navTop:n.top,badgeZ:Number(getComputedStyle(badge).zIndex),navZ:Number(getComputedStyle(nav).zIndex)};
          });
          assert.ok(floatingLayers.badgeBottom<=floatingLayers.navTop+1,viewport.width+"px "+entry.role+" cloud sync badge must not overlap bottom navigation");
          assert.ok(floatingLayers.badgeZ<floatingLayers.navZ,viewport.width+"px "+entry.role+" cloud sync badge must not intercept nav taps");
        }

        if(entry.role==="STAF"){
          if(isMobile){
            assert.equal(await page.locator(".topbar").evaluate(el=>getComputedStyle(el).display),"none",viewport.width+"px STAF app header must be hidden on mobile");

            assert.equal(await page.locator("#sidebar").evaluate(el=>getComputedStyle(el).display),"none",viewport.width+"px STAF sidebar must be hidden on mobile");
            assert.equal(await page.locator(".mobile-menu").evaluate(el=>getComputedStyle(el).display),"none",viewport.width+"px STAF hamburger must be hidden on mobile");
            await page.evaluate(()=>window.toggleSidebar(true));
            assert.equal(await page.locator("#sidebar").evaluate(el=>el.classList.contains("open")),false,viewport.width+"px STAF sidebar must not open on mobile");
            assert.equal(await page.locator("#nevSidebarScrim").evaluate(el=>el.hidden),true,viewport.width+"px STAF sidebar scrim must stay hidden");
          }else{
            assert.notEqual(await page.locator("#sidebar").evaluate(el=>getComputedStyle(el).display),"none","Desktop STAF sidebar must remain available");
            assert.notEqual(await page.locator(".topbar").evaluate(el=>getComputedStyle(el).display),"none","Desktop STAF app header must remain available");
          }
          const profileTab=mobileNav.locator('[data-page="staf-profile"]');
          assert.equal(await profileTab.count(),1,"STAF must have a Profile footer tab");
          assert.equal(await mobileNav.locator('[data-action="more"]').count(),0,"STAF must not have a More footer tab");
          await profileTab.click();
          assert.equal(await page.locator(".page.active").getAttribute("id"),"page-staf-profile","STAF Profile footer must open profile page");
        }else{
          assert.notEqual(await page.locator(".topbar").evaluate(el=>getComputedStyle(el).display),"none",viewport.width+"px "+entry.role+" app header must remain visible");
          await mobileNav.locator('[data-action="more"]').click();
          assert.ok(await page.locator("#sidebar").evaluate(el=>el.classList.contains("open")),viewport.width+"px "+entry.role+" More must open sidebar");
          assert.equal(await page.locator("#nevSidebarScrim").evaluate(el=>el.hidden),false,viewport.width+"px "+entry.role+" drawer scrim must appear");
          await page.keyboard.press("Escape");
          assert.equal(await page.locator("#sidebar").evaluate(el=>el.classList.contains("open")),false,viewport.width+"px "+entry.role+" Escape must close sidebar");

          await mobileNav.locator('[data-action="more"]').click();
          await page.locator('#sidebarMenu .menu-item[data-page="settings"]').click();
          assert.equal(await page.locator(".page.active").getAttribute("id"),"page-settings",viewport.width+"px "+entry.role+" secondary menu must navigate");
          assert.equal(await mobileNav.locator('[data-action="more"]').getAttribute("aria-current"),"page",viewport.width+"px "+entry.role+" More must be active on secondary pages");
          assert.equal(await page.locator("#sidebar").evaluate(el=>el.classList.contains("open")),false,viewport.width+"px "+entry.role+" navigation must close the drawer");
        }

        await mobileNav.locator('[data-page="'+entry.direct+'"]').click();
        assert.equal(await page.locator(".page.active").getAttribute("id"),"page-"+entry.direct,viewport.width+"px "+entry.role+" primary route must navigate");
        assert.equal(await mobileNav.locator('[data-page="'+entry.direct+'"]').getAttribute("aria-current"),"page");

        const notifToggle=page.locator("#nevNotifToggle");
        assert.equal(await notifToggle.count(),1,viewport.width+"px "+entry.role+" notification bell should mount");
        await notifToggle.click();
        assert.equal(await page.locator("#nevNotifPanel").evaluate(el=>el.hidden),false,viewport.width+"px "+entry.role+" notification panel should open");
        await notifToggle.click();
        assert.equal(await page.locator("#nevNotifPanel").evaluate(el=>el.hidden),true,viewport.width+"px "+entry.role+" notification panel should close");
      }else{
        assert.equal(navState.hidden,true,viewport.width+"px "+entry.role+" bottom nav must be hidden on desktop");
        assert.equal(await page.locator("#sidebar").evaluate(el=>getComputedStyle(el).position),"fixed",viewport.width+"px "+entry.role+" desktop sidebar must remain fixed");
        assert.equal(await page.locator("#sidebar").evaluate(el=>el.getBoundingClientRect().width),260,viewport.width+"px "+entry.role+" desktop sidebar width mismatch");
        await page.locator('#sidebarMenu .menu-item[data-page="'+entry.secondary+'"]').click();
        assert.equal(await page.locator(".page.active").getAttribute("id"),"page-"+entry.secondary,viewport.width+"px "+entry.role+" desktop sidebar route must navigate");
      }

      const beforeForbidden=await page.locator(".page.active").getAttribute("id");
      await page.evaluate(pageId=>showPage(pageId),entry.forbidden);
      assert.equal(await page.locator(".page.active").getAttribute("id"),beforeForbidden,viewport.width+"px "+entry.role+" must reject a route belonging to another role");
      await page.evaluate(()=>showPage("settings"));
      assert.equal(
        await page.locator("#hrdDatabaseBackupCard").evaluate(el=>el.classList.contains("hidden")),
        entry.role!=="HRD",
        viewport.width+"px database backup controls must only be visible to HRD"
      );
      if(entry.role==="HRD"&&viewport.width===390){
        const sqlDownload=page.waitForEvent("download");
        await page.locator("#downloadSqlBackupBtn").click();
        assert.equal((await sqlDownload).suggestedFilename(),"nev-absenku-backup-qa.sql.gz",
          "HRD SQL backup button should download the complete database archive");

        await page.evaluate(()=>{
          window.ensureNevXlsx=async()=>{};
          window.XLSX={
            utils:{
              book_new:()=>({}),
              aoa_to_sheet:rows=>({rows}),
              json_to_sheet:rows=>({rows}),
              book_append_sheet:()=>{}
            },
            write:()=>new Uint8Array([0x50,0x4b,0x03,0x04])
          };
        });
        const excelDownload=page.waitForEvent("download");
        await page.locator("#downloadExcelBackupBtn").click();
        assert.match((await excelDownload).suggestedFilename(),/\.xlsx$/,
          "HRD snapshot button should generate a readable Excel workbook");
      }

      // Exercise a real modal and verify it remains above the mobile bottom bar.
      await page.locator("#registerModal").evaluate(el=>el.classList.add("show"));
      const modalState=await page.locator("#registerModal").evaluate(el=>({z:Number(getComputedStyle(el).zIndex),rect:(()=>{const r=el.getBoundingClientRect();return{x:r.x,right:r.right,width:r.width}})()}));
      assert.ok(modalState.rect.x>=-1&&modalState.rect.right<=viewport.width+1,viewport.width+"px "+entry.role+" modal must fit viewport");
      if(isMobile) assert.ok(modalState.z>900,viewport.width+"px "+entry.role+" modal must layer above bottom navigation");
      await page.locator("#registerModal").evaluate(el=>el.classList.remove("show"));

      // Ensure page-level overflow is absent; wide tables are allowed to scroll inside .table-wrapper.
      const overflow=await page.evaluate(()=>({
        viewport:window.innerWidth,
        document:document.documentElement.scrollWidth,
        body:document.body.scrollWidth,
        wrappers:[...document.querySelectorAll(".table-wrapper")].filter(el=>el.clientWidth>0).map(el=>({client:el.clientWidth,scroll:el.scrollWidth}))
      }));
      assert.ok(overflow.document<=viewport.width+1,viewport.width+"px "+entry.role+" document has horizontal overflow: "+JSON.stringify(overflow));
      assert.ok(overflow.body<=viewport.width+1,viewport.width+"px "+entry.role+" body has horizontal overflow: "+JSON.stringify(overflow));

      // Check native form controls and the active page stay within the viewport.
      const controlOverflow=await page.evaluate(()=>[...document.querySelectorAll(".page.active input,.page.active select,.page.active textarea,.page.active button")].filter(el=>{
        if(!el.getClientRects().length)return false;
        const r=el.getBoundingClientRect();return r.left < -1 || r.right > innerWidth+1;
      }).map(el=>({tag:el.tagName,id:el.id,className:el.className})));
      assert.deepEqual(controlOverflow,[],viewport.width+"px "+entry.role+" has controls outside viewport");

      if(entry.role==="STAF"){
        await page.evaluate(()=>{
          showPage("staf-dashboard");
          showAttendanceSuccessModal(
            {activity:"Rapat QA"},
            {checkIn:"2026-12-04T01:08:00.000Z"}
          );
        });
        const successDialog=page.locator("#attendanceSuccessModal");
        await successDialog.waitFor({state:"visible"});
        assert.equal(await successDialog.locator("#attendanceSuccessTitle").textContent(),"Presensi Berhasil");
        assert.equal(await successDialog.locator("#attendanceSuccessActivity").textContent(),"Rapat QA");
        assert.match(await successDialog.locator("#attendanceSuccessDate").textContent(),/WIB/);
        await successDialog.locator("#attendanceSuccessDone").click();
        assert.equal(await page.locator("#attendanceSuccessModal").count(),0,
          viewport.width+"px success dialog should close after tapping Selesai");

        await page.evaluate(()=>showPage("staf-calendar"));
        assert.equal(await page.locator(".page.active").getAttribute("id"),"page-staf-calendar");
        await page.evaluate(()=>showPage("staf-scan"));
        assert.equal(await page.locator(".page.active").getAttribute("id"),"page-staf-scan");
        assert.ok(await page.locator("#reader").count()>0,"STAF scan page should retain QR reader container");
      }

      assert.equal(await page.locator('#sidebarMenu .menu-item[data-page="documents"]:not(:disabled)').count(),1,entry.role+" should retain its active Pusat Dokumen route");

      // Logout must remove private navigation; the next role gets a fresh menu.
      await page.evaluate(()=>logout());
      assert.equal(await page.locator("#app").evaluate(el=>el.classList.contains("hidden")),true,viewport.width+"px "+entry.role+" logout must hide application");
      assert.equal(await mobileNav.evaluate(el=>el.hidden),true,viewport.width+"px "+entry.role+" logout must hide navigation");
      assert.equal(await page.locator("#loginScreen").evaluate(el=>el.classList.contains("hidden")),false,viewport.width+"px "+entry.role+" logout must return to login");
    }

    assert.deepEqual(pageErrors,[],viewport.width+"px JavaScript errors: "+pageErrors.join(" | "));
    results.push({viewport:viewport.width+"x"+viewport.height,roles:roles.length,status:"passed"});
    await context.close();
  }

  // Regression: restore an authenticated STAF session while cloud getAll is slow.
  // Dashboard fields must hydrate from local defaults/cache before that request returns.
  {
    const restoreContext=await browser.newContext({viewport:{width:390,height:844}});
    const restorePage=await restoreContext.newPage();
    const restoreUser={id:"RESTORE-QA-STAF",username:"qa-restore",name:"Restored Staff QA",role:"STAF",division:"Networking"};
    await restorePage.addInitScript(({user})=>{
      localStorage.setItem("nev_auth_token","QA-RESTORE-SESSION");
      localStorage.setItem("nev_current_user",JSON.stringify(user));
    },{user:restoreUser});
    await restorePage.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin===baseUrl && url.pathname!=="/api")return route.continue();
      if(url.origin===baseUrl && url.pathname==="/api"){
        const request=route.request();
        if(request.method()==="GET"){
          return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({ok:true,version:"restore-qa"})});
        }
        let payload={};try{payload=JSON.parse(request.postData()||"{}")}catch(e){}
        if(payload.action==="getAll"){
          await new Promise(resolve=>setTimeout(resolve,7000));
          return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({
            ok:true,version:"restore-qa",users:[restoreUser],sessions:[],attendance:[],permits:[],warnings:[],
            settings:{officeLat:null,officeLng:null,radius:100,geofenceEnabled:false}
          })});
        }
        return route.fulfill({status:200,contentType:"application/json",headers:{"Access-Control-Allow-Origin":"*"},body:JSON.stringify({ok:true})});
      }
      return route.abort();
    });
    await restorePage.goto(baseUrl+"/index.html",{waitUntil:"domcontentloaded"});
    await restorePage.waitForFunction(()=>!document.getElementById("app")?.classList.contains("hidden"),{timeout:10000});
    await restorePage.waitForFunction(()=>{
      const date=document.getElementById("staffMobileDate")?.textContent||"";
      const schedule=document.getElementById("staffTodaySchedule")?.textContent||"";
      const name=document.getElementById("staffMobileName")?.textContent||"";
      return date!=="Memuat tanggal…" && !!date && !schedule.includes("Memuat jadwal") &&
        !!name && name!=="Staf";
    },{timeout:4000});
    assert.notEqual(await restorePage.locator("#staffMobileDate").textContent(),"Memuat tanggal…",
      "Restored STAF session must render date before cloud getAll completes");
    assert.doesNotMatch(await restorePage.locator("#staffTodaySchedule").textContent(),/Memuat jadwal/,
      "Restored STAF session must replace schedule placeholder before cloud getAll completes");
    assert.equal(await restorePage.locator("#staffMobileName").textContent(),"Restored",
      "Restored STAF name must be rendered from the saved session");
    await restoreContext.close();
    results.push({viewport:"390x844-restore",roles:1,status:"passed"});
  }
}finally{
  if(browser) await browser.close();
  await new Promise(resolveClose=>server.close(resolveClose));
}

console.log("Responsive browser tests passed: "+JSON.stringify(results));
