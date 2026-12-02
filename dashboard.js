// EshyBrand LMS - learner dashboard

const SUPABASE_URL = 'https://pjytyuhpubzuxbftuyqz.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jgggDCLJA5EjSkhjnJ7hBQ_rr5nolsm';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const TYPE_NAMES = { workbook: 'Learner Workbook', summative_test: 'Summative Test' };

const BUCKET = 'task-uploads';
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB, matches the bucket limit

let currentUser = null;

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await sb.auth.signOut();
  window.location.href = 'index.html';
});

async function loadDashboard() {
  // 1. Make sure the learner is logged in
  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session) {
    window.location.href = 'login.html';
    return;
  }
  const user = sessionData.session.user;
  currentUser = user;

  // 2. Get the learner's profile (name and role)
  const { data: profile } = await sb
    .from('profiles')
    .select('full_name, role')
    .eq('id', user.id)
    .single();

  document.getElementById('userName').textContent =
    (profile && profile.full_name) || user.email;

  if (profile && profile.role === 'admin') {
    document.getElementById('adminLink').style.display = 'inline-block';
  }

  // 3. Get all documents, this learner's submissions and uploaded files
  const { data: docs, error: docError } = await sb
    .from('documents')
    .select('id, title, doc_type, created_at')
    .order('created_at', { ascending: true });

  const { data: subs } = await sb
    .from('submissions')
    .select('document_id, status')
    .eq('user_id', user.id);

  const { data: uploads } = await sb
    .from('task_uploads')
    .select('id, doc_id, file_name, file_path, file_size, uploaded_at')
    .eq('user_id', user.id)
    .order('uploaded_at', { ascending: true });

  const statusByDoc = {};
  (subs || []).forEach((s) => (statusByDoc[s.document_id] = s.status));

  const uploadsByDoc = {};
  (uploads || []).forEach((u) => {
    if (!uploadsByDoc[u.doc_id]) uploadsByDoc[u.doc_id] = [];
    uploadsByDoc[u.doc_id].push(u);
  });

  // 4. Show the documents
  const list = document.getElementById('docList');
  let notStarted = 0, inProgress = 0, submitted = 0;

  if (docError || !docs || docs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = docError
      ? 'Could not load documents. Please refresh the page.'
      : 'No documents have been uploaded yet. Please check back later.';
    list.appendChild(empty);
  } else {
    docs.forEach((d) => {
      const status = statusByDoc[d.id] || 'not_started';
      if (status === 'submitted') submitted++;
      else if (status === 'in_progress') inProgress++;
      else notStarted++;
      list.appendChild(buildCard(d, status, uploadsByDoc[String(d.id)] || []));
    });
  }

  document.getElementById('cNot').textContent = notStarted;
  document.getElementById('cProg').textContent = inProgress;
  document.getElementById('cDone').textContent = submitted;

  document.getElementById('loading').style.display = 'none';
  document.getElementById('content').style.display = 'block';
}

function buildCard(d, status, files) {
  const docId = String(d.id);

  const card = document.createElement('div');
  card.className = 'doc';

  const info = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = d.title;

  const badge = document.createElement('span');
  badge.className = 'badge';
  if (status === 'submitted') { badge.textContent = 'Submitted'; badge.classList.add('done'); }
  else if (status === 'in_progress') { badge.textContent = 'In progress'; badge.classList.add('progress'); }
  else { badge.textContent = 'Not started'; }
  title.appendChild(badge);

  const type = document.createElement('small');
  type.textContent = TYPE_NAMES[d.doc_type] || d.doc_type;

  info.appendChild(title);
  info.appendChild(type);

  // Buttons on the right: Upload files + Start/Continue/View
  const actions = document.createElement('div');
  actions.className = 'actions';

  const uploadBtn = document.createElement('button');
  uploadBtn.type = 'button';
  uploadBtn.className = 'btn';
  uploadBtn.textContent = 'Upload files';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.style.display = 'none';

  uploadBtn.addEventListener('click', () => fileInput.click());

  const link = document.createElement('a');
  link.className = 'btn fill';
  link.href = 'editor.html?doc=' + encodeURIComponent(d.id);
  link.textContent = status === 'submitted' ? 'View' : status === 'in_progress' ? 'Continue' : 'Start';

  actions.appendChild(uploadBtn);
  actions.appendChild(fileInput);
  actions.appendChild(link);

  // Uploads area under the card
  const uploads = document.createElement('div');
  uploads.className = 'uploads';

  const head = document.createElement('div');
  head.className = 'uploads-head';
  head.textContent = 'My uploaded files';

  const fileList = document.createElement('div');
  fileList.className = 'file-list';

  const msg = document.createElement('div');
  msg.className = 'upload-msg';

  uploads.appendChild(head);
  uploads.appendChild(fileList);
  uploads.appendChild(msg);

  const state = { files: files.slice() };

  function setMsg(text, kind) {
    msg.textContent = text || '';
    msg.className = 'upload-msg' + (kind ? ' ' + kind : '');
  }

  function renderFiles() {
    fileList.innerHTML = '';
    if (state.files.length === 0) {
      const none = document.createElement('div');
      none.className = 'file-none';
      none.textContent = 'No files uploaded yet.';
      fileList.appendChild(none);
      return;
    }
    state.files.forEach((f) => fileList.appendChild(buildFileRow(f)));
  }

  function buildFileRow(f) {
    const row = document.createElement('div');
    row.className = 'file-row';

    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = f.file_name;
    const size = document.createElement('small');
    size.textContent = formatSize(f.file_size);
    name.appendChild(size);

    const fileActions = document.createElement('div');
    fileActions.className = 'file-actions';

    const dl = document.createElement('button');
    dl.type = 'button';
    dl.textContent = 'Download';
    dl.addEventListener('click', async () => {
      // Open the tab straight away so mobile browsers do not block it
      const win = window.open('', '_blank');
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.file_path, 60);
      if (error || !data) {
        if (win) win.close();
        setMsg('Could not open that file. Please try again.', 'error');
        return;
      }
      if (win) win.location.href = data.signedUrl;
      else window.location.href = data.signedUrl;
    });

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'remove';
    rm.textContent = 'Remove';
    rm.addEventListener('click', async () => {
      if (!confirm('Remove "' + f.file_name + '"?')) return;
      const { error: storageError } = await sb.storage.from(BUCKET).remove([f.file_path]);
      if (storageError) {
        setMsg('Could not remove the file. Please try again.', 'error');
        return;
      }
      await sb.from('task_uploads').delete().eq('id', f.id);
      state.files = state.files.filter((x) => x.id !== f.id);
      renderFiles();
      setMsg('File removed.', 'ok');
    });

    fileActions.appendChild(dl);
    fileActions.appendChild(rm);
    row.appendChild(name);
    row.appendChild(fileActions);
    return row;
  }

  fileInput.addEventListener('change', async () => {
    const chosen = Array.from(fileInput.files);
    fileInput.value = '';
    if (chosen.length === 0) return;

    uploadBtn.disabled = true;
    let okCount = 0;
    const problems = [];

    for (let i = 0; i < chosen.length; i++) {
      const file = chosen[i];
      setMsg('Uploading ' + (i + 1) + ' of ' + chosen.length + ': ' + file.name + '...');

      if (file.size > MAX_FILE_SIZE) {
        problems.push(file.name + ' is bigger than 10 MB');
        continue;
      }

      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = currentUser.id + '/' + docId + '/' + Date.now() + '-' + safeName;

      const { error: upError } = await sb.storage.from(BUCKET).upload(path, file);
      if (upError) {
        problems.push(file.name + ' could not be uploaded');
        continue;
      }

      const { data: row, error: dbError } = await sb
        .from('task_uploads')
        .insert({
          user_id: currentUser.id,
          doc_id: docId,
          file_name: file.name,
          file_path: path,
          file_size: file.size
        })
        .select('id, doc_id, file_name, file_path, file_size, uploaded_at')
        .single();

      if (dbError || !row) {
        // Keep storage and table in step: remove the orphaned file
        await sb.storage.from(BUCKET).remove([path]);
        problems.push(file.name + ' could not be saved');
        continue;
      }

      state.files.push(row);
      okCount++;
      renderFiles();
    }

    uploadBtn.disabled = false;
    if (problems.length > 0) {
      setMsg((okCount ? okCount + ' uploaded. ' : '') + problems.join('; ') + '.', 'error');
    } else {
      setMsg(okCount + (okCount === 1 ? ' file' : ' files') + ' uploaded.', 'ok');
    }
  });

  renderFiles();

  card.appendChild(info);
  card.appendChild(actions);
  card.appendChild(uploads);
  return card;
}

function formatSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

loadDashboard();
