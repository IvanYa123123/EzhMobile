// Заглушка сервера для jsdom-смоук-теста интерфейса.
//
// Отдаёт настоящую статику из assets/static и минимальный набор API с
// фиктивными данными (расписание на 3 недели, преподаватель, друзья).
// Никакого Python и Android не нужно — только Node.

import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.resolve(HERE, '..', '..', 'EzhAndroid', 'app', 'src', 'main', 'assets');
const STATIC = path.join(ASSETS, 'static');
const PORT = Number(process.env.EZH_TEST_PORT || 5099);
const GROUP = 'ПИН/б-24-2-о';
const GROUPS = [GROUP, 'ПИН/б-24-1-о', 'ИВТ/б-24-2-о'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function monday(offsetWeeks = 0) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const day = (now.getDay() + 6) % 7;
  return new Date(now.getTime() - day * 86400000 + offsetWeeks * 7 * 86400000);
}

function iso(date) {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function dayAt(offsetWeeks, dayIndex) {
  return new Date(monday(offsetWeeks).getTime() + dayIndex * 86400000);
}

function schedule() {
  const items = [];
  for (let week = 0; week < 3; week += 1) {
    for (let day = 0; day < 7; day += 1) {
      items.push({
        date: iso(dayAt(week, day)),
        n: 1,
        time_range: '08:30 - 10:00',
        lesson: 'Математический анализ',
        type_name: 'Лекция',
        teacher: 'Иванов Иван Иванович',
        location: 'А-101',
        subgroup: '0',
      });
    }
  }
  return items;
}

function teacherPairs() {
  const items = [];
  for (let day = 0; day < 7; day += 1) {
    items.push({
      date: iso(dayAt(0, day)),
      n: 2,
      time_range: '10:10 - 11:40',
      lesson: 'Практикум по математике',
      type_name: 'ПЗ',
      location: 'Б-202',
      groups: [GROUP],
    });
  }
  return items;
}

let nextFriendId = 1;
let nextTeacherId = 1;
const friends = [];
const tracked = [];
const tasks = [];
let nextTaskId = 1;

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function serveStatic(res, urlPath) {
  const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/static\//, '');
  if (!relative || relative.includes('..')) return sendText(res, 404, 'not found');
  const file = path.join(STATIC, relative);
  if (!existsSync(file) || !statSync(file).isFile()) return sendText(res, 404, 'not found');
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  res.end(readFileSync(file));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;

  if (req.method === 'GET' && (p === '/' || p.startsWith('/static/'))) {
    return serveStatic(res, p);
  }

  try {
    if (p === '/api/health') return sendJson(res, 200, { ok: true, version: '0.1.245' });

    if (p === '/api/groups') return sendJson(res, 200, GROUPS);

    if (p === '/api/groups/custom' && req.method === 'POST') {
      return sendJson(res, 200, { success: true });
    }

    if (p === '/api/tasks' && req.method === 'GET') {
      const start = url.searchParams.get('start');
      const end = url.searchParams.get('end');
      const list = tasks.filter((t) => (!start || t.date >= start) && (!end || t.date <= end));
      return sendJson(res, 200, list);
    }
    if (p === '/api/tasks' && req.method === 'POST') {
      const data = await readJson(req);
      const task = {
        id: nextTaskId,
        date: String(data.date || ''),
        text: String(data.text || ''),
        status: String(data.status || 'green'),
      };
      nextTaskId += 1;
      tasks.push(task);
      return sendJson(res, 200, { id: task.id });
    }
    if (p === '/api/task_dates') return sendJson(res, 200, [...new Set(tasks.map((t) => t.date))]);

    if (p === '/api/search' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { tasks: [], events: [], pairs: [], count: 0 });
      const low = q.toLowerCase();
      const foundTasks = tasks.filter((t) => t.text.toLowerCase().includes(low)).slice(0, 50);
      const group = (url.searchParams.get('group') || '').trim();
      let pairs = [];
      if (group && GROUPS.includes(group)) {
        const byKey = new Map();
        for (const item of schedule()) {
          const hay = [item.lesson, item.teacher, item.location, item.type_name].join('\n').toLowerCase();
          if (!hay.includes(low)) continue;
          const key = [item.lesson, item.time_range, item.type_name, item.teacher, item.location].join('|');
          if (!byKey.has(key)) {
            byKey.set(key, {
              date: item.date,
              time_range: item.time_range,
              lesson: item.lesson,
              type_name: item.type_name,
              teacher: item.teacher,
              location: item.location,
            });
          }
        }
        pairs = [...byKey.values()].slice(0, 50);
      }
      return sendJson(res, 200, {
        tasks: foundTasks,
        events: [],
        pairs,
        count: foundTasks.length + pairs.length,
      });
    }

    if (p === '/api/friends' && req.method === 'GET') return sendJson(res, 200, friends);
    if (p === '/api/friends' && req.method === 'POST') {
      const data = await readJson(req);
      const friend = {
        id: nextFriendId,
        name: String(data.name || ''),
        group: String(data.group || ''),
        subgroup: String(data.subgroup || '0'),
      };
      nextFriendId += 1;
      friends.push(friend);
      return sendJson(res, 200, { ...friend, success: true });
    }

    if (p === '/api/subjects' && req.method === 'GET') return sendJson(res, 200, {});
    if (p === '/api/custom_schedule' && req.method === 'GET') return sendJson(res, 200, []);
    if (p === '/api/labs' && req.method === 'GET') return sendJson(res, 200, {});
    if (p === '/api/lab_items' && req.method === 'GET') return sendJson(res, 200, {});

    if (p === '/api/teachers' && req.method === 'GET') {
      return sendJson(res, 200, [{ name: 'Абаев Евгений Александрович', slug: 'abaev-evgenij-aleksandrovich' }]);
    }
    if (p === '/api/teacher_schedule') return sendJson(res, 200, teacherPairs());

    if (p === '/api/tracked_teachers' && req.method === 'GET') return sendJson(res, 200, tracked);
    if (p === '/api/tracked_teachers' && req.method === 'POST') {
      const data = await readJson(req);
      const slug = String(data.slug || '').toLowerCase();
      const existing = tracked.find((t) => t.slug === slug);
      if (existing) return sendJson(res, 200, { ...existing, already: true });
      const teacher = { id: nextTeacherId, name: String(data.name || ''), slug };
      nextTeacherId += 1;
      tracked.push(teacher);
      return sendJson(res, 200, { ...teacher, already: false });
    }

    if (p === '/api/sync_info') return sendJson(res, 200, {
      schedule_updated_at: Math.floor(Date.now() / 1000) - 3600,
      teachers_updated_at: Math.floor(Date.now() / 1000) - 7200,
    });
    if (p === '/api/schedule_all') return sendJson(res, 200, schedule());
    if (p === '/api/schedule_sync') return sendJson(res, 200, schedule());

    if (p === '/api/moodle/status') return sendJson(res, 200, { logged_in: process.env.EZH_STUB_PRO === '1' });

    if (p === '/api/moodle/stats') {
        const data = process.env.EZH_STUB_PRO === '1' ? [{
            id: 101,
            name: 'Архитектура ЭВМ (ЛЗ)',
            assignments: [
                { id: 1, type: 'assign', name: 'Лабораторная 1', status: 'Ожидает', grade: '—', due: '05.03.2027', due_iso: '2027-03-05', grade_num: null },
                { id: 2, type: 'assign', name: 'Лабораторная 2', status: 'Сдано', grade: '5', due: '', due_iso: '', grade_num: 5 },
                { id: 3, type: 'quiz', name: 'Тест по лекциям', status: 'Тест', grade: '—', due: '01.03.2027', due_iso: '2027-03-01', grade_num: null },
                // Уже отправленная работа не должна попадать в «Предложения».
                { id: 4, type: 'assign', name: 'Лабораторная 3', status: 'На проверке', grade: '—', due: '20.02.2027', due_iso: '2027-02-20', grade_num: null },
            ],
        }] : [];
        return sendJson(res, 200, { data, timestamp: Math.floor(Date.now() / 1000), warnings: [], incomplete: false });
    }

    if (p === '/api/moodle/logout') return sendJson(res, 200, { success: true });

    return sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    return sendJson(res, 500, { error: String((e && e.message) || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`stub server: http://127.0.0.1:${PORT}`);
});
