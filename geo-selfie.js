/* =========================================================
   NEV ABSENKU — Tambahan: Lokasi Kantor (Geofencing) & Selfie
   -----------------------------------------------------------
   File terpisah dari kode utama (index lama tetap sama).
   Fitur yang ditambahkan mengikuti referensi "Presensi Pro v1":
     1. HRD mengatur titik lokasi kantor + radius toleransi lewat peta.
     2. Saat STAF absen, sistem memverifikasi jarak lokasi HP staf
        terhadap titik kantor (geofencing).
     3. STAF wajib mengambil foto selfie sebagai bukti kehadiran
        sebelum absensi benar-benar disimpan.
   Membutuhkan: Leaflet.js (peta), serta variabel/fungsi dari
   index.html (DB, load, save, toast, escapeHTML, currentUser,
   formatTime, finalizeAttendance, stopScanner, renderAll, dll).
========================================================= */


/* =========================================================
LOADER LEAFLET + TILE PETA
-----------------------------------------------------------
Sebelumnya ensureLeaflet() & featureLoadError() dipanggil tetapi
tidak pernah didefinisikan, sehingga peta tidak pernah dibuat.
Di sini keduanya dibuat, lengkap dengan CDN cadangan (jika unpkg
diblokir) dan tile cadangan (jika tile OpenStreetMap ditolak).
========================================================= */

let leafletPromise = null;

const LEAFLET_JS_INTEGRITY = "sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH";
const LEAFLET_CSS_INTEGRITY = "sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H";

function loadExternalScript(src, integrity){
    return new Promise((resolve, reject)=>{
        const el = document.createElement("script");
        el.src = src;
        el.async = true;
        if(integrity){
            el.integrity = integrity;
            el.crossOrigin = "anonymous";
        }
        el.onload = ()=> resolve();
        el.onerror = ()=>{ el.remove(); reject(new Error("Gagal memuat " + src)); };
        document.head.appendChild(el);
    });
}

function loadExternalCss(href, integrity){
    return new Promise(resolve=>{
        const el = document.createElement("link");
        el.rel = "stylesheet";
        el.href = href;
        if(integrity){
            el.integrity = integrity;
            el.crossOrigin = "anonymous";
        }
        el.onload = ()=> resolve(true);
        el.onerror = ()=>{ el.remove(); resolve(false); };
        document.head.appendChild(el);
    });
}

function leafletCssApplied(){
    // Jika leaflet.css termuat, .leaflet-container memiliki overflow hidden.
    const probe = document.createElement("div");
    probe.className = "leaflet-container";
    probe.style.cssText = "position:absolute;left:-9999px;width:1px;height:1px;";
    document.body.appendChild(probe);
    const ok = getComputedStyle(probe).overflow === "hidden";
    probe.remove();
    return ok;
}

function ensureLeaflet(){
    if(window.L && L.map){
        return leafletCssApplied()
            ? Promise.resolve(L)
            : loadExternalCss("https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css", LEAFLET_CSS_INTEGRITY).then(()=> L);
    }
    if(leafletPromise) return leafletPromise;

    const sources = [
        "https://unpkg.com/leaflet@1.9.4/dist/",
        "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/",
        "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/"
    ];

    leafletPromise = (async()=>{
        for(const base of sources){
            try{
                await loadExternalScript(base + "leaflet.js", LEAFLET_JS_INTEGRITY);
                if(window.L && L.map){
                    if(!leafletCssApplied()) await loadExternalCss(base + "leaflet.css", LEAFLET_CSS_INTEGRITY);
                    return L;
                }
            }catch(e){ console.warn("Leaflet dari", base, "gagal:", e); }
        }
        leafletPromise = null;
        throw new Error("Library peta (Leaflet) tidak dapat dimuat. Periksa koneksi internet.");
    })();

    return leafletPromise;
}

function featureLoadError(featureName, err){
    console.error(featureName + " gagal dimuat:", err);
    toast(featureName + " gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.", "error");
}

// Tile OpenStreetMap kadang ditolak (misalnya halaman dibuka dari file:// tanpa Referer).
// Setelah beberapa tile gagal, otomatis pindah ke tile cadangan CARTO.
function addBaseTiles(map){
    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        referrerPolicy: "origin",
        attribution: "&copy; OpenStreetMap contributors"
    });
    const carto = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
        maxZoom: 19,
        subdomains: "abcd",
        attribution: "&copy; OpenStreetMap contributors &copy; CARTO"
    });

    let errors = 0, switched = false;
    osm.on("tileerror", ()=>{
        errors++;
        if(errors >= 3 && !switched){
            switched = true;
            map.removeLayer(osm);
            carto.addTo(map);
        }
    });
    osm.addTo(map);
    return osm;
}


let officeMapInstance = null;
let officeMarker = null;
let officeCircle = null;

let selfieStream = null;
let pendingAttendance = null; // {session, token, location, locationOk, photo}


/* =========================================================
SETTINGS (lokasi kantor & radius)
========================================================= */

function getSettings(){
    return load(DB.settings, { officeLat:null, officeLng:null, radius:100, geofenceEnabled:false });
}

function saveOfficeSettings(partial){
    const current = getSettings();
    const merged = { ...current, ...partial };
    save(DB.settings, merged);
    return merged;
}


/* =========================================================
LOKASI & RADIUS KHUSUS PER KEGIATAN (HRD "Buat QR Absensi" &
KOOR KP "Buat QR Ngoprek")
-----------------------------------------------------------
Selain pengaturan Lokasi & Radius Kantor yang berlaku global
(hanya bisa diatur HRD), HRD maupun Koor KP kini juga bisa
menentukan titik lokasi & radius KHUSUS untuk satu kegiatan/QR
tertentu, untuk memperketat absensi kegiatan tersebut. Jika
diaktifkan, titik & radius inilah yang dipakai saat validasi
lokasi STAF (lihat checkGeofence()), menggantikan pengaturan
kantor untuk kegiatan itu saja.
========================================================= */

const sessionGeoPickers = {}; // { hrd:{map,marker,circle}, koor:{map,marker,circle} }

async function toggleSessionGeofence(role){
    const checkbox = document.getElementById(`${role}GeoEnabled`);
    const section = document.getElementById(`${role}GeoSection`);
    if(!checkbox || !section) return;

    section.classList.toggle("hidden", !checkbox.checked);
    if(checkbox.checked) await initSessionGeoPicker(role);
}

async function initSessionGeoPicker(role){
    const mapEl = document.getElementById(`${role}GeoMap`);
    if(!mapEl) return;
    try{ await ensureLeaflet(); }catch(err){ featureLoadError("Peta",err); return; }

    if(sessionGeoPickers[role]){
        // Peta sudah pernah dibuat, cukup perbaiki ukurannya (habis disembunyikan lalu ditampilkan lagi).
        setTimeout(()=> sessionGeoPickers[role].map.invalidateSize(), 100);
        return;
    }

    const defaultLat=-6.200000, defaultLng=106.816666;
    const map = L.map(mapEl).setView([defaultLat, defaultLng], 5);

    addBaseTiles(map);

    const icon = L.divIcon({
        className: "",
        html: "<div class=\"office-marker-icon\">📍</div>",
        iconSize: [30,30],
        iconAnchor: [15,28]
    });

    const radiusInput = document.getElementById(`${role}GeoRadius`);
    const marker = L.marker([defaultLat, defaultLng], { draggable:true, icon }).addTo(map);
    const circle = L.circle([defaultLat, defaultLng], {
        radius: parseFloat(radiusInput.value) || 100,
        color: "#e50914",
        fillColor: "#e50914",
        fillOpacity: 0.15
    }).addTo(map);

    function setPoint(lat,lng){
        marker.setLatLng([lat,lng]);
        circle.setLatLng([lat,lng]);
        document.getElementById(`${role}GeoLat`).value = lat.toFixed(6);
        document.getElementById(`${role}GeoLng`).value = lng.toFixed(6);
    }

    marker.on("drag", e=>{
        const pos = e.target.getLatLng();
        setPoint(pos.lat, pos.lng);
    });

    map.on("click", e=> setPoint(e.latlng.lat, e.latlng.lng));

    sessionGeoPickers[role] = { map, marker, circle };
    setTimeout(()=> map.invalidateSize(), 150);
}

function updateSessionRadiusPreview(role){
    const picker = sessionGeoPickers[role];
    if(!picker) return;
    const radius = parseFloat(document.getElementById(`${role}GeoRadius`).value) || 0;
    picker.circle.setRadius(radius);
}

function useMyLocationForSession(role){
    if(!navigator.geolocation){
        toast("Perangkat/browser ini tidak mendukung geolokasi.", "error");
        return;
    }
    toast("Mengambil lokasi Anda saat ini...", "success");
    navigator.geolocation.getCurrentPosition(
        pos=>{
            const { latitude, longitude } = pos.coords;
            document.getElementById(`${role}GeoLat`).value = latitude.toFixed(6);
            document.getElementById(`${role}GeoLng`).value = longitude.toFixed(6);

            const picker = sessionGeoPickers[role];
            if(picker){
                picker.marker.setLatLng([latitude, longitude]);
                picker.circle.setLatLng([latitude, longitude]);
                picker.map.setView([latitude, longitude], 17);
            }
            toast("Lokasi saat ini digunakan untuk kegiatan ini.", "success");
        },
        ()=> toast("Gagal mengambil lokasi. Pastikan izin lokasi diaktifkan.", "error"),
        { enableHighAccuracy:true, timeout:10000 }
    );
}

function resetSessionGeoForm(role){
    const checkbox = document.getElementById(`${role}GeoEnabled`);
    const section = document.getElementById(`${role}GeoSection`);
    const lat = document.getElementById(`${role}GeoLat`);
    const lng = document.getElementById(`${role}GeoLng`);
    const radius = document.getElementById(`${role}GeoRadius`);

    if(checkbox) checkbox.checked = false;
    if(section) section.classList.add("hidden");
    if(lat) lat.value = "-";
    if(lng) lng.value = "-";
    if(radius) radius.value = 100;

    const picker = sessionGeoPickers[role];
    if(picker){
        picker.marker.setLatLng([-6.200000, 106.816666]);
        picker.circle.setLatLng([-6.200000, 106.816666]).setRadius(100);
        picker.map.setView([-6.200000, 106.816666], 5);
    }
}


/* =========================================================
PERHITUNGAN JARAK (Haversine)
========================================================= */

function haversineDistance(lat1, lng1, lat2, lng2){
    const R = 6371000; // radius bumi dalam meter
    const toRad = d => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat/2)**2 +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// Posisi GPS dapat dihangatkan sejak STAF membuka halaman scanner.
let attendanceLocationCache=null;
let attendanceLocationRequest=null;

function requestAttendanceLocation(options){
    const config=Object.assign({
        enableHighAccuracy:true,
        timeout:8000,
        maximumAge:5000
    },options||{});
    const cached=attendanceLocationCache;
    if(cached && cached.location && Date.now()-cached.timestamp<=config.maximumAge){
        return Promise.resolve(cached);
    }
    if(attendanceLocationRequest) return attendanceLocationRequest;
    if(!navigator.geolocation){
        return Promise.resolve({location:null,error:{code:0,message:"Geolocation tidak didukung."},timestamp:Date.now()});
    }

    attendanceLocationRequest=new Promise(resolve=>{
        navigator.geolocation.getCurrentPosition(
            pos=>{
                const result={
                    location:{lat:pos.coords.latitude,lng:pos.coords.longitude},
                    accuracy:Number(pos.coords.accuracy)||null,
                    timestamp:Number(pos.timestamp)||Date.now()
                };
                attendanceLocationCache=result;
                resolve(result);
            },
            error=>resolve({location:null,error,timestamp:Date.now()}),
            config
        );
    }).finally(()=>{attendanceLocationRequest=null;});
    return attendanceLocationRequest;
}

function warmAttendanceLocation(){
    return requestAttendanceLocation({
        enableHighAccuracy:true,
        timeout:8000,
        maximumAge:5000
    });
}

function getAttendanceGeofenceConfig(session){
    const settings=getSettings();
    if(session && session.meetingMode==="Online"){
        return {settings,target:null,source:"online"};
    }
    // Lokasi kegiatan selalu diprioritaskan dari geofence kantor.
    const sessionGeo=(session && session.geoEnabled && session.geoLat!=null && session.geoLng!=null)
        ?{lat:session.geoLat,lng:session.geoLng,radius:session.geoRadius||100}
        :null;
    const officeGeo=(settings.geofenceEnabled && settings.officeLat!=null && settings.officeLng!=null)
        ?{lat:settings.officeLat,lng:settings.officeLng,radius:settings.radius}
        :null;
    // QR Ngoprek milik Koor KP tidak boleh otomatis memakai geofence kantor HRD.
    // Jika Koor KP tidak mengaktifkan lokasi khusus, kegiatan ini bebas lokasi.
    const isKoorSession=session && session.creatorRole==="KOOR KP";
    const target=sessionGeo || (isKoorSession ? null : officeGeo);
    return {settings,target,source:sessionGeo?"session":(target?"office":"none")};
}

function isAttendanceGeofenceRequired(session){
    return !!getAttendanceGeofenceConfig(session).target;
}

async function checkGeofence(session){
    const {settings,target,source}=getAttendanceGeofenceConfig(session);
    const position=await requestAttendanceLocation({
        enableHighAccuracy:!!target,
        timeout:target?8000:5000,
        maximumAge:target?10000:30000
    });
    const location=position&&position.location||null;

    // Untuk pertemuan Online atau kegiatan QR Ngoprek milik KOOR KP tanpa lokasi khusus,
    // presensi diperbolehkan tanpa validasi radius kantor. Untuk sesi HRD On Site, geofence tetap wajib dikonfigurasi.
    if(!target){
        if(session && session.meetingMode==="Online"){
            return {
                enforced:false, ok:true, configurationMissing:false, location,
                distance:null, radius:null, source:"online"
            };
        }
        if(session && session.creatorRole==="KOOR KP"){
            return {
                enforced:false, ok:true, configurationMissing:false, location,
                distance:null, radius:null, source:"none"
            };
        }
        return {
            enforced:true, ok:false, configurationMissing:true, location,
            distance:null, radius:null, source:"none", error:new Error("Lokasi presensi belum dikonfigurasi HRD.")
        };
    }

    if(!location){
        return {
            enforced:true,
            ok:false,
            location:null,
            radius:target.radius,
            source,
            error:position&&position.error
        };
    }
    const distance=haversineDistance(location.lat,location.lng,target.lat,target.lng);
    return {enforced:true,ok:distance<=target.radius,distance,radius:target.radius,location,source};
}


/* =========================================================
PETA LOKASI KANTOR (HRD - halaman "Lokasi & Radius")
========================================================= */

async function initOfficeMap(){
    const mapEl = document.getElementById("officeMap");
    if(!mapEl) return;
    try{ await ensureLeaflet(); }catch(err){ featureLoadError("Peta",err); return; }

    const settings = getSettings();
    const defaultLat = settings.officeLat ?? -6.200000;
    const defaultLng = settings.officeLng ?? 106.816666;

    document.getElementById("geofenceEnabled").checked = !!settings.geofenceEnabled;
    document.getElementById("officeRadius").value = settings.radius || 100;
    document.getElementById("officeLat").value = settings.officeLat!=null ? settings.officeLat.toFixed(6) : "-";
    document.getElementById("officeLng").value = settings.officeLng!=null ? settings.officeLng.toFixed(6) : "-";

    if(officeMapInstance){
        // Peta sudah pernah dibuat sebelumnya, cukup refresh ukuran & posisi.
        setTimeout(()=> officeMapInstance.invalidateSize(), 100);
        officeMarker.setLatLng([defaultLat, defaultLng]);
        officeCircle.setLatLng([defaultLat, defaultLng]).setRadius(settings.radius || 100);
        officeMapInstance.setView([defaultLat, defaultLng], officeMapInstance.getZoom());
        return;
    }

    officeMapInstance = L.map("officeMap").setView([defaultLat, defaultLng], settings.officeLat!=null ? 17 : 5);

    addBaseTiles(officeMapInstance);

    const officeIcon = L.divIcon({
        className: "",
        html: "<div class=\"office-marker-icon\">🏢</div>",
        iconSize: [30,30],
        iconAnchor: [15,28]
    });

    officeMarker = L.marker([defaultLat, defaultLng], { draggable:true, icon: officeIcon }).addTo(officeMapInstance);
    officeCircle = L.circle([defaultLat, defaultLng], {
        radius: settings.radius || 100,
        color: "#e50914",
        fillColor: "#e50914",
        fillOpacity: 0.15
    }).addTo(officeMapInstance);

    officeMarker.on("drag", e=>{
        const pos = e.target.getLatLng();
        officeCircle.setLatLng(pos);
        document.getElementById("officeLat").value = pos.lat.toFixed(6);
        document.getElementById("officeLng").value = pos.lng.toFixed(6);
    });

    officeMapInstance.on("click", e=>{
        officeMarker.setLatLng(e.latlng);
        officeCircle.setLatLng(e.latlng);
        document.getElementById("officeLat").value = e.latlng.lat.toFixed(6);
        document.getElementById("officeLng").value = e.latlng.lng.toFixed(6);
    });

    setTimeout(()=> officeMapInstance.invalidateSize(), 150);
}

function updateOfficeRadiusPreview(){
    const radius = parseFloat(document.getElementById("officeRadius").value) || 0;
    if(officeCircle) officeCircle.setRadius(radius);
}

function toggleGeofenceEnabled(){
    const enabled = document.getElementById("geofenceEnabled").checked;
    const mapEl = document.getElementById("officeMap");
    if(mapEl) mapEl.style.opacity = enabled ? "1" : "0.55";
}

function useMyLocationAsOffice(){
    if(!navigator.geolocation){
        toast("Perangkat/browser ini tidak mendukung geolokasi.", "error");
        return;
    }
    toast("Mengambil lokasi Anda saat ini...", "success");
    navigator.geolocation.getCurrentPosition(
        pos=>{
            const { latitude, longitude } = pos.coords;
            if(officeMapInstance){
                officeMarker.setLatLng([latitude, longitude]);
                officeCircle.setLatLng([latitude, longitude]);
                officeMapInstance.setView([latitude, longitude], 17);
            }
            document.getElementById("officeLat").value = latitude.toFixed(6);
            document.getElementById("officeLng").value = longitude.toFixed(6);
            toast("Lokasi saat ini digunakan. Jangan lupa klik Simpan.", "success");
        },
        ()=> toast("Gagal mengambil lokasi. Pastikan izin lokasi diaktifkan.", "error"),
        { enableHighAccuracy:true, timeout:10000 }
    );
}

function saveOfficeLocation(){
    const latVal = document.getElementById("officeLat").value;
    const lngVal = document.getElementById("officeLng").value;
    const radius = parseFloat(document.getElementById("officeRadius").value) || 100;
    const enabled = document.getElementById("geofenceEnabled").checked;

    const lat = parseFloat(latVal);
    const lng = parseFloat(lngVal);

    if(enabled && (isNaN(lat) || isNaN(lng))){
        toast("Tentukan titik lokasi kantor di peta terlebih dahulu.", "error");
        return;
    }

    saveOfficeSettings({
        officeLat: isNaN(lat) ? null : lat,
        officeLng: isNaN(lng) ? null : lng,
        radius,
        geofenceEnabled: enabled
    });

    toast("Lokasi & radius kantor berhasil disimpan.", "success");
}


/* =========================================================
SELFIE + VERIFIKASI LOKASI SAAT ABSEN (STAF)
========================================================= */

function beginAttendanceCapture(session,token){
    const attempt={
        session,token,location:null,
        locationOk:isAttendanceGeofenceRequired(session)?null:true,
        photo:null,
        geofencePromise:null
    };
    pendingAttendance=attempt;

    const video=document.getElementById("selfieVideo");
    const preview=document.getElementById("selfiePreview");
    const statusEl=document.getElementById("selfieLocationStatus");
    document.getElementById("selfieCaptureBtn").classList.remove("hidden");
    document.getElementById("selfieRetakeBtn").classList.add("hidden");
    document.getElementById("selfieSubmitBtn").classList.add("hidden");
    preview.classList.add("hidden");
    video.classList.remove("hidden");

    statusEl.textContent="Memeriksa lokasi...";
    statusEl.style.background="#f7f7f7";
    statusEl.style.color="#555";
    document.getElementById("selfieModal").classList.add("show");

    // Check API connectivity without blocking camera startup.
    try{if(typeof CLOUD_API_URL==="string")fetch(cacheBust(CLOUD_API_URL+"?action=bootstrap"),{cache:"no-store"}).catch(()=>{});}catch(e){}

    // Camera and GPS start concurrently. Any session-specific geofence is already
    // known from the QR payload / resolveToken response.
    navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:false})
        .then(stream=>{
            if(pendingAttendance!==attempt){
                stream.getTracks().forEach(track=>track.stop());
                return;
            }
            selfieStream=stream;
            video.srcObject=stream;
        })
        .catch(()=>{
            if(pendingAttendance!==attempt)return;
            toast("Kamera tidak bisa diakses. Aktifkan izin kamera.","error");
            closeSelfieModal();
        });

    attempt.geofencePromise=checkGeofence(session);
    attempt.geofencePromise.then(result=>{
        if(pendingAttendance!==attempt)return;
        attempt.location=result.location;
        attempt.locationOk=result.ok;
        const originLabel=result.source==="session"?"kegiatan ini":"kantor";
        if(result.configurationMissing){
            statusEl.textContent="Lokasi presensi belum dikonfigurasi HRD. Absensi belum dapat dilakukan.";
            statusEl.style.background="#fee2e2";
            statusEl.style.color="#b91c1c";
        }else if(result.enforced){
            if(result.ok){
                statusEl.textContent=`Lokasi valid (±${Math.round(result.distance)} m dari titik ${originLabel}).`;
                statusEl.style.background="#dcfce7";
                statusEl.style.color="#15803d";
            }else if(result.distance!=null){
                statusEl.textContent=`Anda berada di luar radius ${originLabel} (±${Math.round(result.distance)} m, radius diizinkan ${result.radius} m). Absensi tidak dapat dikirim.`;
                statusEl.style.background="#fee2e2";
                statusEl.style.color="#b91c1c";
            }else{
                statusEl.textContent="Tidak dapat memastikan lokasi Anda. Aktifkan GPS/izin lokasi lalu coba lagi.";
                statusEl.style.background="#fee2e2";
                statusEl.style.color="#b91c1c";
            }
        }else{
            attempt.locationOk=true;
            if(result.source==="online"){
                statusEl.textContent="Pertemuan Online: validasi lokasi / Maps tidak diwajibkan.";
            }else{
                statusEl.textContent=result.location
                    ?"Lokasi tercatat (kegiatan Ngoprek tanpa geofence khusus)."
                    :"Lokasi tidak tersedia, namun kegiatan Ngoprek ini tidak mewajibkan geofence khusus.";
            }
            statusEl.style.background="#f7f7f7";
            statusEl.style.color="#555";
        }
    }).catch(error=>{
        if(pendingAttendance!==attempt)return;
        if(isAttendanceGeofenceRequired(session))attempt.locationOk=false;
        statusEl.textContent="Verifikasi lokasi gagal. Periksa izin GPS lalu coba lagi.";
        statusEl.style.background="#fee2e2";
        statusEl.style.color="#b91c1c";
        console.warn("Geofence check failed:",error);
    });
}

function captureSelfie(){
    const video = document.getElementById("selfieVideo");
    const canvas = document.getElementById("selfieCanvas");

    if(!video.videoWidth){
        toast("Kamera belum siap, tunggu sebentar lalu coba lagi.", "error");
        return;
    }

    // Perkecil ke lebar maks. 720 px: cukup jelas sebagai bukti, tapi ukurannya
    // jauh lebih kecil (puluhan KB) sehingga upload tidak gagal di jaringan HP yang lambat.
    const MAX_W = 480;
    const scale = Math.min(1, MAX_W / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    // Cermin gambar supaya hasil foto natural seperti yang dilihat di preview.
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.6);
    pendingAttendance.photo = dataUrl;

    document.getElementById("selfiePreview").src = dataUrl;
    document.getElementById("selfiePreview").classList.remove("hidden");
    video.classList.add("hidden");
    document.getElementById("selfieCaptureBtn").classList.add("hidden");
    document.getElementById("selfieRetakeBtn").classList.remove("hidden");
    document.getElementById("selfieSubmitBtn").classList.remove("hidden");
}

function retakeSelfie(){
    if(pendingAttendance) pendingAttendance.photo = null;
    document.getElementById("selfiePreview").classList.add("hidden");
    document.getElementById("selfieVideo").classList.remove("hidden");
    document.getElementById("selfieCaptureBtn").classList.remove("hidden");
    document.getElementById("selfieRetakeBtn").classList.add("hidden");
    document.getElementById("selfieSubmitBtn").classList.add("hidden");
}

async function submitAttendanceWithSelfie(){
    if(!pendingAttendance){
        closeSelfieModal();
        return;
    }
    const attempt=pendingAttendance;
    if(!attempt.photo){
        toast("Ambil selfie dulu.","error");
        return;
    }
    if(attempt.locationOk===false){
        toast("Di luar radius lokasi absensi atau lokasi tidak dapat diverifikasi.","error");
        return;
    }

    const submitBtn=document.getElementById("selfieSubmitBtn");
    const retakeBtn=document.getElementById("selfieRetakeBtn");
    if(submitBtn){submitBtn.disabled=true;submitBtn.innerHTML="<i class=\"fa-solid fa-spinner fa-spin\"></i> Memeriksa...";}
    if(retakeBtn)retakeBtn.disabled=true;

    let saved=false;
    try{
        // Wait only when geofence is enforced. GPS and selfie camera were already
        // started together; without geofence, location remains best-effort.
        if(attempt.locationOk===null && attempt.geofencePromise){
            if(submitBtn)submitBtn.innerHTML="<i class=\"fa-solid fa-spinner fa-spin\"></i> Memeriksa lokasi...";
            const locationResult=await attempt.geofencePromise;
            if(pendingAttendance!==attempt)return;
            attempt.location=locationResult.location;
            attempt.locationOk=locationResult.ok;
        }
        if(attempt.locationOk===false){
            toast("Lokasi belum valid. Aktifkan GPS dan pastikan berada di dalam radius presensi.","error");
            return;
        }

        if(submitBtn)submitBtn.innerHTML="<i class=\"fa-solid fa-spinner fa-spin\"></i> Menyimpan...";
        await finalizeAttendance(attempt.session,attempt.token,attempt.location,attempt.photo);
        saved=true;
    }catch(err){
        toast("Absensi belum tersimpan: "+(err && err.message ? err.message : "gagal menghubungi server"),"error");
    }finally{
        if(submitBtn && submitBtn.isConnected){submitBtn.disabled=false;submitBtn.innerHTML="<i class=\"fa-solid fa-check\"></i> Kirim Absensi";}
        if(retakeBtn && retakeBtn.isConnected)retakeBtn.disabled=false;
        if(saved && pendingAttendance===attempt)closeSelfieModal();
    }
}

function closeSelfieModal(){
    if(selfieStream){
        selfieStream.getTracks().forEach(t=>t.stop());
        selfieStream = null;
    }
    const video = document.getElementById("selfieVideo");
    if(video) video.srcObject = null;
    document.getElementById("selfieModal").classList.remove("show");
    pendingAttendance = null;
}
