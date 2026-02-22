const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ── Persistence ──────────────────────────────────────────────────────────────
const DATA_DIR = path.join(__dirname, 'data', 'boards');
fs.mkdirSync(DATA_DIR, { recursive: true });

// boards: Map<boardId, { id, name, elements: Map<elemId, elem> }>
const boards = new Map();

// Debounce timers per board
const saveTimers = new Map();

function saveBoard(boardId) {
  clearTimeout(saveTimers.get(boardId));
  saveTimers.set(boardId, setTimeout(() => {
    const board = boards.get(boardId);
    if (!board) return;
    const data = {
      id: board.id,
      name: board.name,
      elements: Object.fromEntries(board.elements),
    };
    fs.writeFileSync(path.join(DATA_DIR, `${boardId}.json`), JSON.stringify(data, null, 2));
  }, 1000));
}

function loadBoards() {
  const files = fs.readdirSync(DATA_DIR).filter(f => f.endsWith('.json'));
  for (const file of files) {
    try {
      const raw = fs.readFileSync(path.join(DATA_DIR, file), 'utf8');
      const data = JSON.parse(raw);
      boards.set(data.id, {
        id: data.id,
        name: data.name,
        elements: new Map(Object.entries(data.elements || {})),
      });
    } catch (e) {
      console.error('Failed to load board file:', file, e.message);
    }
  }

  // Create default board if none exist
  if (boards.size === 0) {
    const id = uuidv4();
    const board = { id, name: 'Main Board', elements: new Map() };
    boards.set(id, board);
    saveBoard(id);
    // Flush immediately so the file exists on first start
    clearTimeout(saveTimers.get(id));
    const data = { id: board.id, name: board.name, elements: {} };
    fs.writeFileSync(path.join(DATA_DIR, `${id}.json`), JSON.stringify(data, null, 2));
  }
}

loadBoards();

function boardList() {
  return Array.from(boards.values()).map(b => ({ id: b.id, name: b.name }));
}

// ── Multer ────────────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: path.join(__dirname, 'public', 'uploads'),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, uuidv4() + ext);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Upload endpoint ───────────────────────────────────────────────────────────
app.post('/upload', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const boardId = req.body.boardId;
  const board = boards.get(boardId);
  if (!board) return res.status(400).json({ error: 'Invalid board' });

  const element = {
    id: uuidv4(),
    type: 'image',
    src: '/uploads/' + req.file.filename,
    x: req.body.x ? parseInt(req.body.x) : 100,
    y: req.body.y ? parseInt(req.body.y) : 100,
    width: 300,
    height: 'auto',
    zIndex: board.elements.size + 1,
  };

  board.elements.set(element.id, element);
  saveBoard(boardId);
  io.to(boardId).emit('element:added', element);
  res.json(element);
});

// ── Socket.io ─────────────────────────────────────────────────────────────────
function broadcastUserCount() {
  io.emit('user:count', io.engine.clientsCount);
}

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  broadcastUserCount();

  // ── Board management ───────────────────────────────────────────────────────

  socket.on('board:list', () => {
    socket.emit('board:list', boardList());
  });

  socket.on('board:create', ({ name }) => {
    const trimmed = (name || 'New Board').trim().slice(0, 80);
    const id = uuidv4();
    const board = { id, name: trimmed, elements: new Map() };
    boards.set(id, board);
    saveBoard(id);
    io.emit('board:list', boardList());
  });

  socket.on('board:rename', ({ boardId, name }) => {
    const board = boards.get(boardId);
    if (!board) return;
    board.name = (name || 'Board').trim().slice(0, 80);
    saveBoard(boardId);
    io.emit('board:list', boardList());
  });

  socket.on('board:delete', ({ boardId }) => {
    if (boards.size <= 1) {
      socket.emit('board:error', { message: 'Cannot delete the last board' });
      return;
    }
    boards.delete(boardId);
    try { fs.unlinkSync(path.join(DATA_DIR, `${boardId}.json`)); } catch (_) {}
    io.emit('board:list', boardList());

    // Kick any sockets still on this board to the first remaining board
    const fallback = boards.keys().next().value;
    io.sockets.sockets.forEach((s) => {
      if (s.boardId === boardId) {
        joinBoard(s, fallback);
      }
    });
  });

  socket.on('board:join', ({ boardId }) => {
    joinBoard(socket, boardId);
  });

  function joinBoard(s, boardId) {
    const board = boards.get(boardId);
    if (!board) return;
    if (s.boardId) s.leave(s.boardId);
    s.boardId = boardId;
    s.join(boardId);
    s.emit('board:init', Array.from(board.elements.values()));
  }

  // ── Element events (scoped to socket.boardId) ──────────────────────────────

  function getBoard() {
    return boards.get(socket.boardId);
  }

  socket.on('element:move', ({ id, x, y }) => {
    const board = getBoard();
    if (!board) return;
    const el = board.elements.get(id);
    if (!el) return;
    el.x = x;
    el.y = y;
    saveBoard(socket.boardId);
    socket.to(socket.boardId).emit('element:move', { id, x, y });
  });

  socket.on('element:resize', ({ id, width, height }) => {
    const board = getBoard();
    if (!board) return;
    const el = board.elements.get(id);
    if (!el) return;
    el.width = width;
    el.height = height;
    saveBoard(socket.boardId);
    socket.to(socket.boardId).emit('element:resize', { id, width, height });
  });

  socket.on('note:update', ({ id, text, color }) => {
    const board = getBoard();
    if (!board) return;
    const el = board.elements.get(id);
    if (!el || el.type !== 'note') return;
    if (text !== undefined) el.text = text;
    if (color !== undefined) el.color = color;
    saveBoard(socket.boardId);
    socket.to(socket.boardId).emit('note:update', { id, text, color });
  });

  socket.on('note:add', ({ x, y, color }) => {
    const board = getBoard();
    if (!board) return;
    const element = {
      id: uuidv4(),
      type: 'note',
      x: x || 200,
      y: y || 200,
      text: '',
      color: color || '#fef08a',
      width: 200,
      height: 200,
      zIndex: board.elements.size + 1,
    };
    board.elements.set(element.id, element);
    saveBoard(socket.boardId);
    io.to(socket.boardId).emit('element:added', element);
  });

  socket.on('text:add', ({ x, y, fontSize, color }) => {
    const board = getBoard();
    if (!board) return;
    const element = {
      id: uuidv4(),
      type: 'text',
      x: x || 200,
      y: y || 200,
      text: 'Double-click to edit',
      fontSize: fontSize || 24,
      color: color || '#1e293b',
      zIndex: board.elements.size + 1,
    };
    board.elements.set(element.id, element);
    saveBoard(socket.boardId);
    io.to(socket.boardId).emit('element:added', element);
  });

  socket.on('text:update', ({ id, text }) => {
    const board = getBoard();
    if (!board) return;
    const el = board.elements.get(id);
    if (!el || el.type !== 'text') return;
    el.text = text;
    saveBoard(socket.boardId);
    socket.to(socket.boardId).emit('text:update', { id, text });
  });

  socket.on('element:delete', ({ id }) => {
    const board = getBoard();
    if (!board) return;
    if (!board.elements.has(id)) return;
    board.elements.delete(id);
    saveBoard(socket.boardId);
    io.to(socket.boardId).emit('element:delete', { id });
  });

  socket.on('element:bringToFront', ({ id }) => {
    const board = getBoard();
    if (!board) return;
    const el = board.elements.get(id);
    if (!el) return;
    const maxZ = Math.max(...Array.from(board.elements.values()).map(e => e.zIndex || 1));
    el.zIndex = maxZ + 1;
    saveBoard(socket.boardId);
    socket.to(socket.boardId).emit('element:bringToFront', { id, zIndex: el.zIndex });
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    broadcastUserCount();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Whiteboard running at http://localhost:${PORT}`);
});
