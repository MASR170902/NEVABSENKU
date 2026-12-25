/* Pengaduan privat STAF <-> HRD (mendukung foto bukti opsional & unduh lampiran). */
(() => {
  const STATUS_CLASS = { Menunggu: "badge-inactive", Diproses: "badge-warning", Selesai: "badge-active", Ditolak: "badge-inactive" };
  let staffRecords = [];
  let hrdRecords = [];
  let activeDraftRequestId = null;
  let selectedPhotos = [];
  let hrdPage = 1;
  const photoUrls = new Map();
  const MAX_PHOTOS = 5;
  const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const notify = (msg, type) => typeof window.toast === "function" && window.toast(msg, type);
  const dataUrlBytes = dataUrl => {
    const b64 = String(dataUrl || "").split(",")[1] || "";
    return Math.floor((b64.length * 3) / 4);
  };
  const safeSlug = text => String(text || "bukti").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "bukti";

  function makeRequestId() {
    return window.crypto?.randomUUID ? `REQ-${window.crypto.randomUUID()}` : `REQ-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        return reject(new Error("Format foto harus JPG, PNG, atau WEBP."));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Foto gagal dibaca."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("File gambar tidak valid."));
        img.onload = () => {
          const maxDim = 1280;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL("image/jpeg", 0.8);
          if (dataUrlBytes(out) > 3 * 1024 * 1024) return reject(new Error("Ukuran foto melebihi 3 MiB."));
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderPhotoPreview() {
    const box = $("staffComplaintPhotoPreview");
    if (!box) return;
    box.innerHTML = selectedPhotos.map((src, idx) =>
      `<span class="achievement-thumb-wrap"><img src="${src}" class="achievement-thumb" alt="Pratinjau bukti ${idx + 1}"><button type="button" class="achievement-thumb-remove" data-rm-photo="${idx}" aria-label="Hapus foto ${idx + 1}">×</button></span>`
    ).join("");
    box.querySelectorAll("[data-rm-photo]").forEach(btn => btn.addEventListener("click", () => {
      selectedPhotos.splice(Number(btn.dataset.rmPhoto), 1);
      renderPhotoPreview();
    }));
  }

  async function previewComplaintPhotos(event) {
    const files = Array.from(event?.target?.files || []);
    if (!files.length) return;
    if (selectedPhotos.length + files.length > MAX_PHOTOS) {
      notify(`Maksimal ${MAX_PHOTOS} foto bukti dapat diunggah.`, "error");
      event.target.value = "";
      return;
    }
    try {
      for (const file of files) {
        const compressed = await compressImage(file);
        const total = selectedPhotos.reduce((sum, src) => sum + dataUrlBytes(src), 0) + dataUrlBytes(compressed);
        if (total > MAX_TOTAL_BYTES) {
          notify("Total ukuran foto bukti maksimal 10 MiB.", "error");
          break;
        }
        selectedPhotos.push(compressed);
      }
      renderPhotoPreview();
    } catch (error) {
      notify(error?.message || "Foto bukti gagal diproses.", "error");
    }
    event.target.value = "";
  }

  async function triggerPhotoDownload(ref, baseName) {
    try {
      let src = photoUrls.get(ref);
      if (!src && typeof window.getNevPhoto === "function") src = await window.getNevPhoto(ref);
      if (!src || !/^data:image\//i.test(src)) throw new Error("Foto belum tersedia untuk diunduh.");
      photoUrls.set(ref, src);
      if (typeof window.downloadDataUrlFile === "function") {
        window.downloadDataUrlFile(src, baseName);
      } else {
        const a = document.createElement("a");
        a.href = src;
        a.download = `${safeSlug(baseName)}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (error) {
      notify(`Gagal mengunduh foto: ${error?.message || error}`, "error");
    }
  }

  function renderPhotoGalleryHtml(item, emptyText = "") {
    const photos = Array.isArray(item.photos) ? item.photos : [];
    if (!photos.length) return emptyText;
    const base = `pengaduan-${safeSlug(item.subject)}`;
    return `<div class="achievement-gallery">${photos.map((photo, index) => `
      <div class="achievement-photo-item">
        <button type="button" class="achievement-photo-btn" data-lightbox-photo="${escapeHtml(photo)}" data-lightbox-title="${escapeHtml(item.subject || "Bukti Pengaduan")}" data-lightbox-sub="${escapeHtml(`${item.staffName || ""} • Foto ${index + 1}`)}" aria-label="Lihat foto bukti ${index + 1}">
          <img class="proof-thumb" data-proof-photo="${escapeHtml(photo)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Bukti pengaduan ${index + 1}">
        </button>
        <button type="button" class="btn btn-outline achievement-photo-dl" data-dl-photo="${escapeHtml(photo)}" data-dl-name="${escapeHtml(`${base}-${index + 1}`)}" title="Unduh foto ${index + 1}"><i class="fa-solid fa-download"></i> Unduh</button>
      </div>`).join("")}</div>`;
  }

  function bindPhotos(root) {
    if (!root) return;
    root.querySelectorAll("[data-proof-photo]").forEach(async img => {
      const ref = img.dataset.proofPhoto;
      if (!ref) return;
      if (photoUrls.has(ref)) {
        img.src = photoUrls.get(ref);
        return;
      }
      if (typeof window.getNevPhoto !== "function") return;
      try {
        const src = await window.getNevPhoto(ref);
        if (src) {
          photoUrls.set(ref, src);
          if (img.isConnected) img.src = src;
        } else if (img.isConnected) {
          img.alt = "Foto tidak tersedia";
        }
      } catch {
        if (img.isConnected) img.alt = "Foto gagal dimuat";
      }
    });
    root.querySelectorAll("[data-lightbox-photo]").forEach(btn => btn.addEventListener("click", () => {
      const ref = btn.dataset.lightboxPhoto;
      if (typeof window.showPhotoLightbox === "function") {
        window.showPhotoLightbox(btn.dataset.lightboxTitle || "Bukti Pengaduan", btn.dataset.lightboxSub || "", "", ref);
      }
    }));
    root.querySelectorAll("[data-dl-photo]").forEach(btn => btn.addEventListener("click", () => {
      triggerPhotoDownload(btn.dataset.dlPhoto, btn.dataset.dlName || "bukti-pengaduan");
    }));
  }

  const formatDate = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }).format(date);
  };
  const formatShortDate = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }).format(date);
  };

  function statusBadge(status) {
    const cls = STATUS_CLASS[status] || "badge-inactive";
    return `<span class="badge ${cls}">${escapeHtml(status || "Menunggu")}</span>`;
  }

  function renderStaffList() {
    const container = $("staffComplaintList");
    if (!container) return;
    if (!staffRecords.length) {
      container.innerHTML = '<div class="complaint-empty">Belum ada pengaduan yang Anda kirim.</div>';
      return;
    }
    container.innerHTML = staffRecords.map(item => `
      <article class="complaint-ticket">
        <div class="complaint-ticket-head">
          <div>
            <h4>${escapeHtml(item.subject)}</h4>
            <p class="complaint-meta">${escapeHtml(item.category || "Umum")} &bull; ${escapeHtml(formatDate(item.submittedAt))}</p>
          </div>
          ${statusBadge(item.status)}
        </div>
        <p class="complaint-body">${escapeHtml(item.message)}</p>
        ${renderPhotoGalleryHtml(item)}
        ${item.response ? `<div class="complaint-response"><strong>Tanggapan HRD${item.reviewedByName ? ` (${escapeHtml(item.reviewedByName)})` : ""}:</strong><p>${escapeHtml(item.response)}</p></div>` : ""}
      </article>`).join("");
    bindPhotos(container);
  }

  async function loadStaffComplaints() {
    const container = $("staffComplaintList");
    if (container) container.innerHTML = '<div class="complaint-empty">Memuat pengaduan…</div>';
    try {
      const result = await window.cloudPost("getComplaints", {}, 1);
      staffRecords = Array.isArray(result.records) ? result.records : [];
      staffRecords.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
      renderStaffList();
    } catch (error) {
      if (container) container.innerHTML = `<div class="complaint-empty error">${escapeHtml(error.message || "Gagal memuat pengaduan.")}</div>`;
    }
  }

  async function submitStaffComplaint(event) {
    if (event) event.preventDefault();
    const category = $("staffComplaintCategory")?.value?.trim();
    const subject = $("staffComplaintSubject")?.value?.trim();
    const message = $("staffComplaintMessage")?.value?.trim();
    const btn = $("staffComplaintSubmit");
    if (!category || !subject || !message || message.length < 10) {
      notify("Lengkapi kategori, judul, dan isi pengaduan (minimal 10 karakter).", "error");
      return;
    }
    activeDraftRequestId ||= makeRequestId();
    if (btn) btn.disabled = true;
    try {
      const result = await window.cloudPost("submitComplaint", {
        requestId: activeDraftRequestId, category, subject, message, photos: selectedPhotos
      }, 1);
      activeDraftRequestId = null;
      selectedPhotos = [];
      renderPhotoPreview();
      $("staffComplaintForm")?.reset();
      notify(result.duplicate ? "Pengaduan sudah tercatat." : "Pengaduan berhasil dikirim ke HRD.", "success");
      await loadStaffComplaints();
    } catch (error) {
      notify(`Gagal mengirim pengaduan: ${error.message || error}`, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function saveReview(complaintId, status, response, button, modalEl) {
    if (button) button.disabled = true;
    try {
      await window.cloudPost("reviewComplaint", { complaintId, status, response }, 1);
      notify("Tanggapan pengaduan disimpan.", "success");
      if (modalEl) modalEl.classList.remove("show");
      await loadHrdComplaints();
    } catch (error) {
      notify(`Gagal menyimpan tanggapan: ${error.message || error}`, "error");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function deleteComplaint(complaintId) {
    if (!confirm("Hapus pengaduan ini secara permanen?")) return;
    try {
      await window.cloudPost("deleteComplaint", { complaintId }, 1);
      notify("Pengaduan dihapus.", "success");
      await loadHrdComplaints();
    } catch (error) {
      notify(`Gagal menghapus pengaduan: ${error.message || error}`, "error");
    }
  }

  function getHrdRowLimit(total) {
    const sel = $("hrdComplaintLimit")?.value || "10";
    if (sel === "all") return Math.max(1, total);
    if (sel === "custom") {
      const n = parseInt($("hrdComplaintCustomLimit")?.value || "10", 10);
      return Number.isFinite(n) && n > 0 ? Math.min(500, n) : 10;
    }
    const n = parseInt(sel, 10);
    return Number.isFinite(n) && n > 0 ? n : 10;
  }

  function onHrdComplaintLimitChange() {
    const sel = $("hrdComplaintLimit")?.value || "10";
    const custom = $("hrdComplaintCustomLimit");
    if (custom) {
      custom.classList.toggle("hidden", sel !== "custom");
      if (sel === "custom" && !custom.value) custom.value = "15";
    }
    renderHrdComplaints(1);
  }

  async function loadHrdComplaints() {
    const container = $("hrdComplaintList");
    if (container) container.innerHTML = '<div class="complaint-empty">Memuat pengaduan staf…</div>';
    try {
      const result = await window.cloudPost("getComplaints", {}, 1);
      hrdRecords = Array.isArray(result.records) ? result.records : [];
      hrdRecords.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
      renderHrdComplaints(1);
    } catch (error) {
      if (container) container.innerHTML = `<div class="complaint-empty error">${escapeHtml(error.message || "Gagal memuat pengaduan.")}</div>`;
    }
  }

  const fieldCard = (label, value, extraCls = "", rawHtml = false) => {
    const empty = value === null || value === undefined || String(value).trim() === "";
    const content = rawHtml ? value : (empty ? "-" : escapeHtml(value));
    return `<div class="hrd-field${extraCls ? " " + extraCls : ""}"><span class="hrd-field-label">${escapeHtml(label)}</span><span class="hrd-field-value${empty && !rawHtml ? " is-muted" : ""}">${content}</span></div>`;
  };
  function renderModalAttachments(item) {
    const photos = Array.isArray(item.photos) ? item.photos : [];
    if (!photos.length) return `<div class="hrd-attach-empty">Tidak ada lampiran foto yang diunggah pelapor.</div>`;
    const base = `pengaduan-${safeSlug(item.subject)}`;
    return `<div class="hrd-attach-list">${photos.map((photo, index) =>
      `<div class="hrd-attach-item">` +
        `<button type="button" class="hrd-attach-thumb" data-lightbox-photo="${escapeHtml(photo)}" data-lightbox-title="${escapeHtml(item.subject || "Bukti Pengaduan")}" data-lightbox-sub="${escapeHtml(`${item.staffName || ""} • Foto ${index + 1}`)}" aria-label="Perbesar foto bukti ${index + 1}">` +
          `<img data-proof-photo="${escapeHtml(photo)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Bukti pengaduan ${index + 1}">` +
        `</button>` +
        `<div class="hrd-attach-info"><span class="hrd-attach-name">${escapeHtml(`Foto Bukti #${index + 1} (${base}-${index + 1})`)}</span><span class="hrd-attach-meta">Gambar Bukti Pengaduan • Klik pratinjau untuk memperbesar</span></div>` +
        `<div class="hrd-attach-actions"><button type="button" class="btn btn-outline" data-dl-photo="${escapeHtml(photo)}" data-dl-name="${escapeHtml(`${base}-${index + 1}`)}"><i class="fa-solid fa-download"></i> Unduh</button></div>` +
      `</div>`
    ).join("")}</div>`;
  }

  function openHrdComplaintModal(item) {
    let modal = $("hrdComplaintReviewModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "hrdComplaintReviewModal";
      modal.className = "modal";
      modal.innerHTML =
        '<div class="modal-box hrd-review-dialog" role="dialog" aria-modal="true" aria-labelledby="hrdCmpModalTitle">' +
          '<div class="modal-header"><div><h3 id="hrdCmpModalTitle">Tindak Lanjut Pengaduan</h3><p class="hrd-modal-subtitle">Informasi pelapor, detail pengaduan, lampiran, dan tanggapan HRD dipisahkan per bagian.</p></div><button type="button" class="modal-close" id="hrdComplaintModalClose" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button></div>' +
          '<div class="modal-body" id="hrdComplaintModalBody"></div>' +
          '<div class="modal-footer"><button type="button" class="btn btn-outline" id="hrdComplaintModalCancel">Tutup</button><button type="button" class="btn btn-primary" id="hrdComplaintModalSave"><i class="fa-solid fa-floppy-disk"></i> Simpan Tindak Lanjut</button></div>' +
        '</div>';
      document.body.appendChild(modal);
      const close = () => modal.classList.remove("show");
      $("hrdComplaintModalClose").addEventListener("click", close);
      $("hrdComplaintModalCancel").addEventListener("click", close);
      modal.addEventListener("click", e => { if (e.target === modal) close(); });
      document.addEventListener("keydown", e => { if (e.key === "Escape" && modal.classList.contains("show")) close(); });
    }
    const options = ["Menunggu", "Diproses", "Selesai", "Ditolak"]
      .map(opt => `<option value="${opt}"${item.status === opt ? " selected" : ""}>${opt}</option>`).join("");
    const photoCount = Array.isArray(item.photos) ? item.photos.length : 0;
    const bodyEl = $("hrdComplaintModalBody");
    bodyEl.innerHTML =
      `<section class="hrd-review-section">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">A</span> Informasi Pelapor</span>${statusBadge(item.status)}</div>` +
        `<div class="hrd-field-grid">` +
          fieldCard("Nama Staf", item.staffName) +
          fieldCard("NIM / Username", item.staffUsername) +
          fieldCard("Kelompok Peminatan / Divisi", item.division) +
          fieldCard("Kategori Pengaduan", item.category || "Umum") +
          fieldCard("Tanggal & Waktu Pengaduan", formatDate(item.submittedAt), "is-full") +
        `</div>` +
      `</section>` +
      `<section class="hrd-review-section">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">B</span> Detail Pengaduan</span></div>` +
        `<div class="hrd-field"><span class="hrd-field-label">Judul Pengaduan</span><div class="hrd-field-value">${escapeHtml(item.subject || "-")}</div></div>` +
        `<div class="hrd-field"><span class="hrd-field-label">Isi Pengaduan</span><div class="hrd-field-value is-text">${escapeHtml(item.message || "-")}</div></div>` +
      `</section>` +
      `<section class="hrd-review-section">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">C</span> Lampiran Pengaduan</span><span class="complaint-category">${photoCount} Lampiran</span></div>` +
        renderModalAttachments(item) +
      `</section>` +
      `<section class="hrd-review-section is-action">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">D</span> Tindak Lanjut HRD</span></div>` +
        `<div class="hrd-form-stack">` +
          `<label for="hrdComplaintModalStatus">Status Penanganan<select id="hrdComplaintModalStatus" class="form-control">${options}</select></label>` +
          `<label for="hrdComplaintModalResponse">Tanggapan / Respons HRD kepada Staf<textarea id="hrdComplaintModalResponse" class="form-control" maxlength="2000" rows="4" placeholder="Tulis tindak lanjut atau tanggapan HRD…">${escapeHtml(item.response || "")}</textarea></label>` +
        `</div>` +
        (item.reviewedAt ? `<div class="hrd-review-note"><i class="fa-regular fa-clock"></i><span>Terakhir ditanggapi oleh <strong>${escapeHtml(item.reviewedByName || "HRD")}</strong> pada ${escapeHtml(formatDate(item.reviewedAt))}.</span></div>` : "") +
      `</section>`;
    bindPhotos(bodyEl);
    const saveBtn = $("hrdComplaintModalSave");
    saveBtn.onclick = () => saveReview(item.id, $("hrdComplaintModalStatus").value, $("hrdComplaintModalResponse").value.trim(), saveBtn, modal);
    modal.classList.add("show");
    bodyEl.scrollTop = 0;
  }

  function renderHrdComplaints(pageArg) {
    const container = $("hrdComplaintList");
    if (!container) return;
    const filter = $("hrdComplaintFilter")?.value || "Semua";
    const items = filter === "Semua" ? hrdRecords : hrdRecords.filter(item => item.status === filter);
    if (!items.length) {
      container.innerHTML = '<div class="complaint-empty">Tidak ada pengaduan pada filter ini.</div>';
      return;
    }
    const perPage = getHrdRowLimit(items.length);
    const totalPages = Math.max(1, Math.ceil(items.length / perPage));
    hrdPage = Math.min(Math.max(1, pageArg || hrdPage || 1), totalPages);
    const startIdx = (hrdPage - 1) * perPage;
    const slice = items.slice(startIdx, startIdx + perPage);
    const endIdx = startIdx + slice.length;

    container.innerHTML =
      `<div class="complaint-table-meta"><span>Menampilkan <strong>${startIdx + 1}–${endIdx}</strong> dari <strong>${items.length}</strong> pengaduan</span><span>Halaman ${hrdPage} / ${totalPages}</span></div>` +
      `<div class="table-wrapper"><table class="data-table"><thead><tr><th>Tanggal</th><th>Pengirim</th><th>Kategori &amp; Judul</th><th>Bukti</th><th>Status</th><th>Aksi</th></tr></thead><tbody>` +
      slice.map(item => {
        const photos = Array.isArray(item.photos) ? item.photos : [];
        const firstPhoto = photos[0];
        const proofCell = photos.length
          ? `<div style="display:flex;align-items:center;gap:6px;"><button type="button" class="achievement-photo-btn" data-lightbox-photo="${escapeHtml(firstPhoto)}" data-lightbox-title="${escapeHtml(item.subject || "Bukti Pengaduan")}" data-lightbox-sub="${escapeHtml(`${item.staffName || ""} • Foto 1`)}" aria-label="Lihat foto bukti"><img class="proof-thumb" data-proof-photo="${escapeHtml(firstPhoto)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Bukti pengaduan"></button>${photos.length > 1 ? `<span class="badge">${photos.length} foto</span>` : ""}</div>`
          : '<span style="color:#999;">-</span>';
        return `
        <tr>
          <td style="white-space:nowrap;">${escapeHtml(formatShortDate(item.submittedAt))}</td>
          <td><strong>${escapeHtml(item.staffName)}</strong><div style="font-size:12px;color:#666;">${escapeHtml(item.staffUsername)} &bull; ${escapeHtml(item.division || "-")}</div></td>
          <td><div style="font-weight:700;">${escapeHtml(item.subject)}</div><div style="font-size:12px;color:#666;">${escapeHtml(item.category || "Umum")}${item.response ? " • Sudah ditanggapi" : ""}</div></td>
          <td>${proofCell}</td>
          <td>${statusBadge(item.status)}</td>
          <td><div class="row-actions"><button type="button" class="btn btn-outline btn-review-complaint" data-id="${escapeHtml(item.id)}"><i class="fa-solid fa-eye"></i> Tinjau</button><button type="button" class="btn btn-danger btn-delete-complaint" data-id="${escapeHtml(item.id)}" aria-label="Hapus pengaduan"><i class="fa-solid fa-trash"></i></button></div></td>
        </tr>`;
      }).join("") +
      `</tbody></table></div>` +
      (totalPages > 1 ? `<div class="complaint-pagination"><button type="button" class="btn btn-outline" id="hrdCmpPrev" ${hrdPage <= 1 ? "disabled" : ""}>&laquo; Sebelumnya</button><button type="button" class="btn btn-outline" id="hrdCmpNext" ${hrdPage >= totalPages ? "disabled" : ""}>Berikutnya &raquo;</button></div>` : "");

    bindPhotos(container);

    container.querySelectorAll(".btn-review-complaint").forEach(btn => btn.addEventListener("click", () => {
      const found = hrdRecords.find(x => x.id === btn.dataset.id);
      if (found) openHrdComplaintModal(found);
    }));
    container.querySelectorAll(".btn-delete-complaint").forEach(btn => btn.addEventListener("click", () => deleteComplaint(btn.dataset.id)));
    $("hrdCmpPrev")?.addEventListener("click", () => renderHrdComplaints(hrdPage - 1));
    $("hrdCmpNext")?.addEventListener("click", () => renderHrdComplaints(hrdPage + 1));
  }

  window.previewComplaintPhotos = previewComplaintPhotos;
  window.loadStaffComplaints = loadStaffComplaints;
  window.loadHrdComplaints = loadHrdComplaints;
  window.renderHrdComplaints = renderHrdComplaints;
  window.onHrdComplaintLimitChange = onHrdComplaintLimitChange;
  window.submitStaffComplaint = submitStaffComplaint;
})();
