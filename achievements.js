/* NEV Achievements STAF <-> HRD (foto & dokumen PDF dapat dilihat + diunduh, tabel HRD + batas baris). */
(() => {
  const STATUS_CLASS = { Menunggu: "badge-inactive", Disetujui: "badge-active", "Perlu Perbaikan": "badge-warning", Ditolak: "badge-inactive" };
  let staffRecords = [];
  let hrdRecords = [];
  let activeDraftRequestId = null;
  let selectedPhotos = [];
  let selectedDocument = null;
  let hrdPage = 1;
  const photoUrls = new Map();
  const MAX_PHOTOS = 5;
  const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
  const MAX_PDF_BYTES = 3 * 1024 * 1024;

  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const notify = (msg, type) => typeof window.toast === "function" && window.toast(msg, type);
  const dataUrlBytes = dataUrl => {
    const b64 = String(dataUrl || "").split(",")[1] || "";
    return Math.floor((b64.length * 3) / 4);
  };
  const safeSlug = text => String(text || "pencapaian").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "pencapaian";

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

  function readPdfFile(file) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve(null);
      if ((file.type && file.type !== "application/pdf") || !/\.pdf$/i.test(file.name)) {
        return reject(new Error("Dokumen harus berformat PDF."));
      }
      if (file.size > MAX_PDF_BYTES) {
        return reject(new Error("Ukuran dokumen PDF maksimal 3 MiB."));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Dokumen PDF gagal dibaca."));
      reader.onload = () => resolve({
        fileName: file.name,
        mimeType: "application/pdf",
        fileSize: file.size,
        base64: String(reader.result || "").split(",")[1] || ""
      });
      reader.readAsDataURL(file);
    });
  }

  function renderPhotoPreview() {
    const box = $("staffAchievementPhotoPreview");
    if (!box) return;
    box.innerHTML = selectedPhotos.map((src, idx) =>
      `<span class="achievement-thumb-wrap"><img src="${src}" class="achievement-thumb" alt="Pratinjau foto ${idx + 1}"><button type="button" class="achievement-thumb-remove" data-rm-photo="${idx}" aria-label="Hapus foto ${idx + 1}">×</button></span>`
    ).join("");
    box.querySelectorAll("[data-rm-photo]").forEach(btn => btn.addEventListener("click", () => {
      selectedPhotos.splice(Number(btn.dataset.rmPhoto), 1);
      renderPhotoPreview();
    }));
  }

  function renderDocumentPreview() {
    const box = $("staffAchievementDocPreview");
    if (!box) return;
    if (!selectedDocument) {
      box.innerHTML = "";
      return;
    }
    const kb = Math.max(1, Math.round((selectedDocument.fileSize || 0) / 1024));
    box.innerHTML = `<span class="achievement-doc-chip"><i class="fa-solid fa-file-pdf"></i> <span>${escapeHtml(selectedDocument.fileName)} (${kb} KB)</span><button type="button" class="achievement-doc-remove" id="staffAchievementDocRemove" aria-label="Hapus dokumen PDF">×</button></span>`;
    $("staffAchievementDocRemove")?.addEventListener("click", () => {
      selectedDocument = null;
      const input = $("staffAchievementDocument");
      if (input) input.value = "";
      renderDocumentPreview();
    });
  }

  async function previewAchievementPhotos(event) {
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
      notify(error?.message || "Foto gagal diproses.", "error");
    }
    event.target.value = "";
  }

  async function previewAchievementDocument(event) {
    const file = event?.target?.files?.[0] || null;
    if (!file) {
      selectedDocument = null;
      renderDocumentPreview();
      return;
    }
    try {
      selectedDocument = await readPdfFile(file);
      renderDocumentPreview();
    } catch (error) {
      selectedDocument = null;
      event.target.value = "";
      renderDocumentPreview();
      notify(error?.message || "Dokumen gagal diproses.", "error");
    }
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

  async function downloadAchievementDocument(achievementId, fallbackName = "sertifikat-pencapaian.pdf") {
    try {
      const result = await window.cloudPost("downloadAchievementDocument", { achievementId }, 1);
      if (!result?.base64) throw new Error("Dokumen tidak tersedia.");
      const bytes = Uint8Array.from(atob(result.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = result.fileName || fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      notify(`Gagal mengunduh dokumen: ${error?.message || error}`, "error");
    }
  }

  function renderAttachmentsHtml(item) {
    const photos = Array.isArray(item.photos) ? item.photos : [];
    const base = `pencapaian-${safeSlug(item.title)}`;
    const gallery = photos.length
      ? `<div class="achievement-gallery">${photos.map((photo, index) => `
          <div class="achievement-photo-item">
            <button type="button" class="achievement-photo-btn" data-lightbox-photo="${escapeHtml(photo)}" data-lightbox-title="${escapeHtml(item.title || "Bukti Pencapaian")}" data-lightbox-sub="${escapeHtml(`${item.staffName || ""} • Foto ${index + 1}`)}" aria-label="Lihat foto bukti ${index + 1}">
              <img class="proof-thumb" data-ach-photo="${escapeHtml(photo)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Bukti pencapaian ${index + 1}">
            </button>
            <button type="button" class="btn btn-outline achievement-photo-dl" data-dl-photo="${escapeHtml(photo)}" data-dl-name="${escapeHtml(`${base}-${index + 1}`)}" title="Unduh foto ${index + 1}"><i class="fa-solid fa-download"></i> Unduh</button>
          </div>`).join("")}</div>`
      : "";
    const docBtn = item.attachment?.mediaUrl
      ? `<div class="achievement-doc-actions"><button type="button" class="btn btn-outline btn-download-ach-doc" data-doc-id="${escapeHtml(item.id)}" data-doc-name="${escapeHtml(item.attachment.fileName || `${base}.pdf`)}"><i class="fa-solid fa-file-pdf"></i> Unduh Dokumen (${escapeHtml(item.attachment.fileName || "PDF")})</button></div>`
      : "";
    const linkHtml = item.evidenceUrl && /^https:\/\//i.test(item.evidenceUrl)
      ? `<div class="achievement-link-row"><i class="fa-solid fa-link"></i> <a href="${escapeHtml(item.evidenceUrl)}" target="_blank" rel="noopener noreferrer">Buka tautan bukti eksternal</a></div>`
      : "";
    return `${linkHtml}${docBtn}${gallery}`;
  }

  function bindInteractive(root) {
    if (!root) return;
    root.querySelectorAll("[data-ach-photo]").forEach(async img => {
      const ref = img.dataset.achPhoto;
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
      if (typeof window.showPhotoLightbox === "function") {
        window.showPhotoLightbox(btn.dataset.lightboxTitle || "Bukti Pencapaian", btn.dataset.lightboxSub || "", "", btn.dataset.lightboxPhoto);
      }
    }));
    root.querySelectorAll("[data-dl-photo]").forEach(btn => btn.addEventListener("click", () => {
      triggerPhotoDownload(btn.dataset.dlPhoto, btn.dataset.dlName || "bukti-pencapaian");
    }));
    root.querySelectorAll(".btn-download-ach-doc").forEach(btn => btn.addEventListener("click", () => {
      downloadAchievementDocument(btn.dataset.docId, btn.dataset.docName);
    }));
  }

  const statusBadge = status => `<span class="badge ${STATUS_CLASS[status] || "badge-inactive"}">${escapeHtml(status || "Menunggu")}</span>`;
  const formatDate = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || "-";
    return new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium" }).format(date);
  };

  function metaLine(item) {
    const parts = [item.category, item.level, formatDate(item.achievementDate || item.submittedAt)];
    if (item.role) parts.push(`Peran: ${item.role}`);
    if (item.organizer) parts.push(`Penyelenggara: ${item.organizer}`);
    return parts.filter(Boolean).map(escapeHtml).join(" &bull; ");
  }

  function renderStaffList() {
    const box = $("staffAchievementList");
    if (!box) return;
    if (!staffRecords.length) {
      box.innerHTML = '<div class="complaint-empty">Belum ada pencapaian yang Anda kirim.</div>';
      return;
    }
    box.innerHTML = staffRecords.map(item => `
      <article class="complaint-ticket">
        <div class="complaint-ticket-head">
          <div>
            <h4>${escapeHtml(item.title)}</h4>
            <p class="complaint-meta">${metaLine(item)}</p>
          </div>
          ${statusBadge(item.status)}
        </div>
        <p class="complaint-body">${escapeHtml(item.description)}</p>
        ${renderAttachmentsHtml(item)}
        ${item.response ? `<div class="complaint-response"><strong>Catatan HRD${item.reviewedByName ? ` (${escapeHtml(item.reviewedByName)})` : ""}:</strong><p>${escapeHtml(item.response)}</p></div>` : ""}
      </article>`).join("");
    bindInteractive(box);
  }

  async function loadStaffAchievements() {
    const box = $("staffAchievementList");
    if (box) box.innerHTML = '<div class="complaint-empty">Memuat pencapaian…</div>';
    try {
      const result = await window.cloudPost("getAchievements", {}, 1);
      staffRecords = Array.isArray(result.records) ? result.records : [];
      staffRecords.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
      renderStaffList();
    } catch (error) {
      if (box) box.innerHTML = `<div class="complaint-empty error">${escapeHtml(error.message || "Gagal memuat pencapaian.")}</div>`;
    }
  }

  async function submitStaffAchievement(event) {
    if (event) event.preventDefault();
    const category = $("staffAchievementCategory")?.value?.trim();
    const level = $("staffAchievementLevel")?.value?.trim();
    const title = $("staffAchievementTitle")?.value?.trim();
    const achievementDate = $("staffAchievementDate")?.value?.trim();
    const role = $("staffAchievementRole")?.value?.trim() || "";
    const organizer = $("staffAchievementOrganizer")?.value?.trim() || "";
    const evidenceUrl = $("staffAchievementEvidenceUrl")?.value?.trim() || "";
    const description = $("staffAchievementDescription")?.value?.trim();
    const btn = $("staffAchievementSubmit");
    if (!category || !level || !title || !achievementDate || !description || description.length < 10) {
      notify("Lengkapi kategori, tingkat, judul, tanggal, dan deskripsi (minimal 10 karakter).", "error");
      return;
    }
    if (evidenceUrl && !/^https:\/\//i.test(evidenceUrl)) {
      notify("Tautan bukti harus diawali https://", "error");
      return;
    }
    activeDraftRequestId ||= makeRequestId();
    if (btn) btn.disabled = true;
    try {
      const payload = {
        requestId: activeDraftRequestId, category, level, title, achievementDate,
        role, organizer, evidenceUrl, description, photos: selectedPhotos
      };
      if (selectedDocument?.base64) {
        payload.documentBase64 = selectedDocument.base64;
        payload.documentFileName = selectedDocument.fileName;
        payload.documentMimeType = selectedDocument.mimeType;
      }
      const result = await window.cloudPost("submitAchievement", payload, 1);
      activeDraftRequestId = null;
      selectedPhotos = [];
      selectedDocument = null;
      renderPhotoPreview();
      renderDocumentPreview();
      $("staffAchievementForm")?.reset();
      notify(result.duplicate ? "Pencapaian sudah tercatat." : "Pencapaian dikirim untuk verifikasi HRD.", "success");
      await loadStaffAchievements();
    } catch (error) {
      notify(`Gagal mengirim pencapaian: ${error.message || error}`, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function saveReview(achievementId, status, response, button, modalEl) {
    if (button) button.disabled = true;
    try {
      await window.cloudPost("reviewAchievement", { achievementId, status, response }, 1);
      notify("Verifikasi pencapaian disimpan.", "success");
      if (modalEl) modalEl.classList.remove("show");
      await loadHrdAchievements();
    } catch (error) {
      notify(`Gagal menyimpan verifikasi: ${error.message || error}`, "error");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function deleteAchievement(achievementId) {
    if (!confirm("Hapus pencapaian ini dan media yang tidak lagi digunakan?")) return;
    try {
      await window.cloudPost("deleteAchievement", { achievementId }, 1);
      notify("Pencapaian dihapus.", "success");
      await loadHrdAchievements();
    } catch (error) {
      notify(`Gagal menghapus pencapaian: ${error.message || error}`, "error");
    }
  }

  function getHrdRowLimit(total) {
    const sel = $("hrdAchievementLimit")?.value || "10";
    if (sel === "all") return Math.max(1, total);
    if (sel === "custom") {
      const n = parseInt($("hrdAchievementCustomLimit")?.value || "10", 10);
      return Number.isFinite(n) && n > 0 ? Math.min(500, n) : 10;
    }
    const n = parseInt(sel, 10);
    return Number.isFinite(n) && n > 0 ? n : 10;
  }

  function onHrdAchievementLimitChange() {
    const sel = $("hrdAchievementLimit")?.value || "10";
    const custom = $("hrdAchievementCustomLimit");
    if (custom) {
      custom.classList.toggle("hidden", sel !== "custom");
      if (sel === "custom" && !custom.value) custom.value = "15";
    }
    renderHrdAchievements(1);
  }

  async function loadHrdAchievements() {
    const box = $("hrdAchievementList");
    if (box) box.innerHTML = '<div class="complaint-empty">Memuat pengajuan pencapaian…</div>';
    try {
      const result = await window.cloudPost("getAchievements", {}, 1);
      hrdRecords = Array.isArray(result.records) ? result.records : [];
      hrdRecords.sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
      renderHrdAchievements(1);
    } catch (error) {
      if (box) box.innerHTML = `<div class="complaint-empty error">${escapeHtml(error.message || "Gagal memuat pencapaian.")}</div>`;
    }
  }

  const formatDateTime = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || "-";
    return new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }).format(date);
  };
  const fieldCard = (label, value, extraCls = "", rawHtml = false) => {
    const empty = value === null || value === undefined || String(value).trim() === "";
    const content = rawHtml ? value : (empty ? "-" : escapeHtml(value));
    return `<div class="hrd-field${extraCls ? " " + extraCls : ""}"><span class="hrd-field-label">${escapeHtml(label)}</span><span class="hrd-field-value${empty && !rawHtml ? " is-muted" : ""}">${content}</span></div>`;
  };
  function renderModalAttachments(item) {
    const base = `pencapaian-${safeSlug(item.title)}`;
    const photos = Array.isArray(item.photos) ? item.photos : [];
    const rows = [];
    photos.forEach((photo, index) => {
      const fileLabel = `Foto Bukti #${index + 1} (${base}-${index + 1})`;
      rows.push(
        `<div class="hrd-attach-item">` +
          `<button type="button" class="hrd-attach-thumb" data-lightbox-photo="${escapeHtml(photo)}" data-lightbox-title="${escapeHtml(item.title || "Bukti Pencapaian")}" data-lightbox-sub="${escapeHtml(`${item.staffName || ""} • Foto ${index + 1}`)}" aria-label="Perbesar foto bukti ${index + 1}">` +
            `<img data-ach-photo="${escapeHtml(photo)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Bukti pencapaian ${index + 1}">` +
          `</button>` +
          `<div class="hrd-attach-info"><span class="hrd-attach-name">${escapeHtml(fileLabel)}</span><span class="hrd-attach-meta">Gambar Bukti • Klik pratinjau untuk memperbesar</span></div>` +
          `<div class="hrd-attach-actions"><button type="button" class="btn btn-outline" data-dl-photo="${escapeHtml(photo)}" data-dl-name="${escapeHtml(`${base}-${index + 1}`)}"><i class="fa-solid fa-download"></i> Unduh</button></div>` +
        `</div>`
      );
    });
    if (item.attachment?.mediaUrl) {
      const kb = item.attachment.fileSize ? `${Math.max(1, Math.round(item.attachment.fileSize / 1024))} KB` : "PDF";
      const fileName = item.attachment.fileName || `${base}.pdf`;
      rows.push(
        `<div class="hrd-attach-item">` +
          `<div class="hrd-attach-thumb is-pdf" aria-hidden="true"><i class="fa-solid fa-file-pdf"></i></div>` +
          `<div class="hrd-attach-info"><span class="hrd-attach-name">${escapeHtml(fileName)}</span><span class="hrd-attach-meta">Dokumen Sertifikat / Piagam • ${escapeHtml(kb)}</span></div>` +
          `<div class="hrd-attach-actions"><button type="button" class="btn btn-outline btn-download-ach-doc" data-doc-id="${escapeHtml(item.id)}" data-doc-name="${escapeHtml(fileName)}"><i class="fa-solid fa-download"></i> Unduh PDF</button></div>` +
        `</div>`
      );
    }
    if (item.evidenceUrl && /^https:\/\//i.test(item.evidenceUrl)) {
      rows.push(
        `<div class="hrd-attach-item">` +
          `<div class="hrd-attach-thumb is-link" aria-hidden="true"><i class="fa-solid fa-link"></i></div>` +
          `<div class="hrd-attach-info"><span class="hrd-attach-name">${escapeHtml(item.evidenceUrl)}</span><span class="hrd-attach-meta">Tautan Bukti Eksternal (HTTPS)</span></div>` +
          `<div class="hrd-attach-actions"><a class="btn btn-outline" href="${escapeHtml(item.evidenceUrl)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square"></i> Buka</a></div>` +
        `</div>`
      );
    }
    return rows.length
      ? `<div class="hrd-attach-list">${rows.join("")}</div>`
      : `<div class="hrd-attach-empty">Tidak ada lampiran foto, dokumen, atau tautan yang diunggah staf.</div>`;
  }

  function openHrdAchievementModal(item) {
    let modal = $("hrdAchievementReviewModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "hrdAchievementReviewModal";
      modal.className = "modal";
      modal.innerHTML =
        '<div class="modal-box hrd-review-dialog" role="dialog" aria-modal="true" aria-labelledby="hrdAchModalTitle">' +
          '<div class="modal-header"><div><h3 id="hrdAchModalTitle">Verifikasi NEV Achievements</h3><p class="hrd-modal-subtitle">Periksa seluruh detail pengajuan, deskripsi, dan lampiran staf sebelum memverifikasi.</p></div><button type="button" class="modal-close" id="hrdAchModalClose" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button></div>' +
          '<div class="modal-body" id="hrdAchModalBody"></div>' +
          '<div class="modal-footer"><button type="button" class="btn btn-outline" id="hrdAchModalCancel">Tutup</button><button type="button" class="btn btn-primary" id="hrdAchModalSave"><i class="fa-solid fa-floppy-disk"></i> Simpan Verifikasi</button></div>' +
        '</div>';
      document.body.appendChild(modal);
      const close = () => modal.classList.remove("show");
      $("hrdAchModalClose").addEventListener("click", close);
      $("hrdAchModalCancel").addEventListener("click", close);
      modal.addEventListener("click", e => { if (e.target === modal) close(); });
      document.addEventListener("keydown", e => { if (e.key === "Escape" && modal.classList.contains("show")) close(); });
    }
    const options = ["Menunggu", "Disetujui", "Perlu Perbaikan", "Ditolak"]
      .map(opt => `<option value="${opt}"${item.status === opt ? " selected" : ""}>${opt}</option>`).join("");
    const totalAttach = (Array.isArray(item.photos) ? item.photos.length : 0) + (item.attachment?.mediaUrl ? 1 : 0) + (item.evidenceUrl && /^https:\/\//i.test(item.evidenceUrl) ? 1 : 0);
    const bodyEl = $("hrdAchModalBody");
    bodyEl.innerHTML =
      `<section class="hrd-review-section">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">A</span> Informasi Pengajuan</span>${statusBadge(item.status)}</div>` +
        `<div class="hrd-field-grid">` +
          fieldCard("Nama Staf", item.staffName) +
          fieldCard("NIM / Username", item.staffUsername) +
          fieldCard("Kelompok Peminatan / Divisi", item.division) +
          fieldCard("Kategori Achievement", item.category) +
          fieldCard("Nama Kegiatan / Prestasi", item.title, "is-full") +
          fieldCard("Tingkat Prestasi", item.level) +
          fieldCard("Peran Staf", item.role) +
          fieldCard("Penyelenggara / Instansi", item.organizer) +
          fieldCard("Tanggal Achievement", formatDate(item.achievementDate)) +
          fieldCard("Tanggal Pengajuan", formatDateTime(item.submittedAt), "is-full") +
        `</div>` +
      `</section>` +
      `<section class="hrd-review-section">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">B</span> Deskripsi Achievement</span></div>` +
        `<div class="hrd-field"><span class="hrd-field-label">Keterangan / Deskripsi dari Staf</span><div class="hrd-field-value is-text">${escapeHtml(item.description || "-")}</div></div>` +
      `</section>` +
      `<section class="hrd-review-section">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">C</span> Lampiran Dokumen</span><span class="complaint-category">${totalAttach} Lampiran</span></div>` +
        renderModalAttachments(item) +
      `</section>` +
      `<section class="hrd-review-section is-action">` +
        `<div class="hrd-section-title"><span class="hrd-section-title-main"><span class="hrd-section-step">D</span> Verifikasi HRD</span></div>` +
        `<div class="hrd-form-stack">` +
          `<label for="hrdAchModalStatus">Status Verifikasi<select id="hrdAchModalStatus" class="form-control">${options}</select></label>` +
          `<label for="hrdAchModalResponse">Catatan HRD<textarea id="hrdAchModalResponse" class="form-control" maxlength="2000" rows="4" placeholder="Tulis catatan verifikasi untuk staf…">${escapeHtml(item.response || "")}</textarea></label>` +
        `</div>` +
        (item.reviewedAt ? `<div class="hrd-review-note"><i class="fa-regular fa-clock"></i><span>Terakhir diverifikasi oleh <strong>${escapeHtml(item.reviewedByName || "HRD")}</strong> pada ${escapeHtml(formatDateTime(item.reviewedAt))}.</span></div>` : "") +
      `</section>`;
    bindInteractive(bodyEl);
    const saveBtn = $("hrdAchModalSave");
    saveBtn.onclick = () => saveReview(item.id, $("hrdAchModalStatus").value, $("hrdAchModalResponse").value.trim(), saveBtn, modal);
    modal.classList.add("show");
    bodyEl.scrollTop = 0;
  }

  function renderHrdAchievements(pageArg) {
    const box = $("hrdAchievementList");
    if (!box) return;
    const filter = $("hrdAchievementFilter")?.value || "Semua";
    const items = filter === "Semua" ? hrdRecords : hrdRecords.filter(item => item.status === filter);
    if (!items.length) {
      box.innerHTML = '<div class="complaint-empty">Tidak ada pencapaian pada filter ini.</div>';
      return;
    }
    const perPage = getHrdRowLimit(items.length);
    const totalPages = Math.max(1, Math.ceil(items.length / perPage));
    hrdPage = Math.min(Math.max(1, pageArg || hrdPage || 1), totalPages);
    const startIdx = (hrdPage - 1) * perPage;
    const slice = items.slice(startIdx, startIdx + perPage);
    const endIdx = startIdx + slice.length;

    box.innerHTML =
      `<div class="complaint-table-meta"><span>Menampilkan <strong>${startIdx + 1}–${endIdx}</strong> dari <strong>${items.length}</strong> pencapaian</span><span>Halaman ${hrdPage} / ${totalPages}</span></div>` +
      `<div class="table-wrapper"><table class="data-table"><thead><tr><th>Tanggal</th><th>Staf</th><th>Kategori &amp; Tingkat</th><th>Judul Pencapaian</th><th>Lampiran</th><th>Status</th><th>Aksi</th></tr></thead><tbody>` +
      slice.map(item => {
        const photos = Array.isArray(item.photos) ? item.photos : [];
        const firstPhoto = photos[0];
        const parts = [];
        if (photos.length) {
          parts.push(`<button type="button" class="achievement-photo-btn" data-lightbox-photo="${escapeHtml(firstPhoto)}" data-lightbox-title="${escapeHtml(item.title || "Bukti Pencapaian")}" data-lightbox-sub="${escapeHtml(`${item.staffName || ""} • Foto 1`)}" aria-label="Lihat foto bukti"><img class="proof-thumb" data-ach-photo="${escapeHtml(firstPhoto)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Bukti pencapaian"></button>`);
          if (photos.length > 1) parts.push(`<span class="badge">${photos.length} foto</span>`);
        }
        if (item.attachment?.mediaUrl) {
          parts.push(`<button type="button" class="btn btn-outline btn-download-ach-doc" style="padding:4px 8px;font-size:11px;" data-doc-id="${escapeHtml(item.id)}" data-doc-name="${escapeHtml(item.attachment.fileName || "sertifikat.pdf")}" title="Unduh Dokumen PDF"><i class="fa-solid fa-file-pdf"></i> PDF</button>`);
        }
        if (item.evidenceUrl && /^https:\/\//i.test(item.evidenceUrl)) {
          parts.push(`<a class="badge" href="${escapeHtml(item.evidenceUrl)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-link"></i> Tautan</a>`);
        }
        return `
        <tr>
          <td style="white-space:nowrap;">${escapeHtml(formatDate(item.achievementDate || item.submittedAt))}</td>
          <td><strong>${escapeHtml(item.staffName)}</strong><div style="font-size:12px;color:#666;">${escapeHtml(item.staffUsername)} &bull; ${escapeHtml(item.division || "-")}</div></td>
          <td><div style="font-weight:700;">${escapeHtml(item.category || "-")}</div><div style="font-size:12px;color:#666;">${escapeHtml(item.level || "-")}</div></td>
          <td><div style="font-weight:700;">${escapeHtml(item.title)}</div><div style="font-size:12px;color:#666;">${escapeHtml(item.organizer || item.role || (item.response ? "Sudah ditinjau" : "-"))}</div></td>
          <td>${parts.length ? `<div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;">${parts.join("")}</div>` : '<span style="color:#999;">-</span>'}</td>
          <td>${statusBadge(item.status)}</td>
          <td><div class="row-actions"><button type="button" class="btn btn-outline btn-review-ach" data-id="${escapeHtml(item.id)}"><i class="fa-solid fa-eye"></i> Tinjau</button><button type="button" class="btn btn-danger btn-delete-ach" data-id="${escapeHtml(item.id)}" aria-label="Hapus pencapaian"><i class="fa-solid fa-trash"></i></button></div></td>
        </tr>`;
      }).join("") +
      `</tbody></table></div>` +
      (totalPages > 1 ? `<div class="complaint-pagination"><button type="button" class="btn btn-outline" id="hrdAchPrev" ${hrdPage <= 1 ? "disabled" : ""}>&laquo; Sebelumnya</button><button type="button" class="btn btn-outline" id="hrdAchNext" ${hrdPage >= totalPages ? "disabled" : ""}>Berikutnya &raquo;</button></div>` : "");

    bindInteractive(box);

    box.querySelectorAll(".btn-review-ach").forEach(btn => btn.addEventListener("click", () => {
      const found = hrdRecords.find(x => x.id === btn.dataset.id);
      if (found) openHrdAchievementModal(found);
    }));
    box.querySelectorAll(".btn-delete-ach").forEach(btn => btn.addEventListener("click", () => deleteAchievement(btn.dataset.id)));
    $("hrdAchPrev")?.addEventListener("click", () => renderHrdAchievements(hrdPage - 1));
    $("hrdAchNext")?.addEventListener("click", () => renderHrdAchievements(hrdPage + 1));
  }

  window.previewAchievementPhotos = previewAchievementPhotos;
  window.previewAchievementDocument = previewAchievementDocument;
  window.downloadAchievementDocument = downloadAchievementDocument;
  window.loadStaffAchievements = loadStaffAchievements;
  window.loadHrdAchievements = loadHrdAchievements;
  window.renderHrdAchievements = renderHrdAchievements;
  window.onHrdAchievementLimitChange = onHrdAchievementLimitChange;
  window.submitStaffAchievement = submitStaffAchievement;
})();
