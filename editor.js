// EshyBrand LMS - document editor (keeps the Word document's own formatting)
// The cover picture (COVER_IMAGE) lives in cover.js, which loads before this file.

const SUPABASE_URL = 'https://pjytyuhpubzuxbftuyqz.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jgggDCLJA5EjSkhjnJ7hBQ_rr5nolsm';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const docId = new URLSearchParams(window.location.search).get('doc');
const editor = document.getElementById('editor');
const statusEl = document.getElementById('status');
const saveBtn = document.getElementById('saveBtn');
const submitBtn = document.getElementById('submitBtn');
const resetBtn = document.getElementById('resetBtn');

// How the Word file is drawn on the page
const DOCX_OPTIONS = {
  className: 'docx',
  inWrapper: true,
  ignoreWidth: false,
  ignoreHeight: false,
  ignoreFonts: false,
  breakPages: true,
  renderHeaders: true,
  renderFooters: true,
  renderFootnotes: true,
  renderEndnotes: true,
  useBase64URL: true
};

let user = null;
let docRow = null;
let dirty = false;
let saving = false;
let locked = false;

// HTML activity state
let htmlFrame = null;      // the sandboxed iframe (only for HTML documents)
let originalHtml = '';     // the untouched activity, used by "Start over"

function setStatus(text) { statusEl.textContent = text; }
function markDirty() { dirty = true; setStatus('Unsaved changes'); }

function lockEditor() {
  locked = true;
  editor.contentEditable = 'false';
  saveBtn.style.display = 'none';
  submitBtn.style.display = 'none';
  resetBtn.style.display = 'none';
  // Hide only the formatting buttons so zoom stays available when viewing
  document.getElementById('fmt').style.display = 'none';
  document.getElementById('banner').style.display = 'block';
  // Make the HTML activity read only too
  if (htmlFrame && htmlFrame.contentWindow) {
    htmlFrame.contentWindow.postMessage({ eshy: 'lock' }, '*');
  }
  setStatus('');
}

// Read a saved file fresh, so an old cached copy is never returned
async function fetchFresh(bucket, path) {
  try {
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 120);
    if (!error && data && data.signedUrl) {
      const sep = data.signedUrl.indexOf('?') === -1 ? '?' : '&';
      const r = await fetch(data.signedUrl + sep + 't=' + Date.now(), { cache: 'no-store' });
      if (r.ok) return await r.text();
    }
  } catch (e) { /* fall back below */ }
  const { data, error } = await sb.storage.from(bucket).download(path);
  if (error) throw error;
  return await data.text();
}

// Draw the original Word file with its real formatting
async function renderOriginal() {
  if (htmlFrame) {
    // HTML activity: put the untouched original back into the frame
    htmlFrame.srcdoc = withHelper(originalHtml);
    return;
  }
  const { data: blob, error } = await sb.storage.from('documents').download(docRow.file_path);
  if (error) throw error;
  editor.innerHTML = '';
  editor.classList.remove('legacy');
  editor.style.display = 'block';
  await docx.renderAsync(await blob.arrayBuffer(), editor, null, DOCX_OPTIONS);
}

// ---------- PDF documents (read only) ----------
async function showPdf() {
  const { data, error } = await sb.storage.from('documents').createSignedUrl(docRow.file_path, 3600);
  if (error) throw error;

  locked = true; // nothing to save for a PDF
  ['saveBtn', 'submitBtn', 'resetBtn', 'wordBtn', 'tools'].forEach((id) => {
    document.getElementById(id).style.display = 'none';
  });

  const open = document.createElement('a');
  open.className = 'btn fill';
  open.href = data.signedUrl;
  open.target = '_blank';
  open.rel = 'noopener';
  open.textContent = 'Open / download PDF';
  open.style.marginBottom = '10px';

  const frame = document.createElement('iframe');
  frame.src = data.signedUrl;
  frame.title = docRow.title;
  frame.style.cssText = 'width:100%;height:80vh;border:0;background:#fff';

  editor.contentEditable = 'false';
  editor.replaceChildren(open, frame);
  editor.style.display = 'block';
  document.getElementById('loading').style.display = 'none';
}

// ---------- Excel documents (download only, nothing is saved) ----------
async function showFile(ext) {
  const { data: blob, error } = await sb.storage.from('documents').download(docRow.file_path);
  if (error) throw error;

  locked = true; // nothing to save for these files
  ['saveBtn', 'submitBtn', 'resetBtn', 'wordBtn', 'tools'].forEach((id) => {
    document.getElementById(id).style.display = 'none';
  });

  const save = document.createElement('a');
  save.className = 'btn fill';
  save.href = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  save.download = (docRow.title.replace(/[^a-zA-Z0-9 _-]/g, '') || 'document') + '.' + ext;
  save.textContent = 'Download Excel file';
  save.style.marginBottom = '10px';

  const note = document.createElement('p');
  note.textContent = 'Download the file and open it in Excel or another spreadsheet app. It is not saved or submitted here.';
  note.style.marginBottom = '10px';

  editor.contentEditable = 'false';
  editor.replaceChildren(save, note);
  editor.style.display = 'block';
  document.getElementById('loading').style.display = 'none';
}

// ---------- HTML activities (can be saved and submitted) ----------

// This function runs INSIDE the activity page (it is copied into it).
// It captures a snapshot of everything the learner changed, and adds a plain
// "Answers submitted" list at the end of the saved copy.
function eshyHelper() {
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function clean(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }
  function labelFor(el) {
    var text = '';
    if (el.id) {
      var l = document.querySelector('label[for="' + el.id.replace(/"/g, '') + '"]');
      if (l) text = clean(l.textContent);
    }
    if (!text && el.getAttribute('aria-label')) text = clean(el.getAttribute('aria-label'));
    var t = (el.type || '').toLowerCase();
    if (!text && (t === 'radio' || t === 'checkbox')) {
      var box = el.closest('fieldset,li,.question,.quiz-question,.q,.card,div');
      if (box) text = clean(box.textContent).slice(0, 110);
    }
    if (!text) {
      var wrap = el.closest('label');
      if (wrap) text = clean(wrap.textContent).slice(0, 110);
    }
    if (!text && el.placeholder) text = clean(el.placeholder);
    if (!text && el.name) text = clean(el.name);
    if (!text && el.id) text = clean(el.id);
    if (!text) {
      var prev = el.previousElementSibling;
      if (prev) text = clean(prev.textContent).slice(0, 110);
    }
    return text || 'Answer';
  }

  function snap() {
    var fields = 0, filled = 0, rows = [];
    document.querySelectorAll('input,textarea,select').forEach(function (el) {
      var t = (el.type || '').toLowerCase();
      if (['button', 'submit', 'reset', 'hidden', 'file', 'password', 'image'].indexOf(t) !== -1) return;
      fields++;
      if (t === 'checkbox' || t === 'radio') {
        if (el.checked) {
          el.setAttribute('checked', 'checked');
          filled++;
          rows.push([labelFor(el), 'Selected' + (el.value && el.value !== 'on' ? ': ' + el.value : '')]);
        } else {
          el.removeAttribute('checked');
        }
      } else if (el.tagName === 'SELECT') {
        var chosen = [];
        for (var i = 0; i < el.options.length; i++) {
          var o = el.options[i];
          if (o.selected) { o.setAttribute('selected', 'selected'); chosen.push(clean(o.text)); }
          else { o.removeAttribute('selected'); }
        }
        if (el.selectedIndex > 0 || (chosen.length && el.value !== '')) {
          filled++;
          rows.push([labelFor(el), chosen.join(', ')]);
        }
      } else {
        el.setAttribute('value', el.value);
        if (el.tagName === 'TEXTAREA') el.textContent = el.value;
        if (el.value.trim() !== '') {
          filled++;
          rows.push([labelFor(el), el.value]);
        }
      }
    });

    var copy = document.documentElement.cloneNode(true);
    var h = copy.querySelector('#eshy-helper'); if (h) h.remove();
    var old = copy.querySelector('#eshy-summary'); if (old) old.remove();

    var sum = '<div id="eshy-summary" style="margin:30px auto 20px;max-width:900px;padding:16px;border:2px solid #2563eb;border-radius:10px;background:#f8fafc;color:#111;font-family:Arial,sans-serif;font-size:15px">' +
      '<h2 style="margin:0 0 10px;font-size:18px;color:#14306b">Answers submitted (' + filled + ')</h2>';
    if (!rows.length) {
      sum += '<p>No typed or selected answers were found in this activity.</p>';
    } else {
      sum += '<table style="width:100%;border-collapse:collapse">';
      rows.forEach(function (r) {
        sum += '<tr><td style="border:1px solid #cbd5e1;padding:6px;vertical-align:top;width:50%">' + esc(r[0]) +
               '</td><td style="border:1px solid #cbd5e1;padding:6px;vertical-align:top;white-space:pre-wrap"><b>' + esc(r[1]) + '</b></td></tr>';
      });
      sum += '</table>';
    }
    sum += '</div>';

    var body = copy.querySelector('body');
    if (body) body.insertAdjacentHTML('beforeend', sum);
    return { html: '<!DOCTYPE html>' + copy.outerHTML, fields: fields, filled: filled };
  }

  function lock() {
    document.querySelectorAll('input,textarea,select,button').forEach(function (el) { el.disabled = true; });
    document.querySelectorAll('[contenteditable]').forEach(function (el) { el.setAttribute('contenteditable', 'false'); });
  }

  // Remove the answers list when a saved copy is reopened for editing
  var s = document.getElementById('eshy-summary'); if (s) s.remove();

  window.addEventListener('message', function (e) {
    var d = e.data; if (!d || !d.eshy) return;
    if (d.eshy === 'getSnapshot') {
      var r;
      try { r = snap(); } catch (err) { r = { html: '', fields: 0, filled: 0, error: String(err) }; }
      parent.postMessage({ eshy: 'snapshot', id: d.id, html: r.html, fields: r.fields, filled: r.filled, error: r.error || '' }, '*');
    }
    if (d.eshy === 'lock') lock();
  });
  function tell() { parent.postMessage({ eshy: 'dirty' }, '*'); }
  ['input', 'change', 'click', 'keyup'].forEach(function (n) { document.addEventListener(n, tell, true); });
}

const HELPER_SCRIPT = '<script id="eshy-helper">(' + eshyHelper.toString() + ')();<' + '/script>';

// Put the helper script into the activity's HTML
function withHelper(html) {
  const i = html.lastIndexOf('</body>');
  return i === -1 ? html + HELPER_SCRIPT : html.slice(0, i) + HELPER_SCRIPT + html.slice(i);
}

// Ask the activity page for a snapshot of the learner's answers
function getFrameSnapshot() {
  return new Promise((resolve, reject) => {
    if (!htmlFrame || !htmlFrame.contentWindow) return reject(new Error('The activity is not open'));
    const id = String(Math.random());
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('The activity did not answer. Please try again.'));
    }, 8000);
    function onMessage(e) {
      if (e.source !== htmlFrame.contentWindow) return;
      const d = e.data;
      if (!d || d.eshy !== 'snapshot' || d.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (d.error || !d.html) return reject(new Error('Could not read the activity: ' + (d.error || 'empty')));
      resolve({ html: d.html, fields: d.fields, filled: d.filled });
    }
    window.addEventListener('message', onMessage);
    htmlFrame.contentWindow.postMessage({ eshy: 'getSnapshot', id: id }, '*');
  });
}

// Tell the page when the learner changes something inside the activity
window.addEventListener('message', (e) => {
  if (!htmlFrame || e.source !== htmlFrame.contentWindow) return;
  const d = e.data;
  if (d && d.eshy === 'dirty' && !locked) markDirty();
});

async function showHtml(ext) {
  // The learner's earlier saved copy, if there is one
  const { data: sub } = await sb.from('submissions').select('*')
    .eq('user_id', user.id).eq('document_id', docId).maybeSingle();

  const { data: blob, error } = await sb.storage.from('documents').download(docRow.file_path);
  if (error) throw error;
  originalHtml = await blob.text();

  let startHtml = originalHtml;
  if (sub && sub.file_path) {
    try { startHtml = await fetchFresh('submissions', sub.file_path); } catch (e) { startHtml = originalHtml; }
  }

  // Word-only buttons are not needed here
  ['wordBtn', 'tools'].forEach((id) => {
    document.getElementById(id).style.display = 'none';
  });

  const download = document.createElement('a');
  download.className = 'btn fill';
  download.href = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  download.download = (docRow.title.replace(/[^a-zA-Z0-9 _-]/g, '') || 'document') + '.' + ext;
  download.textContent = 'Download this page';
  download.style.marginBottom = '10px';

  const note = document.createElement('p');
  note.textContent = 'Press Save to keep your answers. Press Submit to send them to your facilitator.';
  note.style.marginBottom = '10px';

  const frame = document.createElement('iframe');
  // Scripts may run, but WITHOUT allow-same-origin they cannot reach the learner's login.
  // Never add allow-same-origin here.
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-downloads');
  frame.title = docRow.title;
  frame.style.cssText = 'width:100%;height:80vh;border:0;background:#fff';
  frame.addEventListener('load', () => {
    if (locked && frame.contentWindow) frame.contentWindow.postMessage({ eshy: 'lock' }, '*');
  });
  frame.srcdoc = withHelper(startHtml);
  htmlFrame = frame;

  editor.contentEditable = 'false';
  editor.replaceChildren(download, note, frame);
  editor.style.display = 'block';
  document.getElementById('loading').style.display = 'none';

  if (sub && sub.status === 'submitted') {
    lockEditor();
  } else {
    setStatus(sub ? 'Saved' : 'Not saved yet');
  }
}

// ---------- Cover page background ----------
// Temporary check message so we can see what happened to the cover
function coverNote(text) {
  let note = document.getElementById('coverNote');
  if (!note) {
    note = document.createElement('div');
    note.id = 'coverNote';
    note.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:20;background:#111;color:#fff;padding:6px 10px;border-radius:6px;font-size:13px';
    document.body.appendChild(note);
  }
  note.textContent = 'Cover v2: ' + text;
}

// docx-preview cannot draw grouped pictures (the full-page cover design), so
// COVER_IMAGE (a flat copy of that design, in cover.js) is placed behind the first page.
async function addCover() {
  const page = editor.querySelector('section.docx');
  if (!page) return coverNote('no Word page found on screen');
  if (page.style.backgroundImage) return coverNote('already added');
  try {
    const original = await sb.storage.from('documents').download(docRow.file_path);
    if (original.error) return coverNote('could not read the Word file: ' + original.error.message);
    const zip = await JSZip.loadAsync(await original.data.arrayBuffer());
    const xml = await zip.file('word/document.xml').async('string');
    const start = xml.slice(0, 30000);
    if (!start.includes('<wpg:wgp') || !start.includes('behindDoc="1"')) return coverNote('this document has no grouped cover');

    const url = COVER_IMAGE;
    page.style.backgroundImage = 'url("' + url + '")';
    page.style.backgroundRepeat = 'no-repeat';
    page.style.backgroundPosition = 'top center';
    page.style.backgroundSize = '100% auto';
    coverNote('added');
  } catch (err) {
    coverNote('error: ' + err.message);
  }
}

// Open the learner's previously saved copy
function loadSaved(html) {
  editor.innerHTML = DOMPurify.sanitize(html, { ADD_TAGS: ['style'], FORCE_BODY: true });
  editor.classList.toggle('legacy', !editor.querySelector('.docx-wrapper'));
  editor.style.display = 'block';
}

async function init() {
  const { data: s } = await sb.auth.getSession();
  if (!s.session) return (window.location.href = 'login.html');
  user = s.session.user;
  if (!docId) return (window.location.href = 'dashboard.html');

  const { data: d, error: dErr } = await sb.from('documents').select('*').eq('id', docId).single();
  if (dErr || !d) {
    document.getElementById('loading').textContent = 'Document not found.';
    return;
  }
  docRow = d;
  document.getElementById('docTitle').textContent = d.title;
  document.title = d.title + ' - EshyBrand LMS';

  if (/\.pdf$/i.test(d.file_path)) {
    try {
      await showPdf();
    } catch (err) {
      document.getElementById('loading').textContent = 'Could not open the document: ' + err.message;
    }
    return;
  }

  const ext = d.file_path.split('.').pop().toLowerCase();

  if (['html', 'htm'].includes(ext)) {
    try {
      await showHtml(ext);
    } catch (err) {
      document.getElementById('loading').textContent = 'Could not open the document: ' + err.message;
    }
    return;
  }

  if (['xlsx', 'xls'].includes(ext)) {
    try {
      await showFile(ext);
    } catch (err) {
      document.getElementById('loading').textContent = 'Could not open the document: ' + err.message;
    }
    return;
  }

  const { data: sub } = await sb.from('submissions').select('*')
    .eq('user_id', user.id).eq('document_id', docId).maybeSingle();

  try {
    if (sub && sub.file_path) {
      loadSaved(await fetchFresh('submissions', sub.file_path));
    } else {
      await renderOriginal();
    }
    await addCover();
  } catch (err) {
    document.getElementById('loading').textContent = 'Could not open the document: ' + err.message;
    return;
  }

  document.getElementById('loading').style.display = 'none';

  // Start fitted to the screen on phones
  if (window.matchMedia('(max-width:700px)').matches) fitZoom();

  if (sub && sub.status === 'submitted') {
    lockEditor();
  } else {
    setStatus(sub ? 'Saved' : 'Not saved yet');
    editor.addEventListener('input', markDirty);
  }
}

// ---------- Save and submit ----------
async function save(status, silent) {
  if (saving || locked) return false;
  saving = true;
  if (!silent) saveBtn.disabled = true;
  setStatus('Saving...');

  function done() {
    saving = false;
    saveBtn.disabled = false;
  }

  // What gets saved: the learner's answers from the HTML activity, or the Word editor
  let content;
  let counts = null;
  try {
    if (htmlFrame) {
      const snap = await getFrameSnapshot();
      content = snap.html;
      counts = snap;
    } else {
      content = editor.innerHTML;
    }
  } catch (err) {
    done();
    setStatus('Save failed: ' + err.message);
    return false;
  }

  // Warn before submitting an activity with no detected answers
  if (counts && status === 'submitted' && counts.filled === 0) {
    const ok = confirm('No typed or selected answers were detected in this activity. Submit anyway?');
    if (!ok) { done(); setStatus('Not submitted'); return false; }
  }

  const path = user.id + '/' + docId + '.html';
  const blob = new Blob([content], { type: 'text/html' });

  const { error: upErr } = await sb.storage.from('submissions').upload(path, blob, {
    upsert: true,
    cacheControl: '0',
    contentType: 'text/html'
  });
  let dbErr = null;
  if (!upErr) {
    const res = await sb.from('submissions').upsert({
      user_id: user.id,
      document_id: docId,
      file_path: path,
      status: status,
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id,document_id' });
    dbErr = res.error;
  }

  done();

  if (upErr || dbErr) {
    setStatus('Save failed: ' + (upErr || dbErr).message);
    return false;
  }
  dirty = false;
  let msg = 'Saved at ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (counts) msg += ' - ' + counts.filled + ' answer' + (counts.filled === 1 ? '' : 's') + ' captured';
  setStatus(msg);
  return true;
}

saveBtn.addEventListener('click', () => save('in_progress', false));

submitBtn.addEventListener('click', async () => {
  if (!confirm('Submit this document? You will not be able to edit it after submitting.')) return;
  submitBtn.disabled = true;
  if (await save('submitted', false)) {
    lockEditor();
    alert('Your work has been submitted.');
    window.location.href = 'dashboard.html';
  } else {
    submitBtn.disabled = false;
  }
});

// Start over: replace the saved copy with a fresh copy of the original document
resetBtn.addEventListener('click', async () => {
  if (!confirm('Start over? Everything you typed in this document will be replaced with the original blank document.')) return;
  setStatus('Reloading original...');
  try {
    await renderOriginal();
    if (!htmlFrame) await addCover();
    if (fitMode) fitZoom();
    markDirty();
  } catch (err) {
    setStatus('Could not reload: ' + err.message);
  }
});

// Autosave every minute when there are changes
setInterval(() => { if (dirty && !locked) save('in_progress', true); }, 60000);

// Warn before leaving with unsaved changes
window.addEventListener('beforeunload', (e) => {
  if (dirty && !locked) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Toolbar (formatting buttons only) ----------
document.querySelectorAll('#fmt button').forEach((b) => {
  b.addEventListener('mousedown', (e) => {
    e.preventDefault(); // keep the text selection
    document.execCommand(b.dataset.cmd);
    markDirty();
  });
});

// ---------- Zoom ----------
// Zoom is applied to #editor itself (not the .docx-wrapper inside it),
// so the zoom style is never part of editor.innerHTML and never gets saved.
let zoomLevel = 1;
let fitMode = false;

function applyZoom(z) {
  zoomLevel = Math.min(3, Math.max(0.3, z));
  editor.style.zoom = zoomLevel;
}

function fitZoom() {
  fitMode = true;
  editor.style.zoom = 1; // measure at 100%
  const page = editor.parentElement;
  const cs = getComputedStyle(page);
  const available = page.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);

  let natural = 0;
  const wrapper = editor.querySelector('.docx-wrapper');
  if (wrapper) {
    const pad = parseFloat(getComputedStyle(wrapper).paddingLeft) || 0;
    wrapper.querySelectorAll('section').forEach((s) => {
      natural = Math.max(natural, s.offsetWidth + pad * 2);
    });
  }
  if (!natural) natural = editor.scrollWidth;

  applyZoom(natural > 0 ? Math.min(1, available / natural) : 1);
}

document.getElementById('zIn').addEventListener('click', () => { fitMode = false; applyZoom(zoomLevel + 0.1); });
document.getElementById('zOut').addEventListener('click', () => { fitMode = false; applyZoom(zoomLevel - 0.1); });
document.getElementById('zFit').addEventListener('click', fitZoom);

// Keep "fit" in effect when the phone is rotated or the window resized
window.addEventListener('resize', () => { if (fitMode) fitZoom(); });

// ---------- Download as Word ----------
// Word does not show pictures embedded as "data:" links in an HTML .doc file,
// so each picture is packed into the file as a separate part (MHTML).
function toBase64(text) {
  let bin = '';
  new TextEncoder().encode(text).forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}
const wrap76 = (s) => s.replace(/.{76}/g, '$&\r\n');

function buildWordFile(title) {
  const copy = editor.cloneNode(true);
  const shown = editor.querySelectorAll('img');
  const boundary = '----=_EshyBrandPart';
  const parts = [];

  copy.querySelectorAll('img').forEach((img, i) => {
    // Give Word the size the picture has on screen
    if (shown[i].offsetWidth) {
      img.setAttribute('width', shown[i].offsetWidth);
      img.setAttribute('height', shown[i].offsetHeight);
      img.style.width = shown[i].offsetWidth + 'px';
      img.style.height = shown[i].offsetHeight + 'px';
    }
    const m = /^data:([^;,]*);base64,(.*)$/s.exec(img.getAttribute('src') || '');
    if (!m) return;
    const location = 'file:///C:/eshybrand/image' + i;
    img.setAttribute('src', location);
    parts.push('--' + boundary + '\r\nContent-Location: ' + location +
      '\r\nContent-Type: ' + (m[1] || 'image/png') +
      '\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrap76(m[2]) + '\r\n');
  });

  const html =
    '<html xmlns:o="urn:schemas-microsoft-com:office:office" ' +
    'xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' +
    '<head><meta charset="utf-8"><title>' + title.replace(/[<>&]/g, '') + '</title></head><body>' +
    copy.innerHTML + '</body></html>';

  return 'MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="' + boundary + '"\r\n\r\n' +
    '--' + boundary + '\r\nContent-Location: file:///C:/eshybrand/document.htm' +
    '\r\nContent-Type: text/html; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
    wrap76(toBase64(html)) + '\r\n' + parts.join('') + '--' + boundary + '--\r\n';
}

document.getElementById('wordBtn').addEventListener('click', () => {
  const blob = new Blob([buildWordFile(docRow.title)], { type: 'application/msword' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = docRow.title.replace(/[^a-zA-Z0-9 _-]/g, '') + '.doc';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

init();
