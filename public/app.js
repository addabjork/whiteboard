/* ── Collaborative Whiteboard Client ── */

const socket = io();

// ── State ──────────────────────────────────────────────────────────────────
const state = {
  pan: { x: 0, y: 0 },
  zoom: 1,
  isPanning: false,
  panStart: { x: 0, y: 0 },
  noteMode: false,
  textMode: false,
  selectedColor: '#fef08a',
  contextTarget: null,
  userCount: 1,
  boardId: null,
  sidebarOpen: false,
};

// ── DOM ────────────────────────────────────────────────────────────────────
const container        = document.getElementById('canvas-container');
const canvas           = document.getElementById('canvas');
const btnNote          = document.getElementById('btn-note');
const noteColors       = document.getElementById('note-colors');
const btnText          = document.getElementById('btn-text');
const textOptions      = document.getElementById('text-options');
const textSizeEl       = document.getElementById('text-size');
const textColorEl      = document.getElementById('text-color');
const imageUpload      = document.getElementById('image-upload');
const contextMenu      = document.getElementById('context-menu');
const dropOverlay      = document.getElementById('drop-overlay');
const btnResetView     = document.getElementById('btn-reset-view');
const userCountEl      = document.getElementById('user-count');
const sidebar          = document.getElementById('sidebar');
const sidebarToggle    = document.getElementById('sidebar-toggle');
const btnNewBoard      = document.getElementById('btn-new-board');
const boardListEl      = document.getElementById('board-list');
const currentBoardName = document.getElementById('current-board-name');

// Create toast element
const toast = document.createElement('div');
toast.id = 'upload-toast';
document.body.appendChild(toast);

// ── Sidebar ────────────────────────────────────────────────────────────────
sidebarToggle.addEventListener('click', () => {
  state.sidebarOpen = !state.sidebarOpen;
  sidebar.classList.toggle('open', state.sidebarOpen);
  container.classList.toggle('sidebar-open', state.sidebarOpen);
  sidebarToggle.classList.toggle('active', state.sidebarOpen);
});

// ── Board management ───────────────────────────────────────────────────────
function loadBoardList(boards) {
  boardListEl.innerHTML = '';
  boards.forEach(({ id, name }) => {
    const li = document.createElement('li');
    li.className = 'board-item' + (id === state.boardId ? ' active' : '');
    li.dataset.id = id;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'board-item-name';
    nameSpan.textContent = name;
    li.appendChild(nameSpan);

    const actions = document.createElement('div');
    actions.className = 'board-item-actions';

    // Rename button
    const renameBtn = document.createElement('button');
    renameBtn.className = 'board-action-btn';
    renameBtn.title = 'Rename';
    renameBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      renameBoard(id, name);
    });
    actions.appendChild(renameBtn);

    // Delete button
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'board-action-btn danger';
    deleteBtn.title = 'Delete';
    deleteBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`;
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteBoard(id, name);
    });
    actions.appendChild(deleteBtn);

    li.appendChild(actions);

    li.addEventListener('click', () => joinBoard(id));
    boardListEl.appendChild(li);
  });
}

function joinBoard(boardId) {
  if (boardId === state.boardId) return;
  state.boardId = boardId;
  localStorage.setItem('lastBoardId', boardId);
  socket.emit('board:join', { boardId });
}

function createBoard() {
  const name = prompt('Board name:');
  if (name === null) return; // cancelled
  const trimmed = name.trim();
  if (!trimmed) return;
  socket.emit('board:create', { name: trimmed });
}

function renameBoard(boardId, currentName) {
  const name = prompt('New name:', currentName);
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed || trimmed === currentName) return;
  socket.emit('board:rename', { boardId, name: trimmed });
}

function deleteBoard(boardId, name) {
  if (!confirm(`Delete board "${name}"? This cannot be undone.`)) return;
  socket.emit('board:delete', { boardId });
}

btnNewBoard.addEventListener('click', createBoard);

// ── Canvas transform ───────────────────────────────────────────────────────
function applyTransform() {
  canvas.style.transform = `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom})`;
}

function canvasPoint(clientX, clientY) {
  const rect = container.getBoundingClientRect();
  return {
    x: (clientX - rect.left - state.pan.x) / state.zoom,
    y: (clientY - rect.top  - state.pan.y) / state.zoom,
  };
}

// ── Panning ────────────────────────────────────────────────────────────────
container.addEventListener('mousedown', (e) => {
  if (e.target !== container && e.target !== canvas) return;
  if (state.noteMode || state.textMode) return;
  state.isPanning = true;
  state.panStart = { x: e.clientX - state.pan.x, y: e.clientY - state.pan.y };
  container.classList.add('grabbing');
});

window.addEventListener('mousemove', (e) => {
  if (!state.isPanning) return;
  state.pan.x = e.clientX - state.panStart.x;
  state.pan.y = e.clientY - state.panStart.y;
  applyTransform();
});

window.addEventListener('mouseup', () => {
  state.isPanning = false;
  container.classList.remove('grabbing');
});

// ── Zoom ───────────────────────────────────────────────────────────────────
container.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = e.deltaY > 0 ? 0.9 : 1.1;
  const rect = container.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;

  const newZoom = Math.min(Math.max(state.zoom * delta, 0.1), 5);
  state.pan.x = mx - (mx - state.pan.x) * (newZoom / state.zoom);
  state.pan.y = my - (my - state.pan.y) * (newZoom / state.zoom);
  state.zoom = newZoom;
  applyTransform();
}, { passive: false });

btnResetView.addEventListener('click', () => {
  state.pan = { x: 0, y: 0 };
  state.zoom = 1;
  applyTransform();
});

// ── Text mode ──────────────────────────────────────────────────────────────
btnText.addEventListener('click', () => {
  state.textMode = !state.textMode;
  btnText.classList.toggle('active', state.textMode);
  textOptions.classList.toggle('hidden', !state.textMode);
  container.classList.toggle('text-mode', state.textMode);
  if (state.textMode && state.noteMode) {
    state.noteMode = false;
    btnNote.classList.remove('active');
    noteColors.classList.add('hidden');
    container.classList.remove('note-mode');
  }
});

// ── Note mode ──────────────────────────────────────────────────────────────
btnNote.addEventListener('click', (e) => {
  state.noteMode = !state.noteMode;
  btnNote.classList.toggle('active', state.noteMode);
  noteColors.classList.toggle('hidden', !state.noteMode);
  container.classList.toggle('note-mode', state.noteMode);
  if (state.noteMode && state.textMode) {
    state.textMode = false;
    btnText.classList.remove('active');
    textOptions.classList.add('hidden');
    container.classList.remove('text-mode');
  }
});

noteColors.addEventListener('click', (e) => {
  const swatch = e.target.closest('.color-swatch');
  if (!swatch) return;
  document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
  swatch.classList.add('selected');
  state.selectedColor = swatch.dataset.color;
});

document.querySelector('.color-swatch').classList.add('selected');

container.addEventListener('click', (e) => {
  if (e.target !== container && e.target !== canvas) return;

  if (state.noteMode) {
    const pt = canvasPoint(e.clientX, e.clientY);
    socket.emit('note:add', { x: pt.x - 100, y: pt.y - 100, color: state.selectedColor });
    state.noteMode = false;
    btnNote.classList.remove('active');
    noteColors.classList.add('hidden');
    container.classList.remove('note-mode');
    return;
  }

  if (state.textMode) {
    const pt = canvasPoint(e.clientX, e.clientY);
    socket.emit('text:add', {
      x: pt.x,
      y: pt.y,
      fontSize: parseInt(textSizeEl.value),
      color: textColorEl.value,
    });
    state.textMode = false;
    btnText.classList.remove('active');
    textOptions.classList.add('hidden');
    container.classList.remove('text-mode');
  }
});

// ── Image upload ───────────────────────────────────────────────────────────
imageUpload.addEventListener('change', async () => {
  for (const file of imageUpload.files) {
    await uploadImage(file);
  }
  imageUpload.value = '';
});

async function uploadImage(file, dropX, dropY) {
  showToast('Uploading…');
  const fd = new FormData();
  fd.append('image', file);
  fd.append('boardId', state.boardId);
  if (dropX !== undefined) {
    fd.append('x', Math.round(dropX));
    fd.append('y', Math.round(dropY));
  }
  try {
    const res = await fetch('/upload', { method: 'POST', body: fd });
    if (!res.ok) throw new Error('Upload failed');
    showToast('Image added!', 1500);
  } catch (err) {
    showToast('Upload failed: ' + err.message, 2000);
  }
}

// ── Drag-and-drop files onto the board ────────────────────────────────────
let dragCounter = 0;

window.addEventListener('dragenter', (e) => {
  if ([...e.dataTransfer.items].some(i => i.kind === 'file' && i.type.startsWith('image/'))) {
    dragCounter++;
    dropOverlay.classList.remove('hidden');
  }
});

window.addEventListener('dragleave', () => {
  dragCounter--;
  if (dragCounter <= 0) {
    dragCounter = 0;
    dropOverlay.classList.add('hidden');
  }
});

window.addEventListener('dragover', (e) => e.preventDefault());

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragCounter = 0;
  dropOverlay.classList.add('hidden');
  const pt = canvasPoint(e.clientX, e.clientY);
  for (const file of e.dataTransfer.files) {
    if (file.type.startsWith('image/')) {
      await uploadImage(file, pt.x, pt.y);
    }
  }
});

// ── Context menu ───────────────────────────────────────────────────────────
window.addEventListener('contextmenu', (e) => {
  const el = e.target.closest('.board-element');
  if (!el) { contextMenu.classList.add('hidden'); return; }
  e.preventDefault();
  state.contextTarget = el.dataset.id;
  contextMenu.style.left = e.clientX + 'px';
  contextMenu.style.top  = e.clientY + 'px';
  contextMenu.classList.remove('hidden');
});

window.addEventListener('click', (e) => {
  if (!contextMenu.contains(e.target)) {
    contextMenu.classList.add('hidden');
  }
});

document.getElementById('ctx-bring-front').addEventListener('click', () => {
  if (!state.contextTarget) return;
  socket.emit('element:bringToFront', { id: state.contextTarget });
  bringToFront(state.contextTarget);
  contextMenu.classList.add('hidden');
});

document.getElementById('ctx-delete').addEventListener('click', () => {
  if (!state.contextTarget) return;
  socket.emit('element:delete', { id: state.contextTarget });
  removeElement(state.contextTarget);
  contextMenu.classList.add('hidden');
});

// ── Toast ──────────────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg, duration = 0) {
  toast.textContent = msg;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  if (duration > 0) {
    toastTimer = setTimeout(() => toast.classList.remove('visible'), duration);
  }
}

// ── Element rendering ──────────────────────────────────────────────────────
function createElement(el) {
  if (el.type === 'image') return createImageEl(el);
  if (el.type === 'note')  return createNoteEl(el);
  if (el.type === 'text')  return createTextEl(el);
}

function createImageEl(el) {
  const wrap = document.createElement('div');
  wrap.className = 'board-element board-image';
  wrap.dataset.id = el.id;
  wrap.style.left   = el.x + 'px';
  wrap.style.top    = el.y + 'px';
  wrap.style.width  = el.width + 'px';
  wrap.style.zIndex = el.zIndex || 1;

  const img = document.createElement('img');
  img.src = el.src;
  img.draggable = false;
  wrap.appendChild(img);

  wrap.appendChild(resizeHandle());
  canvas.appendChild(wrap);
  makeDraggable(wrap, el.id);
  makeResizable(wrap, el.id);
  return wrap;
}

function createNoteEl(el) {
  const wrap = document.createElement('div');
  wrap.className = 'board-element board-note';
  wrap.dataset.id = el.id;
  wrap.style.left      = el.x + 'px';
  wrap.style.top       = el.y + 'px';
  wrap.style.width     = (el.width  || 200) + 'px';
  wrap.style.height    = (el.height || 200) + 'px';
  wrap.style.background = el.color || '#fef08a';
  wrap.style.zIndex    = el.zIndex || 1;

  const header = document.createElement('div');
  header.className = 'note-header';
  header.textContent = 'Note';
  wrap.appendChild(header);

  const body = document.createElement('textarea');
  body.className = 'note-body';
  body.value = el.text || '';
  body.placeholder = 'Write something…';
  wrap.appendChild(body);

  wrap.appendChild(resizeHandle());
  canvas.appendChild(wrap);

  let textTimer;
  body.addEventListener('input', () => {
    clearTimeout(textTimer);
    textTimer = setTimeout(() => {
      socket.emit('note:update', { id: el.id, text: body.value });
    }, 300);
  });

  body.addEventListener('mousedown', e => e.stopPropagation());

  makeDraggable(wrap, el.id, header);
  makeResizable(wrap, el.id);
  return wrap;
}

function createTextEl(el) {
  const div = document.createElement('div');
  div.className = 'board-element board-text';
  div.dataset.id = el.id;
  div.style.left     = el.x + 'px';
  div.style.top      = el.y + 'px';
  div.style.fontSize = (el.fontSize || 24) + 'px';
  div.style.color    = el.color || '#1e293b';
  div.style.zIndex   = el.zIndex || 1;
  div.textContent    = el.text || '';

  canvas.appendChild(div);
  makeDraggable(div, el.id);

  div.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    div.contentEditable = 'true';
    div.focus();
    const range = document.createRange();
    range.selectNodeContents(div);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });

  div.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      div.blur();
    }
    if (e.key === 'Escape') div.blur();
  });

  let textTimer;
  div.addEventListener('input', () => {
    clearTimeout(textTimer);
    textTimer = setTimeout(() => {
      socket.emit('text:update', { id: el.id, text: div.textContent });
    }, 300);
  });

  div.addEventListener('blur', () => {
    div.contentEditable = 'false';
    socket.emit('text:update', { id: el.id, text: div.textContent });
    if (!div.textContent.trim()) {
      socket.emit('element:delete', { id: el.id });
      removeElement(el.id);
    }
  });

  div.addEventListener('mousedown', (e) => {
    if (div.contentEditable === 'true') e.stopPropagation();
  });

  return div;
}

function resizeHandle() {
  const handle = document.createElement('div');
  handle.className = 'resize-handle';
  handle.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M 11 5 L 5 11 M 14 8 L 8 14 M 14 11 L 11 14" stroke="#64748b" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  return handle;
}

// ── Drag ───────────────────────────────────────────────────────────────────
function makeDraggable(el, id, handle) {
  const dragTarget = handle || el;
  let dragging = false;
  let startMouse, startEl;

  dragTarget.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.classList.contains('resize-handle') || e.target.closest('.resize-handle')) return;
    if (e.target.tagName === 'TEXTAREA') return;
    e.stopPropagation();
    dragging = true;
    startMouse = { x: e.clientX, y: e.clientY };
    startEl    = { x: parseFloat(el.style.left), y: parseFloat(el.style.top) };
    el.classList.add('selected');
    socket.emit('element:bringToFront', { id });
    bringToFront(id);
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = (e.clientX - startMouse.x) / state.zoom;
    const dy = (e.clientY - startMouse.y) / state.zoom;
    const x = startEl.x + dx;
    const y = startEl.y + dy;
    el.style.left = x + 'px';
    el.style.top  = y + 'px';
    socket.emit('element:move', { id, x, y });
  });

  window.addEventListener('mouseup', () => {
    if (dragging) el.classList.remove('selected');
    dragging = false;
  });
}

// ── Resize ─────────────────────────────────────────────────────────────────
function makeResizable(wrap, id) {
  const handle = wrap.querySelector('.resize-handle');
  let resizing = false;
  let startMouse, startSize;

  handle.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    resizing = true;
    startMouse = { x: e.clientX, y: e.clientY };
    startSize  = { w: wrap.offsetWidth, h: wrap.offsetHeight };
  });

  window.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const dx = (e.clientX - startMouse.x) / state.zoom;
    const dy = (e.clientY - startMouse.y) / state.zoom;
    const w = Math.max(80, startSize.w + dx);
    const h = Math.max(60, startSize.h + dy);
    wrap.style.width  = w + 'px';
    wrap.style.height = h + 'px';
    socket.emit('element:resize', { id, width: w, height: h });
  });

  window.addEventListener('mouseup', () => { resizing = false; });
}

// ── Element updates ─────────────────────────────────────────────────────────
function getEl(id) {
  return canvas.querySelector(`[data-id="${id}"]`);
}

function removeElement(id) {
  const el = getEl(id);
  if (el) el.remove();
}

function bringToFront(id, zIndex) {
  const el = getEl(id);
  if (!el) return;
  if (zIndex !== undefined) {
    el.style.zIndex = zIndex;
  } else {
    const all = canvas.querySelectorAll('.board-element');
    let max = 0;
    all.forEach(e => { max = Math.max(max, parseInt(e.style.zIndex) || 0); });
    el.style.zIndex = max + 1;
  }
}

// ── Socket events ───────────────────────────────────────────────────────────
socket.on('connect', () => {
  console.log('Connected to whiteboard');
  // Request board list; auto-join will happen in board:list handler
  socket.emit('board:list');
});

socket.on('board:list', (boards) => {
  loadBoardList(boards);

  // Auto-join on first connect (or after reconnect if not already on a board)
  if (!state.boardId && boards.length > 0) {
    const lastId = localStorage.getItem('lastBoardId');
    const target = boards.find(b => b.id === lastId) ? lastId : boards[0].id;
    state.boardId = target;
    localStorage.setItem('lastBoardId', target);
    socket.emit('board:join', { boardId: target });
  }

  // Update current board name label
  const current = boards.find(b => b.id === state.boardId);
  if (current) currentBoardName.textContent = current.name;

  // Refresh active highlight
  document.querySelectorAll('.board-item').forEach(li => {
    li.classList.toggle('active', li.dataset.id === state.boardId);
  });
});

socket.on('board:init', (elements) => {
  canvas.innerHTML = '';
  elements.forEach(el => createElement(el));
});

socket.on('board:error', ({ message }) => {
  alert(message);
});

socket.on('element:added', (el) => {
  if (!getEl(el.id)) createElement(el);
});

socket.on('element:move', ({ id, x, y }) => {
  const el = getEl(id);
  if (el) { el.style.left = x + 'px'; el.style.top = y + 'px'; }
});

socket.on('element:resize', ({ id, width, height }) => {
  const el = getEl(id);
  if (el) { el.style.width = width + 'px'; el.style.height = height + 'px'; }
});

socket.on('note:update', ({ id, text, color }) => {
  const el = getEl(id);
  if (!el) return;
  if (text !== undefined) {
    const ta = el.querySelector('textarea');
    if (ta && document.activeElement !== ta) ta.value = text;
  }
  if (color !== undefined) el.style.background = color;
});

socket.on('text:update', ({ id, text }) => {
  const el = getEl(id);
  if (el && document.activeElement !== el) el.textContent = text;
});

socket.on('element:delete', ({ id }) => removeElement(id));

socket.on('element:bringToFront', ({ id, zIndex }) => bringToFront(id, zIndex));

socket.on('disconnect', () => console.log('Disconnected'));

socket.on('user:count', (count) => {
  userCountEl.textContent = `● ${count}`;
});
