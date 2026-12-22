"use strict";
const $ = (id) => document.getElementById(id);
const platforms = {
  facebook: ["Facebook", "f"],
  instagram: ["Instagram", "◎"],
  tiktok: ["TikTok", "♪"],
  youtube: ["YouTube", "▶"],
};
const DESTINATIONS = ["instagram", "facebook", "tiktok", "youtube"];
let accountStatus = null;
let instagramStatus = null;
let tiktokStatus = null;
let youtubeStatus = null;
let file = null;
let url = "";
let duration = null;
let posts = [];
let view = "create";
let busy = false;
let plan = [];

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const liveAccounts = () => [accountStatus, instagramStatus, tiktokStatus, youtubeStatus];
const modeLabel = () => {
  const live = liveAccounts().filter((a) => a?.mode === "live").map((a) => platforms[a.platform]?.[0]).filter(Boolean);
  return live.length ? "Live accounts · " + live.join(" / ") : "Local master pipeline";
};
const platformName = (key) => platforms[key]?.[0] || key;
function icon(p) {
  return el("span", `platform-icon ${p}`, platforms[p][1]);
}
function notice(text, error = false) {
  $("notice").hidden = false;
  $("notice").textContent = text;
  $("notice").classList.toggle("error", error);
}
function formatBytes(n) { return Number.isFinite(n) ? (n / 1024 ** 2).toFixed(1) + " MiB" : "—"; }
function formatTime(n) { return Number.isFinite(n) ? Math.floor(n / 60) + "m " + Math.floor(n % 60) + "s" : "—"; }
function formatDuration(n) {
  if (!Number.isFinite(n)) return "—";
  const m = Math.floor(n / 60);
  const s = (n % 60).toFixed(n % 1 ? 1 : 0);
  return m ? `${m}:${String(Math.floor(n % 60)).padStart(2, "0")}` : `${s}s`;
}
async function api(path, options) {
  const res = await fetch(path, options);
  let data;
  try { data = await res.json(); }
  catch { throw Error(`Server returned HTTP ${res.status} instead of JSON.`); }
  if (!res.ok) throw Error(data.error || `Request failed (${res.status})`);
  return data;
}
function media(controls = false) {
  if (!file) return el("span", "", "Drop a vertical video");
  const n = el("video");
  n.src = url;
  n.muted = true;
  n.playsInline = true;
  n.controls = controls;
  n.preload = "metadata";
  return n;
}
function tiktokMax() {
  return Number(tiktokStatus?.maxVideoPostDurationSec) || 180;
}
async function refreshPlan() {
  if (!Number.isFinite(duration)) {
    plan = DESTINATIONS.map((platform) => ({ platform, name: platformName(platform), action: "skip", format: null, reason: "Add a video to see where it will go." }));
  } else {
    const data = await api(`/api/publish-plan?duration=${encodeURIComponent(duration)}&tiktokMaxSeconds=${encodeURIComponent(tiktokMax())}`);
    plan = data.destinations || [];
  }
  renderPlan();
  preview();
}
function renderPlan() {
  const root = $("destinationChips");
  root.replaceChildren();
  for (const item of plan) {
    const chip = el("article", "destination-chip" + (item.action === "skip" ? " skipped" : ""));
    chip.append(icon(item.platform), el("b", "", item.name), el("strong", "", item.action === "skip" ? "Skipped" : item.format), el("small", "", item.warning || item.reason));
    root.append(chip);
  }
  $("planNote").textContent = Number.isFinite(duration)
    ? `${formatDuration(duration)} · ${plan.filter((item) => item.action !== "skip").length} destinations`
    : "Add a video to see the route.";
}
function renderStatus(rows) {
  $("statusBoard").hidden = false;
  const root = $("statusRows");
  root.replaceChildren();
  for (const row of rows) {
    const line = el("div", "status-row");
    line.append(el("b", "", row.name), el("span", "", row.state), el("small", "", row.detail || ""));
    root.append(line);
  }
}
function preview() {
  const root = $("platformPreviews");
  root.replaceChildren();
  $("charCount").textContent = `${$("caption").value.length} characters`;
  const caption = [$("caption").value, $("hashtags").value].filter(Boolean).join("\n") || "Your caption will appear here.";
  for (const item of plan.filter((entry) => entry.action !== "skip")) {
    const card = el("article", "preview-card");
    card.dataset.platform = item.platform;
    const head = el("div", "head");
    head.append(icon(item.platform), el("span", "", item.name), el("small", "", item.format || "Preview"));
    const body = el("div", "preview-content");
    const thumb = el("div", "preview-thumb");
    thumb.append(media());
    const copy = el("div", "preview-copy");
    copy.append(el("b", "", "Victor’s View"), el("p", "", caption), el("small", "", "Illustrative · Master not published yet"));
    body.append(thumb, copy);
    card.append(head, body);
    root.append(card);
  }
  if (!plan.some((item) => item.action !== "skip")) root.append(el("p", "empty", "Drop a video to preview the destinations."));
}
function setFile(next) {
  if (busy) return;
  if (next && (!/^video\//.test(next.type) || next.size > 10 * 1024 ** 3)) {
    notice("Choose a video no larger than 10 GiB.", true);
    return;
  }
  if (url) URL.revokeObjectURL(url);
  file = next;
  url = file ? URL.createObjectURL(file) : "";
  duration = null;
  $("mediaPreview").replaceChildren(media(true));
  $("uploadProgress").value = 0;
  $("uploadText").textContent = file ? "Ready — press Publish to prepare the master file." : "Ready — drop a video to begin.";
  $("removeMedia").disabled = !file;
  $("fileInfo").textContent = file ? `${file.name} · ${(file.size / 1024 ** 2).toFixed(2)} MB` : "";
  $("mediaDetails").textContent = "";
  $("statusBoard").hidden = true;
  const current = file;
  const node = $("mediaPreview").firstElementChild;
  if (node?.tagName === "VIDEO") {
    node.addEventListener("loadedmetadata", () => {
      if (file !== current) return;
      duration = node.duration;
      $("mediaDetails").textContent = `${node.videoWidth} × ${node.videoHeight} · ${formatDuration(duration)}`;
      refreshPlan().catch((e) => notice(e.message, true));
    });
  } else {
    refreshPlan().catch((e) => notice(e.message, true));
  }
  preview();
}
$("chooseMedia").onclick = () => $("mediaInput").click();
$("mediaInput").onchange = (e) => {
  if (e.target.files[0]) setFile(e.target.files[0]);
  e.target.value = "";
};
$("removeMedia").onclick = () => setFile(null);
for (const event of ["dragenter", "dragover"]) {
  $("dropzone").addEventListener(event, (e) => {
    e.preventDefault();
    $("dropzone").classList.add("drag");
  });
}
for (const event of ["dragleave", "drop"]) {
  $("dropzone").addEventListener(event, (e) => {
    e.preventDefault();
    $("dropzone").classList.remove("drag");
    if (event === "drop" && e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);
  });
}
$("caption").oninput = preview;
$("hashtags").oninput = preview;
document.querySelectorAll("[data-insert]").forEach((b) => {
  b.onclick = () => {
    const c = $("caption");
    c.setRangeText(b.dataset.insert, c.selectionStart, c.selectionEnd, "end");
    c.focus();
    preview();
  };
});
$("previewMode").onclick = () => {
  const on = $("previewPanel").classList.toggle("mobile");
  $("previewMode").setAttribute("aria-pressed", String(on));
  $("previewMode").textContent = on ? "▣ Compact" : "▯ Mobile";
};

async function create(status) {
  const form = new FormData();
  form.append("media", file);
  form.append("caption", $("caption").value);
  form.append("hashtags", $("hashtags").value);
  form.append("status", status);
  form.append("platforms", JSON.stringify(DESTINATIONS));
  form.append("platformCaptions", "{}");
  form.append("tiktokMaxSeconds", String(tiktokMax()));
  form.append("instagramVideoUrl", $("instagramVideoUrl").value.trim());
  form.append("oneButton", "true");
  $("uploadState").classList.add("upload-active");
  $("uploadProgress").value = 0;
  $("uploadText").textContent = "Uploading to local storage…";
  const jobId = crypto.randomUUID();
  const cancel = $("cancelMediaJob"), processing = $("processingState"), bar = $("processingProgress"), details = $("processingText");
  processing.hidden = true;
  cancel.hidden = false;
  cancel.disabled = false;
  renderStatus([
    { name: "Master", state: "Uploading", detail: "Saving the original video locally." },
    ...plan.map((item) => ({ name: item.name, state: item.action === "skip" ? "Skipped" : "Waiting", detail: item.reason })),
  ]);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let done = false, polling = false, transferred = false, cancelRequested = false;
    const settle = (err, data) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      cancel.hidden = true;
      cancel.onclick = null;
      processing.hidden = true;
      if (err) reject(err);
      else resolve(data);
    };
    const poll = async () => {
      if (done || polling) return;
      polling = true;
      try {
        const j = await api(`/api/media-jobs/${jobId}`);
        if (done) return;
        if (!cancelRequested) cancel.disabled = !j.cancelable;
        if (j.stage === "uploading") return;
        processing.hidden = false;
        if (j.percent == null) bar.removeAttribute("value");
        else bar.value = j.percent;
        const names = { hashing: "Checking for duplicate media", analyzing: "Analyzing video", mastering: "Preparing 1080 × 1920 master", compressing: "Preparing master", saving: "Saving post", canceling: "Canceling local processing", complete: "Master ready", failed: "Processing failed", canceled: "Canceled" };
        $("processingTitle").textContent = names[j.stage] || j.stage;
        details.textContent = [j.percent == null ? "" : j.percent + "%", j.encoder === "h264_videotoolbox" ? "Apple hardware encoder" : j.encoder === "libx264" ? "CPU encoder" : "", j.originalBytes ? "Original: " + formatBytes(j.originalBytes) : "", j.outputBytes ? "Master: " + formatBytes(j.outputBytes) : "", "Elapsed: " + formatTime(j.elapsedSeconds), j.stage === "mastering" && j.etaSeconds != null ? "ETA: " + formatTime(j.etaSeconds) : "", j.note || ""].filter(Boolean).join(" · ");
        renderStatus([
          { name: "Master", state: names[j.stage] || j.stage, detail: details.textContent },
          ...plan.map((item) => ({ name: item.name, state: item.action === "skip" ? "Skipped" : "Waiting for master", detail: item.warning || item.reason })),
        ]);
      } catch {}
      finally { polling = false; }
    };
    const timer = setInterval(poll, 1000);
    cancel.onclick = async () => {
      if (done || cancelRequested) return;
      cancelRequested = true;
      cancel.disabled = true;
      try {
        await api(`/api/media-jobs/${jobId}/cancel`, { method: "POST" });
        if (!transferred) xhr.abort();
        else { $("processingTitle").textContent = "Canceling local processing"; processing.hidden = false; }
      } catch (e) {
        if (!transferred && !done) xhr.abort();
        else if (!done) { cancelRequested = false; cancel.disabled = false; details.textContent = "Cancellation unavailable: " + e.message; }
      }
    };
    xhr.open("POST", "/api/posts");
    xhr.setRequestHeader("X-Media-Job", jobId);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const percent = Math.round(e.loaded / e.total * 100);
        $("uploadProgress").value = percent;
        $("uploadText").textContent = `Local upload: ${percent}%`;
      }
    };
    xhr.upload.onload = () => { transferred = true; $("uploadProgress").value = 100; $("uploadText").textContent = "Transfer complete — preparing the master file."; poll(); };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300) throw Error(data.error || `HTTP ${xhr.status}`);
        $("uploadProgress").value = 100;
        $("uploadText").textContent = "Master ready";
        settle(null, data);
      } catch (e) { settle(e); }
    };
    xhr.onerror = () => settle(Error("Local upload failed. Check server and disk space."));
    xhr.onabort = () => settle(Error("Upload canceled."));
    xhr.send(form);
  });
}

async function submit(draft) {
  if (busy) return;
  if (!file) {
    notice("Drop a video first.", true);
    return;
  }
  if (Number.isFinite(duration) && duration < 3) {
    notice("Videos need to be at least 3 seconds.", true);
    return;
  }
  const liveLine = plan.filter((item) => item.action !== "skip").map((item) => `${item.name}: ${item.format}`).join("\n");
  const skipLine = plan.filter((item) => item.action === "skip").map((item) => `${item.name} skipped — ${item.reason}`).join("\n");
  if (!draft && !window.confirm("Prepare the master and send this video now?\n\n" + liveLine + (skipLine ? "\n\n" + skipLine : ""))) return;
  busy = true;
  $("saveDraft").disabled = $("publish").disabled = true;
  try {
    const created = await create(draft ? "draft" : "ready");
    let sent = created;
    if (!draft) {
      $("uploadText").textContent = "Master ready — sending to the platforms that can take this video.";
      sent = await api(`/api/posts/${encodeURIComponent(created.id)}/publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "live", confirmed: true }) });
    }
    const master = sent.media?.master || created.media?.master;
    const destinations = sent.publishPlan || created.publishPlan || plan;
    const byPlatform = Object.fromEntries((sent.publishResults || []).map((result) => [result.platform, result]));
    renderStatus([
      { name: "Master", state: "Ready", detail: master ? `${master.metadata.width} × ${master.metadata.height} · ${formatDuration(master.metadata.duration)} · ${formatBytes(master.size)}` : "Saved" },
      ...destinations.map((item) => ({
        name: item.name,
        state: byPlatform[item.platform]?.status || (draft ? "Saved" : item.action === "skip" ? "Skipped" : "Waiting"),
        detail: byPlatform[item.platform]?.message || item.reason,
      })),
    ]);
    notice(draft ? "Draft saved with a master file." : (sent.publishResults || []).map((result) => `${platformName(result.platform)}: ${result.status} — ${result.message}`).join("\n"));
    if (created.media?.master?.reused) $("uploadText").textContent += " · Reused saved master";
    await loadPosts();
  } catch (e) {
    $("uploadText").textContent = "Master preparation failed.";
    notice(e.message, true);
    renderStatus([{ name: "Master", state: "Failed", detail: e.message }]);
  } finally {
    busy = false;
    $("uploadState").classList.remove("upload-active");
    $("saveDraft").disabled = $("publish").disabled = false;
  }
}
$("saveDraft").onclick = () => submit(true);
$("publish").onclick = () => submit(false);

function status(p) {
  const name = platformName(p.platforms?.[0]);
  return ({
    draft: "Draft",
    ready: p.media?.master ? "Master ready" : "Ready",
    published: "Publish attempt (legacy simulation)",
    simulated: "Simulation complete",
    simulation_failed: "Simulation failed",
    live_published: p.mediaStatusCheckedAt ? name + " confirmed media publication" : name + " accepted post",
    live_accepted: name + " accepted media — verify visibility",
    live_failed: "Live publishing failed",
    live_unknown: "Outcome uncertain — check " + name,
    live_pending: p.platforms?.length > 1 ? "Send interrupted — check Instagram before sending the rest" : "Live attempt pending or interrupted — check " + name,
    live_processing: "Instagram processing — check status",
    live_ready: "Instagram container ready to publish",
  })[p.status] || p.status;
}
function showPosts(root, list) {
  root.replaceChildren();
  if (!list.length) {
    root.append(el("p", "empty", "No posts yet."));
    return;
  }
  for (const p of list) {
    const row = el("div", "post-row");
    row.append(
      el("strong", "", status(p)),
      el("div", "", p.caption || "No caption"),
      el("small", "", `${new Date(p.createdAt).toLocaleString()} · ${(p.platforms || []).map((k) => platforms[k]?.[0] || k).join(", ")}`),
    );
    if (p.media?.master) row.append(el("small", "", `Master: ${p.media.master.metadata?.width} × ${p.media.master.metadata?.height} · ${formatDuration(p.media.master.metadata?.duration)} · ${formatBytes(p.media.master.size)}`));
    if (p.status === "ready" && p.media?.master && p.publishPlan?.length) {
      const send = el("button", "primary", "Send to platforms");
      send.onclick = async () => {
        const lines = p.publishPlan.map((item) => `${item.name}: ${item.action === "skip" ? "skipped — " + item.reason : item.format}`).join("\n");
        if (!window.confirm("Send this saved master now?\n\n" + lines)) return;
        send.disabled = true;
        try {
          await api(`/api/posts/${encodeURIComponent(p.id)}/publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "live", confirmed: true }) });
          await loadPosts();
        } catch (e) { notice(e.message, true); send.disabled = false; }
      };
      row.append(send);
    }
    if (p.publishPlan?.length) row.append(el("small", "", p.publishPlan.map((item) => `${item.name}: ${item.action === "skip" ? "skipped" : item.format}`).join(" · ")));
    if (p.publishResults?.length) {
      row.append(el("small", "", p.publishResults.map((r) => `${r.platform}: ${r.status} — ${r.message || ""}${r.mediaId ? " · Media ID: " + r.mediaId : ""}${r.containerId ? " · Container ID: " + r.containerId : ""}`).join(" · ")));
    }
    if (p.uploadProgress?.stage) row.append(el("small", "", `Last upload step: ${p.uploadProgress.stage}${Number.isFinite(p.uploadProgress.transferredBytes) ? " · " + formatBytes(p.uploadProgress.transferredBytes) + " / " + formatBytes(p.uploadProgress.totalBytes) : ""}`));
    if (p.mediaStatusMessage) row.append(el("small", "", p.mediaStatusMessage));
    const remaining = (p.publishPlan || []).filter((item) => !(p.publishResults || []).some((result) => result.platform === item.platform));
    const instagramResult = (p.publishResults || []).find((result) => result.platform === "instagram");
    if (p.publishPlan?.length && remaining.length && ["live_failed", "live_accepted"].includes(p.status) && (!p.platforms?.includes("instagram") || (instagramResult && !["unknown", "processing", "ready_to_publish"].includes(instagramResult.status)))) {
      const resume = el("button", "primary", "Send remaining platforms");
      resume.onclick = async () => {
        const lines = remaining.map((item) => `${item.name}: ${item.action === "skip" ? "skipped — " + item.reason : item.format}`).join("\n");
        if (!window.confirm("Send only the platforms that were not attempted?\nInstagram will not be uploaded again.\n\n" + lines)) return;
        resume.disabled = true;
        try {
          await api(`/api/posts/${encodeURIComponent(p.id)}/resume-publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "live", confirmed: true }) });
          await loadPosts();
        } catch (e) { notice(e.message, true); resume.disabled = false; }
      };
      row.append(resume);
    }
    if (p.mediaStatusCheckedAt) row.append(el("small", "", "Status checked: " + new Date(p.mediaStatusCheckedAt).toLocaleString()));
    const r = p.publishResults?.[0];
    const progress = p.uploadProgress;
    if ((p.status === "live_accepted" || p.status === "live_processing") && ["tiktok", "youtube"].includes(r?.platform)) {
      const button = el("button", "secondary", "Check " + platformName(r.platform) + " status");
      button.onclick = async () => {
        button.disabled = true;
        try { await api(`/api/posts/${encodeURIComponent(p.id)}/refresh-status`, { method: "POST" }); await loadPosts(); }
        catch (e) { notice(e.message, true); button.disabled = false; }
      };
      row.append(button);
    }
    if (p.status === "live_accepted" && r?.platform === "facebook" && ["video", "reel"].includes(r.kind) && r.mediaId) {
      const button = el("button", "secondary", "Check Facebook media status");
      button.onclick = async () => {
        button.disabled = true;
        try { await api(`/api/posts/${encodeURIComponent(p.id)}/refresh-status`, { method: "POST" }); await loadPosts(); }
        catch (e) { notice(e.message, true); button.disabled = false; }
      };
      row.append(button);
    }
    const igSession = ["instagram_resumable", "instagram_video_url"].includes(progress?.method) && progress.uploadSessionId;
    const igResult = (p.publishResults || []).find((result) => result.platform === "instagram") || r;
    if (p.platforms?.includes("instagram") && (igResult?.containerId || igResult?.mediaId || igSession) && ["live_processing", "live_ready", "live_pending", "live_failed", "live_unknown", "live_published", "live_accepted"].includes(p.status)) {
      if (!igResult?.containerId && igSession) row.append(el("small", "", "Container ID: " + igSession));
      if (igResult?.containerStatus) row.append(el("small", "", "Instagram status: " + igResult.containerStatus));
      if (igResult?.permalink && /^https:\/\/www\.instagram\.com\/(reel|p)\/[A-Za-z0-9_-]+\/?$/.test(igResult.permalink)) {
        const link = el("a", "", "View Instagram post");
        link.href = igResult.permalink;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        row.append(link);
      }
      const check = el("button", "secondary", "Check Instagram media status");
      const complete = el("button", "secondary", "Complete publication");
      const run = async (action) => {
        if (action === "complete" && !window.confirm("Publish this existing Instagram Reel container publicly now? No new upload will be created.")) return;
        check.disabled = complete.disabled = true;
        try {
          await api(`/api/posts/${encodeURIComponent(p.id)}/instagram-recovery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, confirmed: action === "complete" }) });
          await loadPosts();
        } catch (e) { notice(e.message, true); check.disabled = false; complete.disabled = true; }
      };
      check.onclick = () => run("check");
      complete.onclick = () => run("complete");
      complete.disabled = p.instagramCanComplete !== true;
      row.append(check, complete);
    }
    root.append(row);
  }
}
const titles = {
  dashboard: "Dashboard",
  create: "Publish",
  drafts: "Drafts",
  accounts: "Connected Accounts",
  settings: "Settings",
};
function renderView() {
  const root = $("otherView");
  $("composer").hidden = view !== "create";
  root.hidden = view === "create";
  $("pageTitle").textContent = titles[view];
  $("pageSubtitle").textContent = view === "create" ? "Drop one video, write one caption, press Publish once." : "Your local publishing workspace.";
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === view);
    if (b.dataset.view === view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (view === "create") return;
  root.replaceChildren();
  if (view === "dashboard") {
    const stats = el("div", "stats");
    for (const [label, count] of [
      ["Drafts", posts.filter((p) => p.status === "draft").length],
      ["Masters ready", posts.filter((p) => p.media?.master).length],
      ["Publish attempts", posts.filter((p) => String(p.status).startsWith("live_") || ["published", "simulated", "simulation_failed"].includes(p.status)).length],
    ]) {
      const s = el("div", "stat");
      s.append(el("b", "", String(count)), el("small", "", label));
      stats.append(s);
    }
    root.append(stats);
    const list = el("div");
    root.append(list);
    showPosts(list, posts);
  } else if (view === "drafts") {
    showPosts(root, posts.filter((p) => p.status === "draft"));
  } else if (view === "accounts") {
    const refresh = el("button", "secondary", "Refresh connection status");
    refresh.onclick = loadAccounts;
    root.append(refresh);
    for (const [p, [name]] of Object.entries(platforms)) {
      const row = el("div", "post-row");
      const state = { facebook: accountStatus, instagram: instagramStatus, tiktok: tiktokStatus, youtube: youtubeStatus }[p];
      row.append(icon(p), el("strong", "", name), el("small", "", state?.message || "Status unavailable"));
      root.append(row);
    }
  } else {
    root.append(el("p", "", "Local time zone: " + Intl.DateTimeFormat().resolvedOptions().timeZone), el("p", "", modeLabel()));
  }
}
async function loadPosts() {
  try {
    posts = await api("/api/posts");
    if (!Array.isArray(posts)) throw Error("Invalid post history.");
    showPosts($("postHistory"), posts.slice(0, 8));
    if (view !== "create") renderView();
  } catch (e) {
    $("postHistory").textContent = "Could not load posts: " + e.message;
  }
}
document.querySelectorAll("[data-view]").forEach((b) => {
  b.onclick = () => {
    view = b.dataset.view;
    renderView();
  };
});
$("refreshPosts").onclick = loadPosts;
refreshPlan().catch(() => {});
preview();
loadPosts();

async function loadAccounts() {
  try {
    const accounts = await api("/api/accounts");
    accountStatus = accounts.find((a) => a.platform === "facebook");
    instagramStatus = accounts.find((a) => a.platform === "instagram");
    tiktokStatus = accounts.find((a) => a.platform === "tiktok");
    youtubeStatus = accounts.find((a) => a.platform === "youtube");
  } catch {
    accountStatus = instagramStatus = tiktokStatus = youtubeStatus = null;
  }
  const modeText = modeLabel();
  document.querySelector(".mode").textContent = "● " + modeText;
  const sidebarMode = document.querySelector(".local small");
  if (sidebarMode) sidebarMode.textContent = modeText;
  if (Number.isFinite(duration)) refreshPlan().catch(() => {});
  if (view === "accounts") renderView();
}
loadAccounts();
