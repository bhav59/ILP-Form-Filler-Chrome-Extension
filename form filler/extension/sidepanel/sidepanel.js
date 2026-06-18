// ── Documents folder picker ──────────────────────────────────────────────────

const pickFolderBtn  = document.getElementById('pickFolderBtn');
const folderNameEl   = document.getElementById('folderName');
const docsListEl     = document.getElementById('docsList');
const uploadResultEl = document.getElementById('uploadResult');

// Subfolder name → form slot mapping
const DOC_SLOTS = [
  { key: 'passphoto',  label: 'Pass Photo',  match: ['passphoto', 'photo'],              formKeywords: ['applicant photo', 'upload applicant'] },
  { key: 'medical',    label: 'Medical',      match: ['medical'],                          formKeywords: ['medical', 'fitness'] },
  { key: 'affidavit',  label: 'Affidavit',    match: ['affidavit'],                        formKeywords: ['affidavit', 'self declaration', 'self decalaration'] },
  { key: 'aadhaar',    label: 'Aadhaar / ID', match: ['aadhaar', 'aadhar'],               formKeywords: ['id card', 'upload id', 'aadhaar', 'aadhar'] },
  { key: 'character',  label: 'Character',    match: ['character', 'char'],               formKeywords: ['character', 'verification certificate'] },
];

let pickedFiles = {}; // key → File[]

// Scan one applicant folder: match each subfolder to a doc slot, collect its files.
// Returns a { slotKey → File[] } object. Reused by single-mode and batch-mode pickers.
async function scanApplicantFolder(dirHandle) {
  const result = {};
  const subfolders = {};
  const slotScores = {}; // key → score of the folder currently assigned
  for await (const [name, handle] of dirHandle.entries()) {
    if (handle.kind !== 'directory') continue;

    let bestSlot = null, bestScore = 0;
    for (const slot of DOC_SLOTS) {
      const s = slotMatchScore(name, slot);
      if (s > bestScore) { bestScore = s; bestSlot = slot; }
    }

    // Accept substring hit (100) or fuzzy match ≥ 0.6; keep the higher-scoring folder per slot
    if (bestSlot && bestScore >= 0.6 &&
        (!subfolders[bestSlot.key] || bestScore > slotScores[bestSlot.key])) {
      subfolders[bestSlot.key] = handle;
      slotScores[bestSlot.key] = bestScore;
    }
  }

  // Get ALL files from each matched subfolder (content.js will try each until accepted)
  for (const slot of DOC_SLOTS) {
    const folder = subfolders[slot.key];
    if (!folder) continue;
    const files = [];
    for await (const [, fileHandle] of folder.entries()) {
      if (fileHandle.kind === 'file') files.push(await fileHandle.getFile());
    }
    if (files.length) result[slot.key] = files;
  }
  return result;
}

pickFolderBtn.addEventListener('click', async () => {
  try {
    const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
    pickedFiles = await scanApplicantFolder(dirHandle);

    // Show folder name
    folderNameEl.textContent = '📂 ' + dirHandle.name;
    folderNameEl.classList.remove('hidden');

    renderDocsList(extractedData?.name || '');
    docsListEl.classList.remove('hidden');

    uploadResultEl.classList.add('hidden');
  } catch (err) {
    if (err.name !== 'AbortError') alert('Error reading folder: ' + err.message);
  }
});


// Re-render the docs list showing which file will be picked for the given name.
// Renders into `target` (defaults to the normal-flow docs list).
function renderDocsList(personName, target = docsListEl) {
  target.innerHTML = '';
  for (const slot of DOC_SLOTS) {
    const files = pickedFiles[slot.key];
    const item = document.createElement('div');

    let displayName = 'Not found';
    if (files) {
      // Pick the best matching file to show
      const best = [...files].sort((a, b) =>
        nameMatchScore(b.name, personName) - nameMatchScore(a.name, personName)
      )[0];
      displayName = best.name;
    }

    item.className = 'doc-item ' + (files ? 'found' : 'missing');
    item.innerHTML = `
      <span class="doc-icon">${files ? '✅' : '❌'}</span>
      <span class="doc-label">${slot.label}</span>
      <span class="doc-file">${displayName}</span>
    `;
    target.appendChild(item);
  }
}

// ── Fuzzy matching helpers (tolerate spelling mistakes / typos) ───────────────

// Levenshtein edit distance between two strings
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

// Similarity ratio 0..1 (1 = identical) — robust to small spelling errors
function similarity(a, b) {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return maxLen === 0 ? 1 : 1 - levenshtein(a, b) / maxLen;
}

// Score how well a folder name matches a slot's keywords (fuzzy)
// Returns 100 for a substring hit, else best similarity 0..1
function slotMatchScore(folderName, slot) {
  const words  = folderName.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const joined = words.join('');
  let best = 0;
  for (const kw of slot.match) {
    const k = kw.toLowerCase().replace(/[^a-z]/g, '');
    if (joined.includes(k) || k.includes(joined)) return 100;
    for (const w of words) {
      if (w.includes(k) || k.includes(w)) return 100;
      best = Math.max(best, similarity(w, k));
    }
    best = Math.max(best, similarity(joined, k));
  }
  return best;
}

// Score how well a filename matches a person's name (higher = better match)
function nameMatchScore(filename, personName) {
  if (!personName) return 0;
  const fileLower = filename.toLowerCase().replace(/\.[^.]+$/, ''); // strip extension
  const nameLower = personName.toLowerCase().trim();

  // Full name found as a substring in the filename — decisive match
  if (fileLower.includes(nameLower)) return 1000;

  // Per-word scoring with fuzzy fallback for spelling mistakes
  const nameWords = nameLower.split(/\s+/).filter(w => w.length > 1);
  const fileWords = fileLower.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  let score = 0;
  for (const nw of nameWords) {
    let best = 0;
    for (const fw of fileWords) {
      if (fw === nw)                      best = Math.max(best, 3); // exact word
      else if (fw.includes(nw) || nw.includes(fw)) best = Math.max(best, 2); // substring
      else {
        const sim = similarity(nw, fw);
        if (sim >= 0.75)      best = Math.max(best, 2); // 1–2 char typo
        else if (sim >= 0.6)  best = Math.max(best, 1); // looser fuzzy
      }
    }
    score += best;
  }
  return score;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve({
      base64: e.target.result.split(',')[1],
      mimeType: file.type || 'application/octet-stream',
      name: file.name,
    });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ── Auto-compression ──────────────────────────────────────────────────────────
// The form's file inputs reject anything over 500 KB. If an image is bigger,
// re-encode it (shrink dimensions + lower JPEG quality) until it fits.
const MAX_UPLOAD_BYTES = 500 * 1024;

async function compressIfNeeded(file) {
  // Only images can be compressed in-browser; leave PDFs/others untouched
  if (!file.type.startsWith('image/') || file.size <= MAX_UPLOAD_BYTES) return file;

  const dataUrl = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = e => res(e.target.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });

  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataUrl;
  });

  let width  = img.naturalWidth;
  let height = img.naturalHeight;

  // Cap huge scans first (keeps documents legible while cutting size)
  const MAX_DIM = 2000;
  if (Math.max(width, height) > MAX_DIM) {
    const ratio = MAX_DIM / Math.max(width, height);
    width  = Math.round(width  * ratio);
    height = Math.round(height * ratio);
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const newName = file.name.replace(/\.[^.]+$/, '') + '.jpg';

  // Reduce quality at the current size; if still too big, shrink dimensions and retry
  for (let attempt = 0; attempt < 8; attempt++) {
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', q));
      if (blob && blob.size <= MAX_UPLOAD_BYTES) {
        return new File([blob], newName, { type: 'image/jpeg' });
      }
    }
    width  = Math.round(width  * 0.85);
    height = Math.round(height * 0.85);
  }

  // Last resort — return the smallest version we managed
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.4));
  return blob ? new File([blob], newName, { type: 'image/jpeg' }) : file;
}

// ── Aadhaar OCR section ──────────────────────────────────────────────────────

if (typeof pdfjsLib !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
}

const apiKeyInput  = document.getElementById('apiKey');
const saveKeyBtn   = document.getElementById('saveKey');
const keyStatus    = document.getElementById('keyStatus');
const getKeyLink   = document.getElementById('getKeyLink');
const uploadArea   = document.getElementById('uploadArea');
const fileInput    = document.getElementById('fileInput');
const filePreview  = document.getElementById('filePreview');
const fileName     = document.getElementById('fileName');
const clearFileBtn = document.getElementById('clearFile');
const statusEl     = document.getElementById('status');
const dataCard     = document.getElementById('dataCard');
const dataGrid     = document.getElementById('dataGrid');
const fillBtn      = document.getElementById('fillBtn');
const fillResult   = document.getElementById('fillResult');
const editToggle      = document.getElementById('editToggle');
const autoSkipToggle  = document.getElementById('autoSkipToggle');
const eyeBtn          = document.getElementById('eyeBtn');
const confidenceWrap  = document.getElementById('confidenceWrap');
const confFill        = document.getElementById('confFill');
const confPercent     = document.getElementById('confPercent');
const confMessage     = document.getElementById('confMessage');
const imageModal      = document.getElementById('imageModal');
const modalClose      = document.getElementById('modalClose');
const modalBackdrop   = document.getElementById('modalBackdrop');
const modalImages     = document.getElementById('modalImages');
const reanalyzeBar    = document.getElementById('reanalyzeBar');
const reanalyzeBtn    = document.getElementById('reanalyzeBtn');

let extractedData  = null;
let isEditing      = false;
let autoSkip       = false;
let uploadedImages = []; // [{ dataUrl, label }] — stored for eye preview

// Load saved key + auto-skip preference
chrome.storage.local.get(['groqApiKey', 'autoSkip'], (result) => {
  if (result.groqApiKey) {
    apiKeyInput.value = result.groqApiKey;
    showKeyStatus('✓ API key saved', 'success');
  }
  if (result.autoSkip) {
    autoSkip = true;
    autoSkipToggle.textContent = 'ON';
    autoSkipToggle.classList.add('on');
  }
});

autoSkipToggle.addEventListener('click', () => {
  autoSkip = !autoSkip;
  autoSkipToggle.textContent = autoSkip ? 'ON' : 'OFF';
  autoSkipToggle.classList.toggle('on', autoSkip);
  chrome.storage.local.set({ autoSkip });
});

// Eye button — open image preview modal
eyeBtn.addEventListener('click', () => {
  renderModalImages();
  reanalyzeBar.classList.add('hidden');
  imageModal.classList.remove('hidden');
});
modalClose.addEventListener('click',    () => imageModal.classList.add('hidden'));
modalBackdrop.addEventListener('click', () => imageModal.classList.add('hidden'));

// Re-run extraction after the user rotated an image
reanalyzeBtn.addEventListener('click', async () => {
  imageModal.classList.add('hidden');
  reanalyzeBar.classList.add('hidden');
  try {
    await runExtraction();
  } catch (err) {
    showStatus(`Error: ${err.message}`, 'error');
  }
});

// (Re)build the preview images with rotate controls
function renderModalImages() {
  modalImages.innerHTML = '';
  uploadedImages.forEach((imgData, idx) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'modal-img-wrapper';

    // Header: label + rotate buttons
    const head = document.createElement('div');
    head.className = 'modal-img-head';
    const lbl = document.createElement('span');
    lbl.className = 'modal-img-label';
    lbl.textContent = imgData.label;
    const controls = document.createElement('div');
    controls.className = 'rotate-controls';
    const rotL = document.createElement('button');
    rotL.className = 'rotate-btn'; rotL.title = 'Rotate left';  rotL.textContent = '↺';
    const rotR = document.createElement('button');
    rotR.className = 'rotate-btn'; rotR.title = 'Rotate right'; rotR.textContent = '↻';
    controls.append(rotL, rotR);
    head.append(lbl, controls);

    const frame = document.createElement('div');
    frame.className = 'modal-img-frame';
    const img = document.createElement('img');
    img.src = imgData.dataUrl;
    img.className = 'modal-img';
    frame.appendChild(img);

    wrapper.append(head, frame);
    modalImages.appendChild(wrapper);
    makeZoomable(img, frame);

    rotL.addEventListener('click', () => rotateStoredImage(idx, 270));
    rotR.addEventListener('click', () => rotateStoredImage(idx, 90));
  });
}

// Rotate one stored image by `degrees`, update its data, re-render, prompt re-analyse
async function rotateStoredImage(idx, degrees) {
  const im = uploadedImages[idx];
  const rotated = await rotateDataUrl(im.dataUrl, degrees);
  im.dataUrl     = rotated;
  im.base64Image = rotated.split(',')[1];
  im.mimeType    = 'image/jpeg';
  renderModalImages();
  reanalyzeBar.classList.remove('hidden');
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}

// Return a new data URL rotated clockwise by 90/180/270 degrees
async function rotateDataUrl(dataUrl, degrees) {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth, h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const swap = (degrees % 180) !== 0;
  canvas.width  = swap ? h : w;
  canvas.height = swap ? w : h;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(degrees * Math.PI / 180);
  ctx.drawImage(img, -w / 2, -h / 2);
  return canvas.toDataURL('image/jpeg', 0.92);
}

// Scroll-wheel zoom + drag-to-pan for a preview image
function makeZoomable(img, wrapper) {
  let scale = 1, panX = 0, panY = 0, dragging = false, sx = 0, sy = 0;

  const apply = () => {
    img.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    img.style.cursor = scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in';
  };

  wrapper.addEventListener('wheel', (e) => {
    e.preventDefault();
    scale = Math.min(6, Math.max(1, +(scale + (e.deltaY < 0 ? 0.25 : -0.25)).toFixed(2)));
    if (scale === 1) { panX = 0; panY = 0; }
    apply();
  }, { passive: false });

  wrapper.addEventListener('mousedown', (e) => {
    if (scale <= 1) return;
    dragging = true; sx = e.clientX - panX; sy = e.clientY - panY;
    apply(); e.preventDefault();
  });
  wrapper.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    panX = e.clientX - sx; panY = e.clientY - sy; apply();
  });
  wrapper.addEventListener('mouseup',    () => { dragging = false; apply(); });
  wrapper.addEventListener('mouseleave', () => { dragging = false; apply(); });
  img.addEventListener('dblclick', () => { scale = 1; panX = 0; panY = 0; apply(); });

  img.style.transformOrigin = 'center center';
  img.style.transition = 'transform 0.08s ease-out';
  apply();
}

getKeyLink.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://console.groq.com/keys' });
});

saveKeyBtn.addEventListener('click', () => {
  const key = apiKeyInput.value.trim();
  if (!key) { showKeyStatus('Please enter a key', 'error'); return; }
  chrome.storage.local.set({ groqApiKey: key }, () => showKeyStatus('✓ Saved!', 'success'));
});

function showKeyStatus(msg, type) {
  keyStatus.textContent = msg;
  keyStatus.className = `key-status ${type}`;
  keyStatus.classList.remove('hidden');
  setTimeout(() => keyStatus.classList.add('hidden'), 2500);
}

// Upload
uploadArea.addEventListener('click', () => fileInput.click());
uploadArea.addEventListener('dragover', (e) => { e.preventDefault(); uploadArea.classList.add('dragover'); });
uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('dragover'));
uploadArea.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadArea.classList.remove('dragover');
  const files = [...e.dataTransfer.files];
  if (files.length) handleFiles(files);
});
fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  if (files.length) handleFiles(files);
});

function clearAll() {
  fileInput.value = '';
  filePreview.classList.add('hidden');
  uploadArea.classList.remove('hidden');
  hideStatus();
  dataCard.classList.add('hidden');
  confidenceWrap.classList.add('hidden');
  document.getElementById('batchDocsWrap')?.classList.add('hidden');
  extractedData  = null;
  uploadedImages = [];
}

clearFileBtn.addEventListener('click', clearAll);

async function handleFiles(files) {
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

  for (const file of files) {
    if (!allowed.includes(file.type)) {
      showStatus('Please upload JPG, PNG, WEBP, or PDF files only.', 'error');
      return;
    }
  }

  if (files.length > 2) {
    showStatus('Please select at most 2 files (front and back).', 'error');
    return;
  }

  if (files.length === 2 && files.some(f => f.type === 'application/pdf')) {
    showStatus('For 2 files, use images (JPG/PNG), not PDF.', 'error');
    return;
  }

  const label = files.map(f => f.name.length > 28 ? f.name.slice(0, 25) + '...' : f.name).join(' + ');
  fileName.textContent = label;
  filePreview.classList.remove('hidden');
  uploadArea.classList.add('hidden');
  await processFiles(files);
}

async function processFiles(files) {
  const key = apiKeyInput.value.trim() || await getStoredKey();
  if (!key) { showStatus('⚠ Please save your Groq API key first.', 'error'); return; }

  showStatus('Reading file…', 'loading');
  dataCard.classList.add('hidden');
  confidenceWrap.classList.add('hidden');

  try {
    const images = [];

    for (const file of files) {
      if (file.type === 'application/pdf') {
        showStatus('Converting PDF pages to images…', 'loading');
        const pages = await pdfToImages(file);
        images.push(...pages);
      } else {
        images.push(await imageToBase64(file));
      }
    }

    // Store full data so the eye-preview can rotate + re-analyse
    uploadedImages = images.map((img, i) => ({
      dataUrl:     img.dataUrl,
      base64Image: img.base64Image,
      mimeType:    img.mimeType,
      label: images.length > 1
        ? (i === 0 ? '① Front side' : '② Back side')
        : 'Aadhaar Card'
    }));

    await runExtraction(key);
  } catch (err) {
    showStatus(`Error: ${err.message}`, 'error');
  }
}

// Run Groq extraction on whatever images are currently in uploadedImages
// (re-callable after the user rotates an image in the preview)
async function runExtraction(key) {
  key = key || apiKeyInput.value.trim() || await getStoredKey();
  if (!key) { showStatus('⚠ Please save your Groq API key first.', 'error'); return; }
  if (!uploadedImages.length) return;

  showStatus(`Analysing ${uploadedImages.length} image(s) with Groq AI…`, 'loading');
  dataCard.classList.add('hidden');
  confidenceWrap.classList.add('hidden');

  extractedData = await callGroq(key, uploadedImages.map(im => ({
    base64Image: im.base64Image,
    mimeType:    im.mimeType
  })));

  // Pull out metadata before rendering
  const confidence  = extractedData.confidence  ?? null;
  const imgQuality  = extractedData.imageQuality ?? null;
  const orientation = extractedData.orientation ?? null;
  delete extractedData.confidence;
  delete extractedData.imageQuality;
  delete extractedData.orientation;

  showStatus('✓ Data extracted successfully!', 'success');
  renderData(extractedData);
  renderConfidence(confidence, imgQuality, orientation);
  dataCard.classList.remove('hidden');
  if (Object.keys(pickedFiles).length > 0) renderDocsList(extractedData.name || '');
  setTimeout(hideStatus, 2000);
}

async function getStoredKey() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['groqApiKey'], (r) => resolve(r.groqApiKey || ''));
  });
}

function imageToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target.result;
      resolve({ dataUrl, base64Image: dataUrl.split(',')[1], mimeType: file.type });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function pdfToImages(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const images = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const scale = 2.5;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    images.push({ dataUrl, base64Image: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
  }

  return images;
}

async function callGroq(apiKey, images) {
  const prompt = `You are an expert OCR system for Indian Aadhaar cards. You may receive 1 or 2 images.
- Image 1 = FRONT of Aadhaar: contains Name, Guardian name, Gender, DOB, Aadhaar number, photo.
- Image 2 (if present) = BACK of Aadhaar: contains the address with district, state, pincode.

Extract all information from BOTH images and return ONLY a valid JSON object:

{
  "name": "Full name of the cardholder. Look for it on the FRONT (image 1) first. If not clearly found there, look on the BACK (image 2). Return the best match.",
  "guardianName": "Name printed immediately after S/O, D/O, W/O, or C/O on the Aadhaar card. Return only the name, no prefix. If none of these prefixes are present, return 'NA'",
  "gender": "Male or Female or Other",
  "dob": "Date of birth in DD/MM/YYYY format",
  "aadhaarNumber": "12-digit number, no spaces",
  "mobile": "10-digit mobile number if visible, else null",
  "state": "State name extracted from the address on the BACK of the card",
  "district": "District name extracted from the address on the BACK of the card",
  "pincode": "6-digit PIN code from the address on the BACK of the card"
}

Rules:
- ORIENTATION: The photo may be ROTATED, tilted, or COMPLETELY UPSIDE-DOWN (180°). FIRST work out the correct orientation by checking known text like "Government of India", "Year of Birth", or the Aadhaar number, THEN read everything in that orientation. Never read text in the wrong orientation.
- NAME ACCURACY: Read the name letter-by-letter. Do NOT shorten or guess endings — distinguish carefully between similar names (e.g. "Deepti" vs "Deepa", "Sunita" vs "Suniti"). Return the exact spelling printed on the card.
- Aadhaar number: printed as XXXX XXXX XXXX — strip spaces, return 12 digits
- For NAME: prioritise image 1 (front). Only fall back to image 2 (back) if name is missing or unreadable on the front.
- For district, state, pincode: MUST come from the back page (image 2 if present). Do NOT return null if image 2 is provided.
- Do NOT include the full street address — only district, state, and pincode are needed.
- Infer blurry text using Indian name/address patterns

Also include these metadata fields in the same JSON:
- "confidence": integer 0–100 — your overall confidence that ALL extracted fields are accurate and complete (consider image clarity, text legibility, orientation, and how many fields you found with certainty). If the image was rotated/upside-down or any field was hard to read, LOWER this number honestly.
- "imageQuality": one of "clear", "slightly_blurry", "blurry", "very_blurry" — your honest assessment of the scan/photo quality
- "orientation": one of "upright", "rotated", "upside_down" — the orientation of the image as you received it

Return ONLY the JSON object, no markdown, no explanation`;

  // Build content array: text prompt + all page images
  const content = [{ type: 'text', text: prompt }];
  images.forEach(img => {
    content.push({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType};base64,${img.base64Image}` }
    });
  });

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      temperature: 0.1,
      max_tokens: 1024,
      messages: [{ role: 'user', content }]
    })
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err?.error?.message || 'API request failed');
  }

  const result = await response.json();
  const text = result.choices?.[0]?.message?.content || '';
  const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  try {
    const data = JSON.parse(cleaned);
    // Rename guardianName → fatherName for form filling
    data.fatherName = data.guardianName || 'NA';
    delete data.guardianName;
    // Drop full address — we only use district, state, pincode
    delete data.address;

    // Strip country code — e.g. "919876543210" → "9876543210"
    if (data.mobile) {
      const m = String(data.mobile).replace(/\D/g, '');
      data.mobile = (m.length === 12 && m.startsWith('91')) ? m.slice(2) : m.slice(-10);
    }
    if (!data.mobile || data.mobile.length !== 10) data.mobile = randomMobile();

    return data;
  } catch {
    throw new Error('Could not parse AI response. Try a clearer image.');
  }
}

function randomMobile() {
  const prefix = ['6','7','8','9'][Math.floor(Math.random() * 4)];
  return prefix + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
}

// ── Aadhaar number validation (Verhoeff checksum) ──────────────────────────────
// Every real Aadhaar number ends in a Verhoeff check digit. This catches OCR
// misreads (e.g. a 3 read as an 8) before the form is submitted with a bad number.
const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],
  [3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],
  [6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],
  [9,8,7,6,5,4,3,2,1,0],
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],
  [8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],
  [2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8],
];

function isValidAadhaar(num) {
  const s = String(num || '').replace(/\D/g, '');
  if (s.length !== 12) return false;
  let c = 0;
  const digits = s.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digits[i]]];
  return c === 0;
}

// Confidence bar
function renderConfidence(confidence, quality, orientation) {
  if (confidence === null || confidence === undefined) return;

  const pct = Math.max(0, Math.min(100, Number(confidence) || 0));
  lastConfidence = pct;
  if (batchMode) renderBatch();   // refresh the batch chip's confidence pill
  confPercent.textContent = `${pct}%`;
  confFill.style.width    = `${pct}%`;

  confFill.className    = 'conf-fill';
  confMessage.className = 'conf-message';
  confMessage.innerHTML = '';

  if (pct >= 90) {
    confFill.classList.add('high');
    confMessage.classList.add('success');
    confMessage.textContent = '✅ Go ahead — AI is highly confident';
  } else if (pct >= 70) {
    confFill.classList.add('medium');
    confMessage.classList.add('warning');
    confMessage.textContent = '⚠️ Double-check the data before filling';
  } else {
    confFill.classList.add('low');
    confMessage.classList.add('danger');
    confMessage.textContent = '🔴 Low confidence — please re-upload a clearer image';
  }

  if (quality && quality !== 'clear') {
    const badge = document.createElement('span');
    badge.className   = 'quality-badge';
    badge.textContent = `📷 ${quality.replace('_', ' ')}`;
    confMessage.appendChild(badge);
  }

  // Orientation warning — prompt the user to rotate + re-analyse via the eye preview
  if (orientation && orientation !== 'upright') {
    const badge = document.createElement('span');
    badge.className   = 'quality-badge';
    badge.textContent = `🔄 ${orientation.replace('_', ' ')} — open 👁 to rotate & re-analyse`;
    confMessage.appendChild(badge);
  }

  confidenceWrap.classList.remove('hidden');
}

// Render data — name spans full width
function renderData(data) {
  const fields = [
    { key: 'name',          label: 'Name',        full: true  },
    { key: 'fatherName',    label: "C/O (S/O, D/O, W/O)", full: false },
    { key: 'gender',        label: 'Gender',       full: false },
    { key: 'dob',           label: 'DOB',          full: false },
    { key: 'aadhaarNumber', label: 'Aadhaar No',   full: false },
    { key: 'mobile',        label: 'Mobile',       full: false },
    { key: 'state',         label: 'State',        full: false },
    { key: 'district',      label: 'District',     full: false },
    { key: 'pincode',       label: 'PIN Code',     full: false },
  ];

  dataGrid.innerHTML = '';
  fields.forEach(({ key, label, full }) => {
    const val = data[key];

    // Aadhaar number gets a checksum-validity badge
    let badge = '';
    if (key === 'aadhaarNumber' && val) {
      badge = isValidAadhaar(val)
        ? ' <span class="aadhaar-badge valid">✓ valid</span>'
        : ' <span class="aadhaar-badge invalid">⚠ check digits</span>';
    }

    const row = document.createElement('div');
    row.className = `data-row${full ? ' full-width' : ''}`;
    row.innerHTML = `
      <span class="data-key">${label}${badge}</span>
      <span class="data-val ${val ? '' : 'missing'}" data-key="${key}">${val || 'Not found'}</span>
    `;
    dataGrid.appendChild(row);
  });
}

// Edit toggle
editToggle.addEventListener('click', () => {
  isEditing = !isEditing;
  editToggle.textContent = isEditing ? 'Done' : 'Edit';

  document.querySelectorAll('.data-val').forEach((el) => {
    const key = el.dataset.key;
    if (isEditing) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'data-val editable';
      input.dataset.key = key;
      input.value = extractedData[key] || '';
      el.replaceWith(input);
    } else {
      const val = el.value;
      extractedData[key] = val || null;
      const span = document.createElement('span');
      span.className = `data-val ${val ? '' : 'missing'}`;
      span.dataset.key = key;
      span.textContent = val || 'Not found';
      el.replaceWith(span);
    }
  });
});

// Fill form + upload documents — single button does everything
fillBtn.addEventListener('click', async () => {
  if (!extractedData) return;
  fillBtn.disabled = true;
  fillResult.classList.add('hidden');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/content.js'] });

    // 1. Fill text fields from Aadhaar
    const formResp = await chrome.tabs.sendMessage(tab.id, { type: 'FILL_FORM', data: extractedData });

    // 2. Upload documents if a folder was picked
    let docsMsg = '';
    if (Object.keys(pickedFiles).length > 0) {
      const personName = extractedData?.name || '';
      const payload = {};
      let compressedCount = 0;
      showStatus('Compressing & preparing documents…', 'loading');

      for (const [key, files] of Object.entries(pickedFiles)) {
        // Sort files by how well the filename matches the person's name (best first)
        const sorted = [...files].sort((a, b) =>
          nameMatchScore(b.name, personName) - nameMatchScore(a.name, personName)
        );
        payload[key] = await Promise.all(sorted.map(async (f) => {
          const compressed = await compressIfNeeded(f);
          if (compressed !== f) compressedCount++;
          return fileToBase64(compressed);
        }));
      }
      hideStatus();

      const docsResp = await chrome.tabs.sendMessage(tab.id, { type: 'FILL_FILES', files: payload });
      docsMsg = docsResp?.message ? '\n' + docsResp.message : '';
      if (compressedCount > 0) docsMsg += `\n🗜 Compressed ${compressedCount} large file(s) under 500 KB`;
    }

    const ok = formResp?.success !== false;
    fillResult.textContent = (formResp?.message || '✓ Form filled!') + docsMsg;
    fillResult.className = `fill-result ${ok ? 'success' : 'error'}`;
    fillResult.classList.remove('hidden');

    if (ok && autoSkip && !batchMode) setTimeout(clearAll, 1500);

    // In batch mode, mark the current applicant as filled so the user can review,
    // submit on the gov page, then advance with "Mark Done & Next".
    if (ok && batchMode && batchCurrent >= 0) {
      batchQueue[batchCurrent].filled = true;
      renderBatch();
    }
  } catch (err) {
    fillResult.textContent = `Error: ${err.message}`;
    fillResult.className = 'fill-result error';
    fillResult.classList.remove('hidden');
  } finally {
    fillBtn.disabled = false;
  }
});

function showStatus(msg, type) {
  statusEl.className = `status ${type}`;
  statusEl.classList.remove('hidden');
  statusEl.innerHTML = type === 'loading'
    ? `<div class="spinner"></div><span>${msg}</span>`
    : msg;
}
function hideStatus() { statusEl.classList.add('hidden'); }

// ── Batch / Queue mode ────────────────────────────────────────────────────────
// Parent folder contains one subfolder per applicant. Each applicant subfolder
// holds the usual doc subfolders (aadhaar, affidavit, character, medical, passphoto).
// The queue tracks progress; nothing is auto-submitted — the user reviews & submits.

const batchToggle    = document.getElementById('batchToggle');
const batchBody      = document.getElementById('batchBody');
const batchPickBtn   = document.getElementById('batchPickBtn');
const batchProgress  = document.getElementById('batchProgress');
const batchCountEl   = document.getElementById('batchCount');
const batchRemainEl  = document.getElementById('batchRemaining');
const batchFillEl     = document.getElementById('batchFill');
const batchCurrentLbl = document.getElementById('batchCurrentLabel');
const batchNav        = document.getElementById('batchNav');
const batchPrevBtn    = document.getElementById('batchPrevBtn');
const batchNextBtn    = document.getElementById('batchNextBtn');
const batchDoneBtn    = document.getElementById('batchDoneBtn');
const batchListToggle = document.getElementById('batchListToggle');
const batchListEl     = document.getElementById('batchList');

const uploadCard    = document.getElementById('uploadCard');
const docsCard      = document.getElementById('docsCard');
const batchDocsList = document.getElementById('batchDocsList');
const batchDocsWrap = document.getElementById('batchDocsWrap');
const autoSkipRow   = document.getElementById('autoSkipRow');

let batchMode      = false;
let batchQueue     = [];   // [{ file, name, status:'pending'|'done', filled:bool }]
let batchAllDocs   = {};   // full folder scan { slotKey → File[] } shared across applicants
let batchCurrent   = -1;   // index currently loaded
let batchListOpen  = false;
let lastConfidence = null; // AI confidence % of the currently loaded Aadhaar

batchToggle.addEventListener('click', () => {
  batchMode = !batchMode;
  batchToggle.textContent = batchMode ? 'ON' : 'OFF';
  batchToggle.classList.toggle('on', batchMode);
  batchBody.classList.toggle('hidden', !batchMode);

  // Batch mode replaces the manual single-upload + single-folder flow
  uploadCard.classList.toggle('hidden', batchMode);
  docsCard.classList.toggle('hidden', batchMode);
  autoSkipRow.classList.toggle('hidden', batchMode); // auto-clear is off in batch

  // Reset the loaded state on either switch for a clean slate
  clearAll();
});

batchPickBtn.addEventListener('click', async () => {
  try {
    const dir = await window.showDirectoryPicker({ mode: 'read' });
    const scan = await scanApplicantFolder(dir);

    const aadhaars = scan.aadhaar || [];
    if (!aadhaars.length) {
      showStatus('No Aadhaar files found in the aadhaar subfolder.', 'error');
      return;
    }

    const queue = aadhaars
      .filter(f => f.type === 'application/pdf' || f.type.startsWith('image/'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map(f => ({ file: f, name: f.name, status: 'pending', filled: false }));

    if (!queue.length) {
      showStatus('Aadhaar subfolder has no readable images/PDF.', 'error');
      return;
    }

    batchAllDocs = scan;
    batchQueue = queue;
    batchCurrent = -1;
    folderNameEl.classList.add('hidden');
    document.getElementById('batchHint').classList.add('hidden');
    batchPickBtn.textContent = '📁 Change Folder';
    batchProgress.classList.remove('hidden');
    batchNav.classList.remove('hidden');
    batchDoneBtn.classList.remove('hidden');
    batchListToggle.classList.remove('hidden');
    renderBatch();
    showStatus(`Found ${queue.length} Aadhaar card(s). Click "Start →".`, 'success');
    setTimeout(hideStatus, 2500);
  } catch (err) {
    if (err.name !== 'AbortError') showStatus('Error reading folder: ' + err.message, 'error');
  }
});

function nextPendingIndex(after) {
  for (let i = after + 1; i < batchQueue.length; i++) {
    if (batchQueue[i].status === 'pending') return i;
  }
  for (let i = 0; i <= after && i < batchQueue.length; i++) {
    if (batchQueue[i].status === 'pending') return i;
  }
  return -1;
}

// Prev / Next walk through every applicant in order (revisiting is allowed)
batchPrevBtn.addEventListener('click', () => {
  if (batchCurrent > 0) loadApplicant(batchCurrent - 1);
});
batchNextBtn.addEventListener('click', () => {
  if (batchCurrent < batchQueue.length - 1) loadApplicant(batchCurrent + 1);
});

batchListToggle.addEventListener('click', () => {
  batchListOpen = !batchListOpen;
  batchListEl.classList.toggle('hidden', !batchListOpen);
  batchListToggle.textContent = batchListOpen ? '📋 Hide List' : '📋 Show List';
});

batchDoneBtn.addEventListener('click', () => {
  if (batchCurrent < 0) return;
  batchQueue[batchCurrent].status = 'done';
  renderBatch();
  const idx = nextPendingIndex(batchCurrent);
  if (idx === -1) {
    showStatus('🎉 All applicants completed!', 'success');
    clearAll();
    batchCurrent = -1;
    renderBatch();
  } else {
    loadApplicant(idx);
  }
});

async function loadApplicant(idx) {
  const entry = batchQueue[idx];
  batchCurrent = idx;
  lastConfidence = null;
  renderBatch();

  const key = apiKeyInput.value.trim() || await getStoredKey();
  if (!key) { showStatus('⚠ Please save your Groq API key first.', 'error'); return; }

  showStatus(`Loading "${entry.name}"…`, 'loading');
  dataCard.classList.add('hidden');
  confidenceWrap.classList.add('hidden');
  fillResult.classList.add('hidden');

  try {
    // This applicant's Aadhaar = the single queued file. Other docs come from the
    // shared scan and are matched to the extracted name at fill time.
    const images = [];
    if (entry.file.type === 'application/pdf') {
      const pages = await pdfToImages(entry.file);
      images.push(...pages);
    } else {
      images.push(await imageToBase64(entry.file));
    }
    if (!images.length) {
      showStatus(`"${entry.name}" isn't a readable image/PDF.`, 'error');
      return;
    }

    uploadedImages = images.map((img, i) => ({
      dataUrl:     img.dataUrl,
      base64Image: img.base64Image,
      mimeType:    img.mimeType,
      label: images.length > 1 ? (i === 0 ? '① Front side' : '② Back side') : 'Aadhaar Card'
    }));

    // ID-card upload uses only THIS Aadhaar; other slots stay name-matched
    pickedFiles = { ...batchAllDocs, aadhaar: [entry.file] };

    await runExtraction(key);

    // Show the matched docs (aadhaar, affidavit, character, medical, passphoto)
    // for THIS applicant so the user can verify file names before filling.
    renderDocsList(extractedData?.name || '', batchDocsList);
    batchDocsWrap.classList.remove('hidden');
  } catch (err) {
    showStatus(`Error loading "${entry.name}": ${err.message}`, 'error');
  }
}

function renderBatch() {
  const total = batchQueue.length;
  const done  = batchQueue.filter(e => e.status === 'done').length;
  const remaining = total - done;

  batchCountEl.textContent  = `${done} / ${total} done`;
  batchRemainEl.textContent = remaining === 0 ? 'All complete 🎉' : `${remaining} left`;
  batchFillEl.style.width   = total ? `${(done / total) * 100}%` : '0%';

  // Current-applicant indicator under the progress bar
  if (batchCurrent >= 0) {
    const cur = batchQueue[batchCurrent];

    let confPill = '';
    if (lastConfidence !== null) {
      const lvl = lastConfidence >= 90 ? 'high' : lastConfidence >= 70 ? 'med' : 'low';
      confPill = `<span class="bcl-conf ${lvl}">AI ${lastConfidence}%</span>`;
    }
    const tag = cur.status === 'done' ? '<span class="bcl-tag done">done</span>'
              : cur.filled            ? '<span class="bcl-tag filled">filled — review &amp; submit</span>'
                                      : '<span class="bcl-tag">loaded</span>';

    batchCurrentLbl.innerHTML = `
      <div class="bcl-top">
        <span class="bcl-pos">Aadhaar ${batchCurrent + 1} of ${total}</span>
        ${confPill}
      </div>
      <div class="bcl-row">
        <span class="bcl-name">${cur.name}</span>
        <button class="bcl-eye" id="batchEyeBtn" title="Preview this Aadhaar">👁</button>
      </div>
      ${tag}
    `;
    batchCurrentLbl.classList.remove('hidden');

    const eye = document.getElementById('batchEyeBtn');
    if (eye) eye.addEventListener('click', () => {
      if (!uploadedImages.length) return;
      renderModalImages();
      reanalyzeBar.classList.add('hidden');
      imageModal.classList.remove('hidden');
    });
  } else {
    batchCurrentLbl.classList.add('hidden');
  }

  batchListEl.innerHTML = '';
  batchQueue.forEach((entry, i) => {
    const item = document.createElement('div');
    const isCurrent = i === batchCurrent;
    let stateClass, icon;
    if (entry.status === 'done')      { stateClass = 'done';    icon = '✅'; }
    else if (isCurrent)               { stateClass = 'current'; icon = entry.filled ? '📝' : '▶'; }
    else                              { stateClass = 'pending'; icon = '○'; }
    if (isCurrent && entry.status === 'done') stateClass = 'done current';

    item.className = 'batch-item ' + stateClass;
    item.innerHTML = `
      <span class="batch-num">${i + 1}</span>
      <span class="batch-state-icon">${icon}</span>
      <span class="batch-name">${entry.name}</span>
      ${isCurrent && entry.filled && entry.status !== 'done' ? '<span class="batch-tag">filled</span>' : ''}
    `;
    item.addEventListener('click', () => loadApplicant(i));
    batchListEl.appendChild(item);
  });

  // Navigation state
  batchPrevBtn.disabled = batchCurrent <= 0;
  batchNextBtn.disabled = batchCurrent >= total - 1;
  batchNextBtn.textContent = batchCurrent < 0 ? 'Start →' : 'Next →';

  const anyLoaded = batchCurrent >= 0 && batchQueue[batchCurrent]?.status !== 'done';
  batchDoneBtn.disabled = !anyLoaded;
}
