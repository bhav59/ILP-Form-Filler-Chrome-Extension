// Set pdf.js worker path (must point to local file in extension)
if (typeof pdfjsLib !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
}

// Elements
const apiKeyInput = document.getElementById('apiKey');
const saveKeyBtn = document.getElementById('saveKey');
const keyStatus = document.getElementById('keyStatus');
const getKeyLink = document.getElementById('getKeyLink');
const uploadArea = document.getElementById('uploadArea');
const fileInput = document.getElementById('fileInput');
const filePreview = document.getElementById('filePreview');
const fileName = document.getElementById('fileName');
const clearFileBtn = document.getElementById('clearFile');
const statusEl = document.getElementById('status');
const dataCard = document.getElementById('dataCard');
const dataGrid = document.getElementById('dataGrid');
const fillBtn = document.getElementById('fillBtn');
const fillResult = document.getElementById('fillResult');
const editToggle = document.getElementById('editToggle');
const autoSkipToggle = document.getElementById('autoSkipToggle');

let extractedData = null;
let isEditing = false;
let autoSkip = false;

// Load saved API key and auto-skip preference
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

// Auto-skip toggle
autoSkipToggle.addEventListener('click', () => {
  autoSkip = !autoSkip;
  autoSkipToggle.textContent = autoSkip ? 'ON' : 'OFF';
  autoSkipToggle.classList.toggle('on', autoSkip);
  chrome.storage.local.set({ autoSkip });
});

// Open Groq console
getKeyLink.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://console.groq.com/keys' });
});

// Save API key
saveKeyBtn.addEventListener('click', () => {
  const key = apiKeyInput.value.trim();
  if (!key) {
    showKeyStatus('Please enter a key', 'error');
    return;
  }
  chrome.storage.local.set({ groqApiKey: key }, () => {
    showKeyStatus('✓ Saved!', 'success');
  });
});

function showKeyStatus(msg, type) {
  keyStatus.textContent = msg;
  keyStatus.className = `key-status ${type}`;
  keyStatus.classList.remove('hidden');
  setTimeout(() => keyStatus.classList.add('hidden'), 2500);
}

// Upload area click
uploadArea.addEventListener('click', () => fileInput.click());

// Drag and drop
uploadArea.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadArea.classList.add('dragover');
});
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
  extractedData = null;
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

  const label = files.map(f => f.name.length > 22 ? f.name.slice(0, 19) + '...' : f.name).join(' + ');
  fileName.textContent = label;
  filePreview.classList.remove('hidden');
  uploadArea.classList.add('hidden');

  await processFiles(files);
}

async function processFiles(files) {
  const key = apiKeyInput.value.trim() || (await getStoredKey());
  if (!key) {
    showStatus('⚠ Please save your Groq API key first.', 'error');
    return;
  }

  showStatus('Reading file…', 'loading');
  dataCard.classList.add('hidden');

  try {
    const images = [];

    for (const file of files) {
      if (file.type === 'application/pdf') {
        showStatus('Converting PDF to image…', 'loading');
        images.push(await pdfToImage(file));
      } else {
        images.push(await imageToBase64(file));
      }
    }

    showStatus('Extracting Aadhaar data with Groq AI…', 'loading');
    extractedData = await callGemini(key, images);

    showStatus('✓ Data extracted successfully!', 'success');
    renderData(extractedData);
    dataCard.classList.remove('hidden');

    setTimeout(hideStatus, 2000);
  } catch (err) {
    showStatus(`Error: ${err.message}`, 'error');
  }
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
      const base64Image = dataUrl.split(',')[1];
      resolve({ base64Image, mimeType: file.type });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function pdfToImage(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const page = await pdf.getPage(1);

  const scale = 2.5;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;

  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;

  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const base64Image = dataUrl.split(',')[1];
  return { base64Image, mimeType: 'image/jpeg' };
}

async function callGemini(apiKey, images) {
  const isTwoSided = images.length === 2;

  const prompt = isTwoSided
    ? `You are an expert OCR system for Indian Aadhaar cards. You have been given TWO images: the FRONT side and the BACK side of an Aadhaar card. Extract all information from both images combined and return ONLY a valid JSON object with these exact keys (use null if a field is not found):

{
  "name": "Full name of cardholder (usually on front)",
  "fatherName": "Father's name (look for S/O, D/O, W/O, Son of, Daughter of prefixes)",
  "gender": "Male or Female or Other",
  "dob": "Date of birth in DD/MM/YYYY format",
  "aadhaarNumber": "12-digit Aadhaar number as string, no spaces",
  "mobile": "10-digit mobile number if visible, else null",
  "address": "Complete address as a single string (usually on back)",
  "state": "State name extracted from address",
  "district": "District name extracted from address",
  "pincode": "6-digit PIN code from address"
}

Important:
- The FRONT has: name, DOB, gender, Aadhaar number, photo
- The BACK has: address, PIN code, QR code
- Aadhaar number is printed as XXXX XXXX XXXX — remove spaces and return 12 digits
- Return ONLY the JSON object, no markdown, no explanation`
    : `You are an expert OCR system specialized in reading Indian Aadhaar cards, even if the image is blurry, tilted, or low quality. Extract all visible information and return ONLY a valid JSON object with these exact keys (use null if a field is not found):

{
  "name": "Full name of cardholder",
  "fatherName": "Father's name (look for S/O, D/O, W/O, Son of, Daughter of prefixes)",
  "gender": "Male or Female or Other",
  "dob": "Date of birth in DD/MM/YYYY format",
  "aadhaarNumber": "12-digit Aadhaar number as string, no spaces",
  "mobile": "10-digit mobile number if visible, else null",
  "address": "Complete address as a single string",
  "state": "State name extracted from address",
  "district": "District name extracted from address",
  "pincode": "6-digit PIN code from address"
}

Important:
- Aadhaar number is usually printed as XXXX XXXX XXXX — remove spaces and return 12 digits
- For blurry text, use context clues and common Indian name/address patterns to infer
- Return ONLY the JSON object, no markdown, no explanation`;

  const imageContent = images.map(({ base64Image, mimeType }) => ({
    type: 'image_url',
    image_url: { url: `data:${mimeType};base64,${base64Image}` }
  }));

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      temperature: 0.1,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          ...imageContent
        ]
      }]
    })
  });

  if (!response.ok) {
    const err = await response.json();
    const msg = err?.error?.message || 'API request failed';
    throw new Error(msg);
  }

  const result = await response.json();
  const text = result.choices?.[0]?.message?.content || '';

  const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  try {
    const data = JSON.parse(cleaned);
    if (!data.mobile) data.mobile = randomMobile();
    return data;
  } catch {
    throw new Error('Could not parse AI response. Try a clearer image.');
  }
}

function randomMobile() {
  const prefixes = ['7', '8', '9', '6'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const rest = String(Math.floor(Math.random() * 1000000000)).padStart(9, '0');
  return prefix + rest;
}

// Render extracted data as editable rows
function renderData(data) {
  const fields = [
    { key: 'name', label: 'Name' },
    { key: 'fatherName', label: "Father's Name" },
    { key: 'gender', label: 'Gender' },
    { key: 'dob', label: 'DOB' },
    { key: 'aadhaarNumber', label: 'Aadhaar No' },
    { key: 'mobile', label: 'Mobile' },
    { key: 'address', label: 'Address' },
    { key: 'state', label: 'State' },
    { key: 'district', label: 'District' },
    { key: 'pincode', label: 'PIN Code' },
  ];

  dataGrid.innerHTML = '';
  fields.forEach(({ key, label }) => {
    const val = data[key];
    const row = document.createElement('div');
    row.className = 'data-row';
    row.innerHTML = `
      <span class="data-key">${label}</span>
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

// Fill form
fillBtn.addEventListener('click', async () => {
  if (!extractedData) return;

  fillBtn.disabled = true;
  fillResult.classList.add('hidden');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js']
    });

    const response = await chrome.tabs.sendMessage(tab.id, {
      type: 'FILL_FORM',
      data: extractedData
    });

    fillResult.textContent = response?.message || '✓ Form filled!';
    fillResult.className = `fill-result ${response?.success ? 'success' : 'error'}`;
    fillResult.classList.remove('hidden');

    if (response?.success && autoSkip) {
      setTimeout(clearAll, 1500);
    }
  } catch (err) {
    fillResult.textContent = `Error: ${err.message}`;
    fillResult.className = 'fill-result error';
    fillResult.classList.remove('hidden');
  } finally {
    fillBtn.disabled = false;
  }
});

// Status helpers
function showStatus(msg, type) {
  statusEl.className = `status ${type}`;
  statusEl.classList.remove('hidden');
  if (type === 'loading') {
    statusEl.innerHTML = `<div class="spinner"></div><span>${msg}</span>`;
  } else {
    statusEl.textContent = msg;
  }
}

function hideStatus() {
  statusEl.classList.add('hidden');
}
