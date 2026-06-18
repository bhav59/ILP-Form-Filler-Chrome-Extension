// Always replace old listener so extension updates take effect without page reload
if (window.__ilpListener) {
  try { chrome.runtime.onMessage.removeListener(window.__ilpListener); } catch(e) {}
}
window.__ilpListener = handleMessage;
chrome.runtime.onMessage.addListener(handleMessage);

function handleMessage(msg, _, sendResponse) {
  if (msg.type === 'FILL_FORM') {
    try {
      const count = fillILPForm(msg.data);
      sendResponse({ success: true, message: `✓ Filled ${count} field(s)!` });
    } catch(err) {
      sendResponse({ success: false, message: `Error: ${err.message}` });
    }
    return true;
  }

  if (msg.type === 'FILL_FILES') {
    try {
      const result = fillFileInputs(msg.files);
      sendResponse({ success: result.count > 0, message: result.message });
    } catch(err) {
      sendResponse({ success: false, message: `Error: ${err.message}` });
    }
    return true;
  }

  if (msg.type === 'VERIFY_FORM') {
    try {
      sendResponse({ success: true, report: verifyForm() });
    } catch(err) {
      sendResponse({ success: false, message: `Error: ${err.message}` });
    }
    return true;
  }
}

// ── Fixed values ────────────────────────────────────────────────────────────
// NOTE: `var` (not const) so re-injecting this script doesn't throw
// "Identifier already declared" — which would silently abort the new code.
var FIXED = {
  identificationMark : 'None',
  purposeOfVisit     : 'Tourism',
  numberOfDays       : '4',
  placeToVisit       : 'Adi Kailash & Om Parvat',
  sojourn            : 'Gunji',
  referee1Name       : 'Hiten',
  referee1Mobile     : '9264829817',
  referee2Name       : 'Aman',
  referee2Mobile     : '6879028571',
  emergencyName      : 'Hiten',
  emergencyMobile    : '9826790192',
};

// ── Main fill function ───────────────────────────────────────────────────────
function fillILPForm(data) {
  let n = 0;

  // 1. Applicant Name — unique placeholder "Applicant Name"
  n += fillByPlaceholder('Applicant Name', data.name);

  // 2. Father's Name — unique placeholder "Father's Name"
  n += fillByPlaceholder("Father's Name", data.fatherName || 'NA');

  // 3. Gender — radio (Male / Female / Other)
  if (data.gender) n += clickRadioByText(data.gender);

  // 4. DOB — find date input near a label containing "DOB"
  const dobEl = findInputNearText('DOB') || document.querySelector('input[type="date"]');
  if (dobEl && data.dob) { fillDate(dobEl, data.dob); n++; }

  // 5. Applicant mobile — FIRST input with placeholder "0000000000"
  //    (Referee & emergency mobiles have the SAME placeholder but come later in DOM)
  const allMobiles = document.querySelectorAll('input[placeholder="0000000000"]');
  if (allMobiles[0] && data.mobile) { nativeSet(allMobiles[0], data.mobile); n++; }

  // 6. Aadhaar No — unique placeholder "000000000000" (12 zeros)
  n += fillByPlaceholder('000000000000', data.aadhaarNumber);

  // 7. Home Address — fill textarea with district, state, pincode
  const addrEl = document.querySelector('textarea');
  if (addrEl) {
    const parts = [data.district, data.state, data.pincode].filter(Boolean);
    if (parts.length) { nativeSet(addrEl, parts.join(', ')); n++; }
  }

  // 8. State — select whose placeholder option says "Select State"
  if (data.state) {
    const stateSelect = findSelectByOptionText('select state');
    if (stateSelect) { selectOpt(stateSelect, data.state); n++; }
  }

  // 9. District — select whose placeholder says "Select District" (wait for state)
  if (data.district) {
    setTimeout(() => {
      const distSelect = findSelectByOptionText('select district');
      if (distSelect) selectOpt(distSelect, data.district);
    }, 1000);
    n++;
  }

  // ── FIXED FIELDS ─────────────────────────────────────────────────────────

  // 10. Identification Mark — try placeholder variants then label-based fallback
  const idFilled = fillByPlaceholder('Identification Marks..', FIXED.identificationMark)
                || fillByPlaceholder('Identification Marks...', FIXED.identificationMark)
                || fillByPlaceholder('Identification Mark', FIXED.identificationMark)
                || (() => {
                     const el = findInputNearText('Identification Mark');
                     if (el) { nativeSet(el, FIXED.identificationMark); return 1; }
                     return 0;
                   })();
  n += idFilled;

  // 11. Purpose of Visit → Tourism radio
  n += clickRadioByText('Tourism');

  // 12. Period of stay — find spinner/number input near "Period of stay" label
  const daysEl = findInputNearText('Period of stay') || findInputNearText('Max 4');
  if (daysEl) { nativeSet(daysEl, FIXED.numberOfDays); n++; }

  // 13. Place to Visit — select last valid option (combined Adi Kailash & Om Parvat)
  //     Options are in Hindi so keyword matching doesn't work; last option is always the combined one
  setTimeout(() => {
    const placeSelect = findSelectByOptionText('select one');
    if (placeSelect) {
      const validOpts = Array.from(placeSelect.options).filter(o => o.value && o.value !== '');
      if (validOpts.length) {
        const last = validOpts[validOpts.length - 1];
        placeSelect.value = last.value;
        placeSelect.dispatchEvent(new Event('change', { bubbles: true }));
        placeSelect.dispatchEvent(new Event('input',  { bubbles: true }));
      }
    }
  }, 500);
  n++;

  // 14. Sojourn
  n += fillByPlaceholder('Place where you likely to stay', FIXED.sojourn);

  // 15 + 16. Referee + Emergency contact names/mobiles
  //     These React-controlled fields fight back: writing two close together makes
  //     React wipe one, and the Place/District selects re-render and clear them.
  //     A self-correcting interval handles it (see fillContacts).
  n += fillContacts();

  return n;
}

// ── Referee + Emergency sections ───────────────────────────────────────────────
// The Name fields here get wiped by React re-renders fired when the Place select
// (~500ms) and District select (~1000ms) change. Setting them once isn't enough:
// the value is gone by the next re-render. So we RE-ASSERT each value across many
// ticks (until ~2.3s, past every re-render) — each tick re-resolves the element
// and only re-sets it if it's been cleared. This guarantees the values stick.

// All "Name" inputs (referee + emergency). Matched tolerantly: the form's
// placeholders differ by whitespace/case (e.g. "Name", "Name ", "name"), which a
// strict [placeholder="Name"] selector misses. We exclude the applicant/father
// name fields (placeholders "Applicant Name" / "Father's Name") by exact match.
function getNameInputs() {
  return Array.from(document.querySelectorAll('input')).filter(el => {
    const p = (el.placeholder || '').trim().toLowerCase();
    return p === 'name';
  });
}

// All mobile inputs (applicant + referee + emergency), placeholder "0000000000".
function getMobileInputs() {
  return Array.from(document.querySelectorAll('input')).filter(el =>
    (el.placeholder || '').trim() === '0000000000');
}

// Resolve referee Name/Mobile inputs: those between the referee label and the
// emergency label in document order.
function getRefereeInputs() {
  const refLabel   = findElementContaining('any two friends') || findElementContaining('referee');
  const emergLabel = findElementContaining('name of person in case of emergency');
  const AFTER  = Node.DOCUMENT_POSITION_FOLLOWING;
  const BEFORE = Node.DOCUMENT_POSITION_PRECEDING;
  const between = (inp) => {
    const afterRef   = !refLabel   || (refLabel.compareDocumentPosition(inp)   & AFTER);
    const beforeEmrg = !emergLabel || (emergLabel.compareDocumentPosition(inp) & BEFORE);
    return afterRef && beforeEmrg;
  };
  return {
    names: getNameInputs().filter(between),
    mobs:  getMobileInputs().filter(between),
  };
}

// Resolve emergency Name/Mobile inputs: first of each after the emergency label.
function getEmergencyInputs() {
  const emergLabel = findElementContaining('name of person in case of emergency')
                  || findElementContaining('case of emergency');
  if (!emergLabel) return { name: null, mob: null };
  const AFTER = Node.DOCUMENT_POSITION_FOLLOWING;
  return {
    name: getNameInputs().find(inp => emergLabel.compareDocumentPosition(inp) & AFTER) || null,
    mob:  getMobileInputs().find(inp => emergLabel.compareDocumentPosition(inp) & AFTER) || null,
  };
}

// Build the live list of contact targets {el, val} by re-resolving the DOM.
// Re-resolved every tick because React may replace these nodes on re-render.
function getContactTargets() {
  const r = getRefereeInputs();
  const e = getEmergencyInputs();
  return [
    { el: r.names[0], val: FIXED.referee1Name   },
    { el: r.names[1], val: FIXED.referee2Name   },
    { el: r.mobs[0],  val: FIXED.referee1Mobile },
    { el: r.mobs[1],  val: FIXED.referee2Mobile },
    { el: e.name,     val: FIXED.emergencyName  },
    { el: e.mob,      val: FIXED.emergencyMobile },
  ];
}

// Self-correcting filler for the referee + emergency fields.
// Why an interval instead of one-shot writes:
//  - Writing two React-controlled inputs back-to-back makes React wipe one, so we
//    write AT MOST ONE field per tick — writes can never collide.
//  - The Place/District selects re-render and clear fields (sometimes via a late
//    async option load), so we RE-CHECK every tick and repair anything wiped.
//  - Runs until everything is correct for a full pass, or ~10s as a safety cap.
function fillContacts() {
  const present = getContactTargets().filter(t => t.el).length;

  let ticks = 0;
  const iv = setInterval(() => {
    ticks++;
    const list = getContactTargets();

    // Repair the first field that is blank or holding the wrong value
    const todo = list.find(t => t.el && t.el.value !== t.val);
    if (todo) nativeSet(todo.el, todo.val);

    // Stop once every present field is correct, or after the safety cap
    const allDone = list.every(t => !t.el || t.el.value === t.val);
    if (allDone || ticks > 45) clearInterval(iv);
  }, 220);

  return present;
}

// ── Pre-submit verification ────────────────────────────────────────────────────
// Scans the fields this extension manages + all file inputs, and reports what's
// still empty so the user can fix it BEFORE submitting (avoids rejected forms).
function verifyForm() {
  const empty = [];   // labels of required-ish fields still blank
  const ok    = [];   // labels confirmed filled

  const check = (label, el) => {
    if (!el) return;                       // field not on this page — ignore
    const v = (el.value || '').trim();
    (v ? ok : empty).push(label);
  };

  // Text + textarea fields
  check('Applicant Name',  document.querySelector('input[placeholder="Applicant Name"]'));
  check("Father's Name",   document.querySelector('input[placeholder="Father\'s Name"]'));
  check('Aadhaar Number',  document.querySelector('input[placeholder="000000000000"]'));
  check('Home Address',    document.querySelector('textarea'));
  check('Sojourn',         document.querySelector('input[placeholder="Place where you likely to stay"]'));

  // Date of birth
  check('Date of Birth', findInputNearText('DOB') || document.querySelector('input[type="date"]'));

  // Selects
  const stateSel = findSelectByOptionText('select state');
  if (stateSel) (stateSel.value ? ok : empty).push('State');
  const distSel = findSelectByOptionText('select district');
  if (distSel) (distSel.value ? ok : empty).push('District');
  const placeSel = findSelectByOptionText('select one');
  if (placeSel) (placeSel.value ? ok : empty).push('Place to Visit');

  // Gender radio group — any of Male/Female/Other checked
  const genderChecked = ['male', 'female', 'other'].some(g => isRadioChecked(g));
  if (document.querySelector('input[type="radio"]')) {
    (genderChecked ? ok : empty).push('Gender');
  }

  // Referee + emergency
  const r = getRefereeInputs(), e = getEmergencyInputs();
  check('Referee 1 name',   r.names[0]);
  check('Referee 1 mobile', r.mobs[0]);
  check('Referee 2 name',   r.names[1]);
  check('Referee 2 mobile', r.mobs[1]);
  check('Emergency name',   e.name);
  check('Emergency mobile', e.mob);

  // File inputs
  const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
  const filesFilled = fileInputs.filter(f => f.files && f.files.length > 0).length;

  return { empty, ok, filesTotal: fileInputs.length, filesFilled };
}

// True if a radio whose label/value matches `text` (case-insensitive) is checked
function isRadioChecked(text) {
  const t = text.trim().toLowerCase();
  for (const radio of document.querySelectorAll('input[type="radio"]')) {
    const label = radio.closest('label')
      || (radio.id && document.querySelector(`label[for="${radio.id}"]`));
    const labelText = (label?.textContent || radio.nextSibling?.textContent || radio.value || '')
      .trim().toLowerCase();
    if ((labelText === t || (radio.value || '').toLowerCase() === t) && radio.checked) return true;
  }
  return false;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function fillByPlaceholder(placeholder, value) {
  if (!value) return 0;
  const el = document.querySelector(`input[placeholder="${placeholder}"], textarea[placeholder="${placeholder}"]`);
  if (!el) return 0;
  nativeSet(el, value);
  return 1;
}

// Find a select element whose first/placeholder option contains keyword
function findSelectByOptionText(keyword) {
  for (const sel of document.querySelectorAll('select')) {
    for (const opt of sel.options) {
      if (opt.text.toLowerCase().includes(keyword)) return sel;
    }
  }
  return null;
}

// Find any visible element whose text contains keyword (not an input itself)
function findElementContaining(keyword) {
  const kw = keyword.toLowerCase();
  for (const el of document.querySelectorAll('label, td, th, div, p, span, li')) {
    if (el.querySelector('input, select, textarea')) continue; // skip containers with inputs
    if (el.textContent.toLowerCase().includes(kw)) return el;
  }
  return null;
}

// Find the input nearest to an element whose text contains keyword
function findInputNearText(keyword) {
  const labelEl = findElementContaining(keyword);
  if (!labelEl) return null;

  // Try next siblings
  let sib = labelEl.nextElementSibling;
  for (let i = 0; i < 4 && sib; i++) {
    const inp = sib.matches('input,select') ? sib : sib.querySelector('input:not([type="radio"]):not([type="checkbox"]):not([type="file"]):not([type="hidden"])');
    if (inp) return inp;
    sib = sib.nextElementSibling;
  }
  // Try parent's next sibling (table cell pattern)
  const parentSib = labelEl.parentElement?.nextElementSibling;
  if (parentSib) {
    const inp = parentSib.matches('input') ? parentSib : parentSib.querySelector('input:not([type="radio"]):not([type="checkbox"]):not([type="file"]):not([type="hidden"])');
    if (inp) return inp;
  }
  // Try within same container
  const row = labelEl.closest('tr, [class*="row"]');
  if (row) {
    return row.querySelector('input:not([type="radio"]):not([type="checkbox"]):not([type="file"]):not([type="hidden"])');
  }
  return null;
}

// Click a radio whose label text exactly matches (case-insensitive)
function clickRadioByText(text) {
  const t = text.trim().toLowerCase();

  // Strategy 1: label text matches exactly
  for (const label of document.querySelectorAll('label')) {
    if (label.textContent.trim().toLowerCase() === t) {
      const radio = label.htmlFor
        ? document.getElementById(label.htmlFor)
        : label.querySelector('input[type="radio"]');
      if (radio) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
        radio.dispatchEvent(new Event('input',  { bubbles: true }));
        return 1;
      }
    }
  }

  // Strategy 2: radio's next text node matches
  for (const radio of document.querySelectorAll('input[type="radio"]')) {
    const adjacent = (radio.nextSibling?.textContent || radio.nextElementSibling?.textContent || '').trim().toLowerCase();
    if (adjacent === t || adjacent.startsWith(t)) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      return 1;
    }
  }

  // Strategy 3: radio value matches
  for (const radio of document.querySelectorAll('input[type="radio"]')) {
    if ((radio.value || '').toLowerCase() === t) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      return 1;
    }
  }

  return 0;
}

function selectOpt(selectEl, value) {
  const v = value.toLowerCase().trim();
  const opts = Array.from(selectEl.options);
  const opt = opts.find(o => o.text.toLowerCase().trim() === v)
           || opts.find(o => o.text.toLowerCase().includes(v))
           || opts.find(o => v.includes(o.text.toLowerCase().trim()) && o.text.length > 3);
  if (!opt) return false;
  selectEl.value = opt.value;
  selectEl.dispatchEvent(new Event('change', { bubbles: true }));
  selectEl.dispatchEvent(new Event('input',  { bubbles: true }));
  return true;
}

// Match a select option by a single keyword (for fuzzy place-name matching)
function selectOptByKeyword(selectEl, keyword) {
  const kw = keyword.toLowerCase();
  const opts = Array.from(selectEl.options);
  const opt = opts.find(o => o.text.toLowerCase().includes(kw));
  if (!opt) return false;
  selectEl.value = opt.value;
  selectEl.dispatchEvent(new Event('change', { bubbles: true }));
  selectEl.dispatchEvent(new Event('input',  { bubbles: true }));
  return true;
}

function fillDate(el, dob) {
  // dob from AI = DD/MM/YYYY — form expects DD-MM-YYYY
  const [dd, mm, yyyy] = dob.split('/');
  if (!dd || !mm || !yyyy) return;
  // Always set DD-MM-YYYY (what this form validates against)
  nativeSet(el, `${dd}-${mm}-${yyyy}`);
}

// ── File input filling ───────────────────────────────────────────────────────

var FILE_SLOT_KEYWORDS = { // var (not const) — safe for script re-injection
  passphoto : ['applicant photo', 'upload applicant'],
  medical   : ['medical', 'fitness'],
  affidavit : ['affidavit', 'self declaration', 'self decalaration'],
  aadhaar   : ['id card', 'upload id', 'aadhaar', 'aadhar'],
  character : ['character', 'verification certificate'],
};

function findFileInputByKeywords(keywords) {
  for (const input of document.querySelectorAll('input[type="file"]')) {
    // Walk up from each file input — stop as soon as the container
    // holds more than one file input (too broad to be specific)
    let el = input.parentElement;
    while (el) {
      const inputsHere = el.querySelectorAll('input[type="file"]').length;
      if (inputsHere > 1) break; // container is too wide — stop here
      const text = el.textContent.toLowerCase();
      if (keywords.some(kw => text.includes(kw))) return input;
      el = el.parentElement;
    }
  }
  return null;
}

function base64ToFile(data) {
  const bytes = atob(data.base64);
  const ab = new ArrayBuffer(bytes.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < bytes.length; i++) ia[i] = bytes.charCodeAt(i);
  return new File([ab], data.name, { type: data.mimeType });
}

function setFileOnInput(input, file) {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.dispatchEvent(new Event('input',  { bubbles: true }));
}

function fillFileInputs(filesPayload) {
  let filled = 0, skipped = 0;
  const skippedLabels = [];

  for (const [key, fileDatas] of Object.entries(filesPayload)) {
    const keywords = FILE_SLOT_KEYWORDS[key];
    if (!keywords) continue;
    const input = findFileInputByKeywords(keywords);
    if (!input) { skipped++; skippedLabels.push(key); continue; }

    // fileDatas is always an array — try each file until one is accepted
    const list = Array.isArray(fileDatas) ? fileDatas : [fileDatas];
    let placed = false;

    for (const fileData of list) {
      try {
        const file = base64ToFile(fileData);

        // Check accept attribute — skip mismatched types silently
        const accept = input.accept || '';
        if (accept && !isAccepted(file, accept)) continue;

        setFileOnInput(input, file);

        // Verify the browser actually accepted it (some inputs clear files on validation fail)
        if (input.files.length === 0) continue;

        placed = true;
        filled++;
        break;
      } catch (_) {
        // File caused an error — try next file in the list
      }
    }

    if (!placed) { skipped++; skippedLabels.push(key); }
  }

  let msg = `✓ Uploaded ${filled} file(s) to form!`;
  if (skipped > 0) msg += ` (${skipped} skipped — upload manually: ${skippedLabels.join(', ')})`;
  return { count: filled, message: msg };
}

// Check if a file's type/extension is accepted by the input's accept attribute
function isAccepted(file, accept) {
  return accept.split(',').map(s => s.trim()).some(token => {
    if (token === '*/*') return true;
    if (token.startsWith('.')) return file.name.toLowerCase().endsWith(token.toLowerCase());
    if (token.endsWith('/*')) return file.type.startsWith(token.replace('/*', '/'));
    return file.type === token;
  });
}

function nativeSet(el, value) {
  el.focus();
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  // Only the events React listens for. (Synthetic KeyboardEvents were dispatched
  // here before, but the site's CSP blocks inline handlers they trigger — noise
  // that isn't needed: React updates state from the 'input' event alone.)
  el.dispatchEvent(new Event('input',  { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.blur();
}
