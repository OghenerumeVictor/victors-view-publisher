const mediaInput = document.querySelector('#mediaInput');
const mediaPreview = document.querySelector('#mediaPreview');
const caption = document.querySelector('#caption');
const hashtags = document.querySelector('#hashtags');
const charCount = document.querySelector('#charCount');
const platformPreviews = document.querySelector('#platformPreviews');
const saveDraft = document.querySelector('#saveDraft');
const publish = document.querySelector('#publish');
const postHistory = document.querySelector('#postHistory');

const platformLabels = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube Shorts',
  x: 'X / Twitter'
};

let selectedFile = null;
let selectedMediaUrl = '';

function getSelectedPlatforms() {
  return [...document.querySelectorAll('.platform input:checked')].map((input) => input.value);
}

function mediaElement(url = selectedMediaUrl) {
  if (!url) return '<span>Media</span>';
  const isVideo = selectedFile?.type?.startsWith('video/') || url.match(/\.(mp4|mov|webm)$/i);
  return isVideo ? `<video src="${url}" muted></video>` : `<img src="${url}" alt="Preview" />`;
}

function updatePreview() {
  charCount.textContent = `${caption.value.length} characters`;
  const copy = `${caption.value || 'Your caption preview will appear here.'} ${hashtags.value || ''}`.trim();
  platformPreviews.innerHTML = getSelectedPlatforms().map((platform) => `
    <div class="preview-card">
      <div class="head"><span>${platformLabels[platform]}</span><span class="green">● Connected</span></div>
      <div class="preview-content">
        <div class="preview-thumb">${mediaElement()}</div>
        <div class="preview-copy">
          <b>Victor's View</b>
          <p>${copy.slice(0, 160)}${copy.length > 160 ? '...' : ''}</p>
          <div class="metrics">Just now · Preview mode</div>
        </div>
      </div>
    </div>`).join('');
}

mediaInput.addEventListener('change', () => {
  selectedFile = mediaInput.files[0];
  if (!selectedFile) return;
  selectedMediaUrl = URL.createObjectURL(selectedFile);
  mediaPreview.innerHTML = mediaElement(selectedMediaUrl);
  updatePreview();
});

caption.addEventListener('input', updatePreview);
hashtags.addEventListener('input', updatePreview);
document.querySelectorAll('.platform input').forEach((input) => input.addEventListener('change', updatePreview));

async function createPost(status) {
  const form = new FormData();
  if (mediaInput.files[0]) form.append('media', mediaInput.files[0]);
  form.append('caption', caption.value);
  form.append('hashtags', hashtags.value);
  form.append('status', status);
  form.append('platforms', JSON.stringify(getSelectedPlatforms()));
  const scheduleChoice = document.querySelector('input[name="schedule"]:checked').value;
  form.append('scheduleAt', scheduleChoice === 'later' ? document.querySelector('#scheduleAt').value : '');
  form.append('platformCaptions', JSON.stringify({}));

  const res = await fetch('/api/posts', { method: 'POST', body: form });
  if (!res.ok) throw new Error((await res.json()).error || 'Could not create post');
  return res.json();
}

saveDraft.addEventListener('click', async () => {
  try {
    const post = await createPost('draft');
    alert('Draft saved locally.');
    await loadPosts();
  } catch (err) {
    alert(err.message);
  }
});

publish.addEventListener('click', async () => {
  try {
    const post = await createPost('ready');
    const res = await fetch(`/api/posts/${post.id}/publish`, { method: 'POST' });
    if (!res.ok) throw new Error((await res.json()).error || 'Could not publish post');
    const updated = await res.json();
    const summary = updated.publishResults.map((r) => `${r.platform}: ${r.status}`).join('\n');
    alert(`Publish flow complete.\n\n${summary}\n\nNote: Without API credentials, this runs in dry-run mode.`);
    await loadPosts();
  } catch (err) {
    alert(err.message);
  }
});

async function loadPosts() {
  const res = await fetch('/api/posts');
  const posts = await res.json();
  postHistory.innerHTML = posts.length ? posts.slice(0, 8).map((post) => `
    <div class="post-row">
      <strong>${post.status.toUpperCase()}</strong> — ${post.caption.slice(0, 90) || 'No caption'}
      <small>${new Date(post.createdAt).toLocaleString()} · ${(post.platforms || []).join(', ') || 'No platforms selected'}</small>
    </div>
  `).join('') : '<p>No posts yet. Create your first draft.</p>';
}

caption.value = `Arsenal's latest performance gave us plenty to talk about. Here is my quick tactical breakdown. What did you notice? 👇`;
updatePreview();
loadPosts();
