"use strict";
const $ = (id) => document.getElementById(id);
const platforms = {
  facebook: ["Facebook", "f"],
  instagram: ["Instagram", "◎"],
  tiktok: ["TikTok", "♪"],
  youtube: ["YouTube Shorts", "▶"],
  x: ["X / Twitter", "𝕏"],
};
let accountStatus = null;
let file = null,
  url = "",
  posts = [],
  view = "create",
  busy = false,
  custom = {};
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const selected = () =>
  [...document.querySelectorAll(".platform input:checked")].map((n) => n.value);
function icon(p) {
  return el("span", `platform-icon ${p}`, platforms[p][1]);
}
for (const [p, [name]] of Object.entries(platforms)) {
  const label = el("label", "platform");
  const input = el("input");
  input.type = "checkbox";
  input.value = p;
  input.checked = true;
  label.append(
    input,
    icon(p),
    el("b", "", name),
    el("small", "", "Not connected"),
  );
  $("platformGrid").append(label);
  input.addEventListener("change", () => {
    renderCustom();
    preview();
  });
}
function media(controls = false) {
  if (!file) return el("span", "", "Media preview");
  const n = el(file.type.startsWith("video/") ? "video" : "img");
  n.src = url;
  if (n.tagName === "VIDEO") {
    n.muted = true;
    n.playsInline = true;
    n.controls = controls;
    n.preload = "metadata";
  } else n.alt = "Selected media";
  return n;
}
function notice(text, error = false) {
  $("notice").hidden = false;
  $("notice").textContent = text;
  $("notice").classList.toggle("error", error);
}
function setFile(next) {
  if (busy) return;
  if (next && (!/^(image|video)\//.test(next.type) || next.size > 10 * 1024 ** 3)) {
    notice("Choose an image or video no larger than 10 GiB.", true);
    return;
  }
  if (url) URL.revokeObjectURL(url);
  file = next;
  url = file ? URL.createObjectURL(file) : "";
  $("mediaPreview").replaceChildren(media(true));
  $("uploadProgress").value = 0;
  $("uploadText").textContent = file ? "Ready to upload — click Save Draft or Publish to All." : "Ready — select media and save a post to begin uploading.";
  $("removeMedia").disabled = !file;
  $("fileInfo").textContent = file
    ? `${file.name} · ${(file.size / 1024 ** 2).toFixed(2)} MB`
    : "";
  $("mediaDetails").textContent = "";
  $("optimize").disabled = !file || !file.type.startsWith("video/");
  if ($("optimize").disabled) $("optimize").checked = false;
  const current = file;
  const node = $("mediaPreview").firstElementChild;
  if (node?.tagName === "VIDEO") node.addEventListener("loadedmetadata", () => {
    if (file === current) $("mediaDetails").textContent = `${node.videoWidth} × ${node.videoHeight} · ${Math.round(node.duration)} seconds`;
  });
  if (node?.tagName === "IMG") node.addEventListener("load", () => {
    if (file === current) $("mediaDetails").textContent = `${node.naturalWidth} × ${node.naturalHeight}`;
  });
  $("facebookVideoFormat").hidden = !file?.type.startsWith("video/");
  preview();
}
$("chooseMedia").onclick = () => $("mediaInput").click();
$("mediaInput").onchange = (e) => {
  if (e.target.files[0]) setFile(e.target.files[0]);
  e.target.value = "";
};
$("removeMedia").onclick = () => setFile(null);
for (const event of ["dragenter", "dragover"])
  $("dropzone").addEventListener(event, (e) => {
    e.preventDefault();
    $("dropzone").classList.add("drag");
  });
for (const event of ["dragleave", "drop"])
  $("dropzone").addEventListener(event, (e) => {
    e.preventDefault();
    $("dropzone").classList.remove("drag");
    if (event === "drop" && e.dataTransfer.files[0])
      setFile(e.dataTransfer.files[0]);
  });
function renderCustom() {
  const root = $("customFields");
  root.hidden = !$("customizeToggle").checked;
  root.replaceChildren();
  if (root.hidden) return;
  for (const p of selected()) {
    const label = el("label", "", platforms[p][0] + " caption");
    const input = el("textarea");
    input.placeholder = "Leave blank to use global caption";
    input.value = custom[p] || "";
    input.oninput = () => {
      custom[p] = input.value;
      preview();
    };
    label.append(input);
    root.append(label);
  }
}
function effective(p) {
  return $("customizeToggle").checked && custom[p]?.trim()
    ? custom[p]
    : $("caption").value;
}
function preview() {
  const root = $("platformPreviews");
  root.replaceChildren();
  $("charCount").textContent = `${$("caption").value.length} characters`;
  $("selectionCount").textContent = `${selected().length} selected`;
  for (const p of selected()) {
    const card = el("article", "preview-card");
    card.dataset.platform = p;
    const head = el("div", "head");
    head.append(
      icon(p),
      el("span", "", platforms[p][0]),
      el("small", "", "Preview"),
    );
    const body = el("div", "preview-content");
    const thumb = el("div", "preview-thumb");
    thumb.append(media());
    const copy = el("div", "preview-copy");
    copy.append(
      el("b", "", "Victor’s View"),
      el(
        "p",
        "",
        [effective(p), $("hashtags").value].filter(Boolean).join("\n") ||
          "Your caption will appear here.",
      ),
      el("small", "", "Illustrative · Not published"),
    );
    body.append(thumb, copy);
    card.append(head, body);
    root.append(card);
  }
  if (!selected().length)
    root.append(el("p", "empty", "Select a platform to see its preview."));
}
$("caption").oninput = preview;
$("hashtags").oninput = preview;
$("customizeToggle").onchange = () => {
  renderCustom();
  preview();
};
document.querySelectorAll("[data-insert]").forEach(
  (b) =>
    (b.onclick = () => {
      const c = $("caption");
      c.setRangeText(b.dataset.insert, c.selectionStart, c.selectionEnd, "end");
      c.focus();
      preview();
    }),
);
$("previewMode").onclick = () => {
  const on = $("previewPanel").classList.toggle("mobile");
  $("previewMode").setAttribute("aria-pressed", String(on));
  $("previewMode").textContent = on ? "▣ Compact" : "▯ Mobile";
};
$("previewPost").onclick = () =>
  $("previewPanel").scrollIntoView({ behavior: "smooth", block: "start" });
const later = () =>
  document.querySelector("input[name=schedule]:checked").value === "later";
function scheduleUI() {
  $("scheduleAt").disabled = !later();
  $("publish").textContent = later()
    ? "Save Scheduled Post"
    : accountStatus?.mode === "live" ? "➤ Publish live to Facebook" : "➤ Simulate publishing";
}
document
  .querySelectorAll("input[name=schedule]")
  .forEach((n) => (n.onchange = scheduleUI));
async function api(path, options) {
  const res = await fetch(path, options);
  let data;
  try {
    data = await res.json();
  } catch {
    throw Error(`Server returned HTTP ${res.status} instead of JSON.`);
  }
  if (!res.ok) throw Error(data.error || `Request failed (${res.status})`);
  return data;
}
function formatBytes(n) { return Number.isFinite(n) ? (n/1024**2).toFixed(1)+" MiB" : "—"; }
function formatTime(n) { return Number.isFinite(n) ? Math.floor(n/60)+"m "+Math.floor(n%60)+"s" : "—"; }
async function create(status) {
  const form = new FormData();
  if (file) form.append("media", file);
  form.append("caption", $("caption").value);
  form.append("hashtags", $("hashtags").value);
  form.append("status", status);
  form.append("platforms", JSON.stringify(selected()));
  form.append(
    "scheduleAt",
    later() && $("scheduleAt").value
      ? new Date($("scheduleAt").value).toISOString()
      : "",
  );
  form.append(
    "platformCaptions",
    JSON.stringify(
      Object.fromEntries(
        selected()
          .filter((p) => $("customizeToggle").checked && custom[p]?.trim())
          .map((p) => [p, custom[p]]),
      ),
    ),
  );
  form.append("facebookVideoKind", $("facebookVideoKind").value);
  form.append("optimize", String($("optimize").checked));
  $("uploadState").classList.add("upload-active");
  $("uploadProgress").value = 0;
  $("uploadText").textContent = "Uploading to local storage…";
  const jobId = crypto.randomUUID();
  const cancel = $("cancelMediaJob"), processing = $("processingState"), bar = $("processingProgress"), details = $("processingText");
  processing.hidden=true; cancel.hidden=false; cancel.disabled=false;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let done=false, polling=false, transferred=false, cancelRequested=false;
    const settle=(err,data)=>{if(done)return;done=true;clearInterval(timer);cancel.hidden=true;cancel.onclick=null;processing.hidden=true;if(err)reject(err);else resolve(data);};
    const poll=async()=>{
      if(done||polling)return;polling=true;
      try {
        const j=await api(`/api/media-jobs/${jobId}`);
        if(done)return;
        if(!cancelRequested)cancel.disabled=!j.cancelable;
        if(j.stage==='uploading')return;
        processing.hidden=false;
        if(j.percent==null)bar.removeAttribute('value');else bar.value=j.percent;
        const names={hashing:'Checking for duplicate media',analyzing:'Analyzing media',compressing:'Compressing video',saving:'Saving post',canceling:'Canceling local processing',complete:'Saved locally',failed:'Processing failed',canceled:'Canceled'};
        $("processingTitle").textContent=names[j.stage]||j.stage;
        details.textContent=[j.percent==null?'':j.percent+'%',j.encoder==='h264_videotoolbox'?'Apple hardware encoder':j.encoder==='libx264'?'CPU encoder':'',j.originalBytes?'Original: '+formatBytes(j.originalBytes):'',j.outputBytes?'Output: '+formatBytes(j.outputBytes):'','Elapsed: '+formatTime(j.elapsedSeconds),j.stage==='compressing'&&j.etaSeconds!=null?'Encoding ETA: '+formatTime(j.etaSeconds):'',j.note||''].filter(Boolean).join(' · ');
      }catch{}finally{polling=false;}
    };
    const timer=setInterval(poll,1000);
    cancel.onclick=async()=>{
      if(done||cancelRequested)return;cancelRequested=true;cancel.disabled=true;
      try {
        await api(`/api/media-jobs/${jobId}/cancel`,{method:'POST'});
        if(!transferred)xhr.abort();else {$("processingTitle").textContent='Canceling local processing';processing.hidden=false;}
      } catch(e){
        if(!transferred && !done)xhr.abort();else if(!done){cancelRequested=false;cancel.disabled=false;details.textContent='Cancellation unavailable: '+e.message;}
      }
    };
    xhr.open("POST", "/api/posts");
    xhr.setRequestHeader('X-Media-Job',jobId);
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) {
        const percent = Math.round(e.loaded / e.total * 100);
        $("uploadProgress").value = percent;
        $("uploadText").textContent = `Local upload: ${percent}%`;
      }
    };
    xhr.upload.onload = () => { transferred=true; $("uploadProgress").value = 100; $("uploadText").textContent = "Transfer complete — local processing below."; poll(); };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300) throw Error(data.error || `HTTP ${xhr.status}`);
        $("uploadProgress").value = 100;
        $("uploadText").textContent = "Saved locally";
        settle(null,data);
      } catch (e) { settle(e); }
    };
    xhr.onerror = () => settle(Error("Local upload failed. Check server and disk space; check history before resubmitting."));
    xhr.onabort = () => settle(Error("Upload canceled."));
    xhr.send(form);
  });
}
async function submit(draft) {
  if (busy) return;
  if (!file && !$("caption").value.trim()) {
    notice("Add a caption or media first.", true);
    return;
  }
  if (!draft && !selected().length) {
    notice("Select at least one platform.", true);
    return;
  }
  if (
    !draft &&
    later() &&
    (!$("scheduleAt").value || new Date($("scheduleAt").value) <= new Date())
  ) {
    notice("Choose a future date and time.", true);
    return;
  }
  const live = accountStatus?.mode === "live";
  if (!draft && !later()) {
    if (!accountStatus) { notice("Connection status unavailable. Refresh Connected Accounts.", true); return; }
    if (live) {
      if (!accountStatus.connected) { notice("Facebook connection is not verified.", true); return; }
      if (selected().length !== 1 || selected()[0] !== "facebook") { notice("Select Facebook only for live publishing.", true); return; }
      const kind = !file ? "text" : file.type.startsWith("image/") ? "image" : $("facebookVideoKind").value;
      if (!accountStatus.capabilities?.includes(kind)) { notice("This media type is not supported by the connected backend.", true); return; }
      const routeNote = kind === "reel" ? "\nReel selections over 90 seconds use the Video API (maximum 3:30); Facebook determines Reel classification." : "";
      if (!window.confirm("Publish this " + kind + " publicly to " + (accountStatus.pageName || "Facebook") + " now?" + routeNote)) return;
    }
  }
  busy = true;
  $("saveDraft").disabled = $("publish").disabled = $("facebookVideoKind").disabled = true;
  let created = null;
  let remoteTimer, remoteDone=false, remotePolling=false;
  try {
    created = await create(draft ? "draft" : later() ? "scheduled" : "ready");
    if (draft) notice("Draft saved locally.");
    else if (later())
      notice(
        "Scheduled post saved locally. Automatic delivery is not enabled.",
      );
    else {
      if (live) {
        $("uploadText").textContent = "Saved locally — sending to Facebook.";
        const processing=$("processingState"), bar=$("processingProgress"), details=$("processingText");
        processing.hidden=false;bar.removeAttribute('value');
        $("processingTitle").textContent='Facebook upload';details.textContent='Waiting for upload session…';
        const pollRemote=async()=>{
          if(remoteDone||remotePolling)return;remotePolling=true;
          try{
            const j=await api(`/api/posts/${encodeURIComponent(created.id)}/upload-progress`);
            if(remoteDone)return;
            const labels={video_start:'Creating Facebook upload session',video_transfer:'Facebook chunked upload',video_finish:'Finalizing Facebook video',photo_upload:'Facebook photo upload',video_upload:'Facebook video upload',reel_start:'Creating Reel upload session',reel_upload:'Facebook Reel upload',reel_finish:'Finalizing Facebook Reel'};
            $("processingTitle").textContent=labels[j.stage]||'Facebook upload';
            const measured=Number.isFinite(j.transferredBytes)&&j.totalBytes>0;
            if(measured){bar.value=Math.min(100,j.transferredBytes/j.totalBytes*100);details.textContent=`${Math.floor(bar.value)}% · ${formatBytes(j.transferredBytes)} / ${formatBytes(j.totalBytes)} acknowledged by Facebook`;}
            else{bar.removeAttribute('value');details.textContent='Remote progress not measured for this request.';}
            if(j.stage==='video_finish'||j.stage==='reel_finish')details.textContent+=' · Finalizing; publication not yet confirmed.';
          }catch{}finally{remotePolling=false;}
        };
        remoteTimer=setInterval(pollRemote,750);
        notice("Sending to Facebook. Do not submit another copy while this attempt is pending.");
      }
      const result = await api(
        `/api/posts/${encodeURIComponent(created.id)}/publish`,
        { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({mode: live ? "live" : "simulation", confirmed: live}) },
      );
      if (live) $("uploadText").textContent = "Local upload complete — " + status(result);
      notice(
        (live ? status(result) + "\n" : (result.status === "simulation_failed" ? "Simulation encountered errors" : "Simulation complete") + " — no social media content was published.\n") +
          (result.publishResults || [])
            .map(
              (r) => `${platforms[r.platform]?.[0] || r.platform}: ${r.status} — ${r.message || ""}${r.postId ? " · Post ID: " + r.postId : ""}${r.mediaId ? " · Media ID: " + r.mediaId : ""}`,
            )
            .join("\n"),
      );
    }
    if (created.media?.reusedOriginal) $("uploadText").textContent += " · Reused saved original";
    if (created.media?.optimized?.reused) $("uploadText").textContent += " · Reused optimized video";
    if (created.media?.optimized) $("uploadText").textContent += ` · Optimized MP4: ${(created.media.optimized.size / 1024**2).toFixed(1)} MiB`;
    if (created.media?.warning) $("uploadText").textContent += ` · ${created.media.warning}`;
    await loadPosts();
  } catch (e) {
    $("uploadText").textContent = created ? "Saved locally; later operation failed." : "Upload or save failed.";
    $("uploadProgress").value = created ? 100 : 0;
    notice(
      (created ? "Post was saved, but a later step failed. Check the Page and history before submitting another copy: " : "") + e.message,
      true,
    );
  } finally {
    remoteDone=true;clearInterval(remoteTimer);$("processingState").hidden=true;
    busy = false;
    $("uploadState").classList.remove("upload-active");
    $("saveDraft").disabled = $("publish").disabled = $("facebookVideoKind").disabled = false;
  }
}
$("saveDraft").onclick = () => submit(true);
$("publish").onclick = () => submit(false);
function status(p) {
  return ({published: "Publish attempt (legacy simulation)", simulated: "Simulation complete", simulation_failed: "Simulation failed", live_published: p.mediaStatusCheckedAt ? "Facebook confirmed media publication" : "Facebook accepted post", live_accepted: "Facebook accepted media — verify on Page", live_failed: "Live publishing failed", live_unknown: "Outcome uncertain — check Facebook", live_pending: "Live attempt pending or interrupted — check Facebook"})[p.status] || p.status;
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
      el(
        "small",
        "",
        `${new Date(p.createdAt).toLocaleString()} · ${(p.platforms || []).map((k) => platforms[k]?.[0] || k).join(", ")}`,
      ),
    );
    if (p.scheduleAt)
      row.append(
        el(
          "small",
          "",
          "Scheduled: " + new Date(p.scheduleAt).toLocaleString(),
        ),
      );
    if (p.publishResults?.length)
      row.append(
        el(
          "small",
          "",
          p.publishResults.map((r) => `${r.platform}: ${r.status} — ${r.message || ""}${r.postId ? " · Post ID: " + r.postId : ""}${r.mediaId ? " · Media ID: " + r.mediaId : ""}`).join(" · "),
        ),
      );
    const progress=p.uploadProgress;
    if(progress?.method==='chunked') {
      const bytes=Number.isFinite(progress.transferredBytes)?` · ${formatBytes(progress.transferredBytes)} / ${formatBytes(progress.totalBytes)} acknowledged`:'';
      row.append(el("small", "", `Chunked upload${bytes}${progress.mediaId?' · Media ID: '+progress.mediaId:''}`));
    }
    if(p.mediaStatusMessage && p.status === "live_accepted") row.append(el("small", "", p.mediaStatusMessage));
    if(p.mediaStatusCheckedAt) row.append(el("small", "", "Status checked: " + new Date(p.mediaStatusCheckedAt).toLocaleString()));
    const r=p.publishResults?.[0];
    if(p.status === "live_accepted" && r?.platform === "facebook" && ["video","reel"].includes(r.kind) && r.mediaId) {
      const button=el("button", "secondary", "Check Facebook media status");
      button.onclick=async()=>{
        button.disabled=true;
        const feedback=el("small", "", "Checking Facebook…"); row.append(feedback);
        try { await api(`/api/posts/${encodeURIComponent(p.id)}/refresh-status`, {method:"POST"}); await loadPosts(); }
        catch(e) { feedback.textContent=e.message; button.disabled=false; }
      };
      row.append(button);
    }
    root.append(row);
  }
}
const titles = {
  dashboard: "Dashboard",
  create: "Create Post",
  drafts: "Drafts",
  scheduled: "Scheduled Posts",
  analytics: "Analytics",
  accounts: "Connected Accounts",
  settings: "Settings",
};
function renderView() {
  const root = $("otherView");
  $("composer").hidden = view !== "create";
  root.hidden = view === "create";
  $("pageTitle").textContent = titles[view];
  $("pageSubtitle").textContent =
    view === "create"
      ? "Publish to multiple social media platforms at once."
      : "Your local publishing workspace.";
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === view);
    if (b.dataset.view === view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (view === "create") return;
  root.replaceChildren();
  if (view === "dashboard" || view === "analytics") {
    const stats = el("div", "stats");
    for (const [label, count] of [
      ["Drafts", posts.filter((p) => p.status === "draft").length],
      ["Scheduled", posts.filter((p) => p.status === "scheduled").length],
      [
        "Publish attempts",
        posts.filter((p) => ["published", "simulated", "simulation_failed", "live_published", "live_failed", "live_unknown", "live_pending", "live_accepted"].includes(p.status)).length,
      ],
    ]) {
      const s = el("div", "stat");
      s.append(el("b", "", String(count)), el("small", "", label));
      stats.append(s);
    }
    root.append(
      stats,
      el(
        "p",
        "empty",
        "Local activity only. Live engagement metrics are not available.",
      ),
    );
    if (view === "dashboard") {
      const list = el("div");
      root.append(list);
      showPosts(list, posts);
    }
  } else if (view === "drafts" || view === "scheduled") {
    showPosts(
      root,
      posts.filter(
        (p) => p.status === (view === "drafts" ? "draft" : "scheduled"),
      ),
    );
    if (view === "scheduled")
      root.append(el("p", "empty", "Automatic publishing is not enabled."));
  } else if (view === "accounts") {
    const refresh = el("button", "secondary", "Refresh connection status");
    refresh.onclick = loadAccounts;
    root.append(refresh);
    for (const [p, [name]] of Object.entries(platforms)) {
      const row = el("div", "post-row");
      row.append(
        icon(p),
        el("strong", "", name),
        el("small", "", p === "facebook" ? (accountStatus?.message || "Local test adapter — status unavailable") : "Not connected · Official integration planned"),
      );
      root.append(row);
    }
  } else
    root.append(
      el(
        "p",
        "",
        "Local time zone: " + Intl.DateTimeFormat().resolvedOptions().timeZone,
      ),
      el(
        "p",
        "",
        accountStatus?.mode === "live" ? "Live mode · Facebook publishing" : "Simulation mode · No public posts",
      ),
    );
}
async function loadPosts() {
  try {
    posts = await api("/api/posts");
    if (!Array.isArray(posts)) throw Error("Invalid post history.");
    showPosts($("postHistory"), posts.slice(0, 8));
    if (view !== "create") renderView();
  } catch (e) {
    $("postHistory").textContent = "Could not load posts: " + e.message;
    if (view !== "create")
      $("otherView").textContent = "Could not load posts: " + e.message;
  }
}
document.querySelectorAll("[data-view]").forEach(
  (b) =>
    (b.onclick = () => {
      view = b.dataset.view;
      renderView();
    }),
);
$("refreshPosts").onclick = loadPosts;
$("optimize").disabled = true;
preview();
scheduleUI();
loadPosts();

async function loadAccounts() {
  try { const accounts = await api("/api/accounts"); accountStatus = accounts.find(a => a.platform === "facebook"); } catch { accountStatus = null; }
  const modeText=accountStatus?.mode === "live" ? "Live mode · Facebook publishing" : accountStatus ? "Simulation mode" : "Connection status unavailable";
  document.querySelector(".mode").textContent = "● " + modeText;
  const sidebarMode=document.querySelector(".local small");
  if(sidebarMode) sidebarMode.textContent=modeText;
  const facebookLabel=document.querySelector('.platform input[value="facebook"]')?.closest(".platform")?.querySelector("small");
  if(facebookLabel)facebookLabel.textContent=accountStatus?.connected ? "Page verified · Facebook publishing" : "Not connected";
  scheduleUI();
  if (view === "accounts") renderView();
}
loadAccounts();
