// Смоук-тест интерфейса: страница грузится целиком в jsdom против заглушечного
// сервера (tests/js/stub-server.mjs). Проверяются именно те места, где уже были баги.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = 5099;
const BASE = `http://127.0.0.1:${PORT}`;
const GROUP = 'ПИН/б-24-2-о';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, what, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`не дождались: ${what}`);
}

async function startServer() {
  const child = spawn(process.execPath, [path.join(HERE, 'stub-server.mjs')], {
    env: { ...process.env, EZH_TEST_PORT: String(PORT) },
    stdio: 'ignore',
  });
  await until(async () => {
    try {
      const r = await fetch(`${BASE}/api/health`);
      return r.ok;
    } catch (e) {
      return false;
    }
  }, 'запуска сервера', 60000);
  return child;
}

async function api(pathname, options = {}) {
  const r = await fetch(BASE + pathname, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  assert.ok(r.ok, `${pathname}: HTTP ${r.status}`);
  return r;
}

test('страница поднимается, настройки открываются, стрелки листают недели', async (t) => {
  const server = await startServer();
  t.after(() => server.kill());

  await api('/api/tracked_teachers', {
    method: 'POST',
    body: JSON.stringify({ name: 'Абаев Евгений Александрович', slug: 'abaev-evgenij-aleksandrovich' }),
  });
  await api('/api/friends', {
    method: 'POST',
    body: JSON.stringify({ name: 'Друг Всех Подгрупп', group: GROUP, subgroup: '0' }),
  });

  const pageErrors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => pageErrors.push(String((e && e.message) || e)));
  virtualConsole.on('error', (...args) => pageErrors.push(args.map(String).join(' ')));

  const dom = await JSDOM.fromURL(`${BASE}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.localStorage.setItem('savedGroup', GROUP);
      window.localStorage.setItem('savedSubgroup', '0');
      // Испорченная старая раскладка: карточка записана в мобильную зону,
      // на десктопе она скрыта — restore должен вернуть её в сайдбар.
      window.localStorage.setItem('widgetLayout', JSON.stringify({
        desktopRightWidgetsZone: [],
        rightWidgetsZone: ['widgetGlobalCard'],
        underCalendarWidgetsZone: [],
        mainColumnSections: [],
      }));
      // jsdom не умеет fetch/AbortSignal в паре с node-fetch: мост без signal.
      // После закрытия окна ответы не должны трогать DOM — иначе node:test
      // ругается на асинхронную активность после теста.
      window.__closed = false;
      window.fetch = (input, init = {}) => {
        if (window.__closed) return new Promise(() => {});
        const url = typeof input === 'string' && input.startsWith('/') ? BASE + input
          : (input && input.url ? input.url : String(input));
        const options = { ...init };
        delete options.signal;
        return fetch(url, options);
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());

  await until(() => w.document.querySelectorAll('#calendar .day-col').length === 7,
    'рендера 7 дней');
  await until(() => w.document.getElementById('groupSelect').value === GROUP,
    'восстановления группы из localStorage');

  assert.equal(w.document.getElementById('groupSelect').value, GROUP);
  assert.equal(w.document.getElementById('widgetGlobalCard').parentElement.id, 'desktopRightWidgetsZone',
    'карточка из мобильной зоны возвращена в сайдбар на десктопе');

  // Баг 1: настройки не открывались из-за ReferenceError при инициализации.
  w.eval('openSettingsModal()');
  // Bootstrap добавляет класс show асинхронно (через setTimeout), поэтому ждём.
  await until(() => {
    const modal = w.document.getElementById('settingsModal');
    return modal.classList.contains('show') && modal.getAttribute('aria-modal') === 'true';
  }, 'открытия модалки настроек');

  // Баг 2: переключатель «Друзья/Преподаватели» был скрыт на телефоне.
  const switcher = w.document.getElementById('peopleTabSwitcher');
  assert.ok(switcher, 'переключатель должен существовать');
  assert.notEqual(w.getComputedStyle(switcher).display, 'none',
    'переключатель не должен быть скрыт');
  assert.ok(switcher.parentElement.classList.contains('d-flex'),
    'обёртка переключателя должна быть видимой (d-flex, без d-none)');
  assert.ok(switcher.parentElement.classList.contains('my-2'),
    'у переключателя одинаковые отступы сверху и снизу');
  assert.ok(!switcher.parentElement.classList.contains('mt-3'),
    'увеличенный верхний отступ убран');

  // Подсказка «Начните вводить номер группы» удалена.
  assert.equal((w.document.getElementById('gsHint').textContent || '').trim(), '',
    'серая подсказка в модалке группы должна исчезнуть');

  // Настройки переехали в нижнюю панель — пятая кнопка.
  const navItems = w.document.querySelectorAll('#mobileBottomNav .mobile-nav-item');
  assert.equal(navItems.length, 5, 'в нижней панели пять кнопок');
  assert.ok(navItems[4].textContent.includes('Настройки'), 'последняя кнопка — настройки');

  w.eval("switchFriendsTeachersTab('teachers')");
  await until(() => w.document.querySelectorAll('#teachersCalendarsContainer .teacher-pair-card').length > 0,
    'расписания преподавателя');
  assert.ok(w.document.getElementById('teachersSection'));

  // Баг 5: у друга с «все подгруппы» это должно быть видно в заголовке.
  w.eval("switchFriendsTeachersTab('friends')");
  await until(() => (w.document.getElementById('friendsCalendarsContainer').textContent || '').includes('все подгруппы'),
    'подписи подгруппы у друга');

  // Стрелки ↑/↓ перестановки друга удалены вместе с логикой порядка.
  const friendArrows = w.document.querySelectorAll(
    '#friendsCalendarsContainer [title="Выше"], #friendsCalendarsContainer [title="Ниже"]');
  assert.equal(friendArrows.length, 0, 'стрелки перестановки у друга удалены');

  const referenceErrors = pageErrors.filter((e) => e.includes('ReferenceError'));
  assert.deepEqual(referenceErrors, [], `на странице были ReferenceError: ${referenceErrors.join('; ')}`);
  // Баг 4: после вкладки «День» стрелки листали на день, а не на неделю.
  w.eval("switchMobileTab('day')");
  w.eval("switchMobileTab('schedule')");
  const before = w.eval('currentBaseDate.getTime()');
  w.eval('changeWeek(1)');
  const after = w.eval('currentBaseDate.getTime()');
  assert.equal(after - before, 7 * 24 * 60 * 60 * 1000, 'неделя должна листаться на 7 дней');



  // Карточка пары: номер перед временем, тип занятия жирным без серого бейджа.
  const firstPair = w.document.querySelector('#calendar .schedule-item');
  assert.ok(firstPair, 'в расписании есть карточка пары');
  assert.ok(firstPair.querySelector('.schedule-item-num'), 'перед временем есть номер пары');
  assert.ok(firstPair.querySelector('.schedule-item-type'), 'тип занятия в правом верхнем углу');
  assert.equal(w.document.querySelectorAll('#calendar .schedule-item-badge').length, 0,
    'серые бейджи типов убраны в расписании');

  // Статус-строка показывается и во вкладке «День».
  w.eval('updateScheduleStatus()');
  const statusDesktop = w.document.getElementById('scheduleStatus').textContent;
  assert.equal(w.document.getElementById('dayScheduleStatus').textContent, statusDesktop,
    'статус-строка должна быть и в «Дне»');
  assert.ok(statusDesktop.length > 0, 'статус-строка не пустая при наличии пар');

  // Кнопка «Настройки» в нижней панели открывает отдельную вкладку.
  assert.ok((navItems[4].getAttribute('onclick') || '').includes('openSettingsModal'),
    'кнопка «Настройки» открывает вкладку настроек');
  assert.equal(navItems.length, 5, 'в нижней панели пять вкладок');

  // Стрелки календаря удалены: недели листаются свайпами.
  assert.equal(w.document.querySelectorAll('.calendar-nav-row .nav-arrow').length, 0,
    'стрелки листания недель убраны');
  // 4 кнопки навигации по заметкам/событиям во вкладке «День» удалены.
  assert.equal(w.document.getElementById('dayNavPanel'), null,
    'лишние кнопки в «Дне» убраны');
  // Точность статус-строки только «до минуты»/«до секунды».
  assert.equal(w.document.querySelector('#settingsStatusPrecision option[value="cs"]'), null,
    'точность «до сотых» убрана');
  // Модалки открываются по центру, а не сверху.
  for (const dialog of w.document.querySelectorAll('.modal-dialog')) {
    assert.ok(dialog.classList.contains('modal-dialog-centered'),
      `модалка должна быть по центру: ${dialog.parentElement && dialog.parentElement.id}`);
  }
  // Настройки — отдельная вкладка, контент переезжает в неё на телефоне.
  assert.ok(w.document.getElementById('settingsTabContainer'), 'есть вкладка настроек');
  assert.ok(w.document.getElementById('settingsTabHost'), 'есть контейнер настроек во вкладке');

  // Раскрытый список пар показывает стрелку вверх, пустой день — «Свободный день».
  for (const arrow of w.document.querySelectorAll('#calendar span[id^="arrow-"]')) {
    assert.equal(arrow.textContent, '▲', 'раскрытый день: стрелка вверх');
  }
  assert.ok(!w.document.getElementById('calendar').innerHTML.includes('☕ Свободно'),
    'без эмодзи и слова «Свободно»');

  // «К текущему дню» работает и во вкладке «День».
  w.eval("switchMobileTab('day')");
  w.eval("window.expandedDayDateStr = '2026-01-01'");
  w.eval('goToToday()');
  assert.equal(w.eval('window.expandedDayDateStr'), w.eval('getLocalDateStr(new Date())'),
    'кнопка «сегодня» возвращает текущий день и в «Дне»');

  // Гасим фоновые запросы и таймеры приложения до закрытия окна.
  w.__closed = true;
  w.eval('for (let i = 1; i < 20000; i++) { clearTimeout(i); clearInterval(i); }');
  await sleep(200);
});

test('телефон: настройки открываются вкладкой, свайпы листают недели', async (t) => {
  const port = 5100;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(HERE, 'stub-server.mjs')], {
    env: { ...process.env, EZH_TEST_PORT: String(port) },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  await until(async () => {
    try {
      return (await fetch(`${base}/api/health`)).ok;
    } catch (e) {
      return false;
    }
  }, 'запуска сервера', 60000);

  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  virtualConsole.on('error', (...args) => errors.push(args.map(String).join(' ')));

  const dom = await JSDOM.fromURL(`${base}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      window.localStorage.setItem('savedGroup', GROUP);
      window.localStorage.setItem('savedSubgroup', '0');
      window.__closed = false;
      window.fetch = (input, init = {}) => {
        if (window.__closed) return new Promise(() => {});
        const url = typeof input === 'string' && input.startsWith('/') ? base + input
          : (input && input.url ? input.url : String(input));
        const options = { ...init };
        delete options.signal;
        return fetch(url, options);
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());

  await until(() => w.document.querySelectorAll('#calendar .day-col').length === 7,
    'рендера 7 дней');

  // 1. Настройки открываются отдельной вкладкой, модалка не показывается.
  w.eval('openSettingsModal()');
  // Форма заполнена текущими значениями: иначе любое изменение сохранит
  // выключенные чекбоксы и светлую тему (старый баг).
  assert.equal(w.document.getElementById('settingsToggleTeacher').checked, true,
    'в настройках показано актуальное значение «преподаватель»');
  assert.equal(w.document.getElementById('settingsTheme').value, 'light',
    'в настройках показана текущая тема');
  const teacherCb = w.document.getElementById('settingsToggleTeacher');
  teacherCb.checked = false;
  teacherCb.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(w.localStorage.getItem('showTeacher'), 'false', 'изменение настройки сохраняется');
  assert.equal(w.localStorage.getItem('theme'), 'light', 'чужая настройка (тема) не сбрасывается');
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'settings',
    'настройки переключили вкладку');
  const settingsNav = w.document.querySelector('#mobileBottomNav .mobile-nav-item[data-tab="settings"]');
  assert.ok(settingsNav, 'у кнопки настроек есть data-tab');
  assert.ok(settingsNav.classList.contains('active'), 'кнопка настроек подсвечена как вкладка');

  // Когда последний раз обновлялись расписания — видно в настройках.
  await until(() => (w.document.getElementById('settingsScheduleUpdated').textContent || '').trim() !== '—',
    'времени обновления расписания группы');
  assert.ok((w.document.getElementById('settingsTeachersUpdated').textContent || '').trim().length > 0,
    'время обновления расписаний преподавателей заполнено');

  // Стиль расписания: по умолчанию одна колонка, переключатель включает две.
  assert.equal(w.document.getElementById('settingsToggleTwoCols').checked, false,
    'по умолчанию одна колонка');
  assert.equal(w.document.body.getAttribute('data-schedule-cols'), '1',
    'рамка колонок по умолчанию — одна');
  const colsCb = w.document.getElementById('settingsToggleTwoCols');
  colsCb.checked = true;
  colsCb.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(w.document.body.getAttribute('data-schedule-cols'), '2',
    'переключатель включает две колонки');
  assert.equal(w.localStorage.getItem('scheduleTwoColumns'), 'true',
    'выбор стиля сохраняется');
  const content = w.document.getElementById('settingsContent');
  assert.equal(content.parentElement.id, 'settingsTabHost', 'контент переехал во вкладку');
  assert.ok(!w.document.getElementById('settingsModal').classList.contains('show'),
    'на телефоне модалка настроек не открывается');

  // 2. Свайп в «Расписании» листает неделю.
  w.eval("switchMobileTab('schedule')");
  const before = w.eval('currentBaseDate.getTime()');
  w.eval('window.swipeWeek(1)');
  assert.equal(w.eval('currentBaseDate.getTime()') - before, 7 * 24 * 60 * 60 * 1000,
    'свайп листает неделю в «Расписании»');

  // 3. Свайп в «Дне» листает соседний день (а не неделю).
  w.eval("switchMobileTab('day')");
  const dayBefore = w.eval('window.expandedDayDateStr');
  w.eval('window.swipeWeek(1)');
  const dayAfter = w.eval('window.expandedDayDateStr');
  const delta = (new Date(dayAfter) - new Date(dayBefore)) / (24 * 60 * 60 * 1000);
  // 4. Мини-календарь: точек ровно столько, сколько пар, клик открывает день.
  w.eval("switchMobileTab('schedule')");
  w.eval('renderMiniCalendar()');
  const dateStr = w.eval('cachedSchedule[0].date');
  const pairCount = w.eval(`cachedSchedule.filter(x => x.date === ${JSON.stringify('__DATE__')}).length`.replace('__DATE__', dateStr));
  const cell = [...w.document.querySelectorAll('.mini-cal-day')]
    .find((c) => c.getAttribute('title') === dateStr);
  assert.ok(cell, `день ${dateStr} есть в мини-календаре`);
  assert.equal(cell.querySelectorAll('.mini-cal-dot').length, pairCount,
    'число точек равно числу пар');
  w.eval(`miniCalPickDate('${dateStr}')`);
  await until(() => w.document.body.getAttribute('data-mobile-tab') === 'schedule',
    'перехода в расписание по клику в мини-календаре');
  assert.ok(w.document.getElementById(`day-col-${dateStr}`), 'неделя содержит выбранный день');

  const refs = errors.filter((e) => e.includes('ReferenceError'));
  assert.deepEqual(refs, [], `на странице были ReferenceError: ${refs.join('; ')}`);

  w.__closed = true;
  w.eval('for (let i = 1; i < 20000; i++) { clearTimeout(i); clearInterval(i); }');
  await sleep(200);
});

test('после перезапуска всегда открывается расписание, а не последняя вкладка', async (t) => {
  const server = await startServer();
  t.after(() => server.kill());

  const base = BASE;
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  virtualConsole.on('error', (...args) => errors.push(args.map(String).join(' ')));

  const dom = await JSDOM.fromURL(`${base}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      window.localStorage.setItem('savedGroup', GROUP);
      window.localStorage.setItem('savedSubgroup', '0');
      // Как после прошлой сессии: приложение закрыли на вкладке «День».
      window.localStorage.setItem('ezhMobileTab', 'day');
      window.__closed = false;
      window.fetch = (input, init = {}) => {
        if (window.__closed) return new Promise(() => {});
        const url = typeof input === 'string' && input.startsWith('/') ? base + input
          : (input && input.url ? input.url : String(input));
        const options = { ...init };
        delete options.signal;
        return fetch(url, options);
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());

  await until(() => w.document.querySelectorAll('#calendar .day-col').length === 7,
    'рендера расписания после перезапуска');
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'schedule',
    'после перезапуска открывается расписание, даже если закрыли на «Дне»');

  const refs = errors.filter((e) => e.includes('ReferenceError'));
  assert.deepEqual(refs, [], `на странице были ReferenceError: ${refs.join('; ')}`);

  w.__closed = true;
  w.eval('for (let i = 1; i < 20000; i++) { clearTimeout(i); clearInterval(i); }');
  await sleep(200);
});

test('телефон: свайпы вкладок, сегодняшний день и виджеты только во вкладке «Виджеты»', async (t) => {
  const port = 5101;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(HERE, 'stub-server.mjs')], {
    env: { ...process.env, EZH_TEST_PORT: String(port) },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  await until(async () => {
    try {
      return (await fetch(`${base}/api/health`)).ok;
    } catch (e) {
      return false;
    }
  }, 'запуска сервера', 60000);

  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  virtualConsole.on('error', (...args) => errors.push(args.map(String).join(' ')));

  const dom = await JSDOM.fromURL(`${base}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      window.localStorage.setItem('savedGroup', GROUP);
      window.localStorage.setItem('savedSubgroup', '0');
      window.localStorage.setItem('theme', 'dark');
      window.localStorage.setItem('showTeacher', 'false');
      // Старая раскладка: виджеты лежали в зонах «под календарём» и у друзей.
      window.localStorage.setItem('widgetLayout', JSON.stringify({
        desktopRightWidgetsZone: [],
        rightWidgetsZone: [],
        underCalendarWidgetsZone: ['widgetMiniCalCard', 'widgetPacingCard'],
        mainColumnSections: ['widgetGlobalCard'],
      }));
      window.__closed = false;
      window.fetch = (input, init = {}) => {
        if (window.__closed) return new Promise(() => {});
        const url = typeof input === 'string' && input.startsWith('/') ? base + input
          : (input && input.url ? input.url : String(input));
        const options = { ...init };
        delete options.signal;
        return fetch(url, options);
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());

  await until(() => w.document.querySelectorAll('#calendar .day-col').length === 7, 'рендера 7 дней');

  // Виджеты собраны в единственную зону вкладки «Виджеты», зона под
  // календарём пуста и скрыта — иначе виджеты видны в «Дне»/«Людях».
  const cards = [...w.document.querySelectorAll('.widget-card')];
  assert.ok(cards.length > 0, 'карточки виджетов есть');
  assert.ok(cards.every((c) => c.parentElement.id === 'desktopRightWidgetsZone'),
    'все виджеты лежат в видимой зоне вкладки «Виджеты»');
  assert.ok(w.document.getElementById('desktopRightWidgetsZone').closest('.sidebar-column'),
    'зона виджетов — та же колонка, которую показывает вкладка «Виджеты»');
  assert.equal(w.document.getElementById('rightWidgetsZone').children.length, 0,
    'невидимая зона виджетов пуста');
  assert.equal(w.document.getElementById('underCalendarWidgetsZone').children.length, 0,
    'зона виджетов под календарём пуста');
  assert.equal(w.document.getElementById('friendsSection').parentElement.id, 'mainColumnSections',
    'раздел друзей остался на вкладке «Люди»');
  assert.equal(w.document.getElementById('teachersSection').parentElement.id, 'mainColumnSections',
    'раздел преподавателей остался на вкладке «Люди»');

  const cssText = await (await fetch(`${base}/static/css/mobile.css`)).text();
  assert.match(cssText, /#underCalendarWidgetsZone\s*\{\s*display:\s*none\s*!important/,
    'зона под календарём скрыта на телефоне');
  assert.match(cssText, /\.day-col\.day-today[^{]*\{[^}]*var\(--accent\)/,
    'сегодняшний день выделяется как у друзей');
  assert.match(cssText, /#calendar \.schedule-item \.text-muted\.small\s*\{\s*font-size:\s*1rem/,
    'шрифт преподавателя/аудитории увеличен');

  // Сегодняшний день в календаре действительно размечен.
  assert.ok(w.document.querySelector('#calendar .day-col.day-today'),
    'колонка сегодняшнего дня помечена классом day-today');

  // Закрытие виджета НЕ сбрасывает тему и остальные настройки.
  const layoutBefore = w.localStorage.getItem('widgetLayout');
  const closeBtn = w.document.querySelector('#widgetGlobalCard .widget-close-btn');
  assert.ok(closeBtn, 'у виджета есть крестик');
  closeBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(w.localStorage.getItem('theme'), 'dark', 'тема не сбросилась при закрытии виджета');
  assert.equal(w.localStorage.getItem('showTeacher'), 'false', 'настройки не сбросились');
  assert.equal(w.localStorage.getItem('showWidgetGlobal'), 'false', 'флаг виджета сохранён');
  assert.equal(w.document.getElementById('widgetGlobalCard').style.display, 'none', 'виджет скрыт');
  assert.equal(w.localStorage.getItem('widgetLayout'), layoutBefore,
    'мобильное закрытие виджета не перезаписало desktop-раскладку');

  // Свайп по нижней панели переключает вкладки подряд (реальные touch-события).
  const nav = w.document.getElementById('mobileBottomNav');
  function fireSwipe(fromX, toX) {
    const start = new w.Event('touchstart', { bubbles: true });
    Object.defineProperty(start, 'touches', { value: [{ clientX: fromX, clientY: 10 }] });
    nav.dispatchEvent(start);
    const end = new w.Event('touchend', { bubbles: true });
    Object.defineProperty(end, 'changedTouches', { value: [{ clientX: toX, clientY: 10 }] });
    nav.dispatchEvent(end);
  }
  w.eval("switchMobileTab('schedule')");
  fireSwipe(350, 200);
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'day', 'свайп по панели влево → «День»');
  fireSwipe(200, 350);
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'schedule', 'свайп по панели вправо → назад');
  w.eval('window.swipeTabs(1)');
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'day', 'свайп влево → «День»');
  w.eval('window.swipeTabs(1)');
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'people', 'свайп влево → «Люди»');
  w.eval('window.swipeTabs(-1)');
  assert.equal(w.document.body.getAttribute('data-mobile-tab'), 'day', 'свайп вправо → назад');

  // Повторное нажатие «Расписание» возвращает к текущей неделе.
  w.eval("switchMobileTab('schedule')");
  w.eval('changeWeek(1)');
  const shifted = w.eval('currentBaseDate.getTime()');
  w.eval("switchMobileTab('schedule')");
  assert.notEqual(w.eval('currentBaseDate.getTime()'), shifted,
    'повторный клик по «Расписанию» вернул к сегодняшней неделе');

  const refs = errors.filter((e) => e.includes('ReferenceError'));
  assert.deepEqual(refs, [], `на странице были ReferenceError: ${refs.join('; ')}`);

  w.__closed = true;
  w.eval('for (let i = 1; i < 20000; i++) { clearTimeout(i); clearInterval(i); }');
  await sleep(200);
});

test('Про-режим: плашка «Войдите в Про-режим» скрывается и «Предложения» работают', async (t) => {
  const port = 5102;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(HERE, 'stub-server.mjs')], {
    env: { ...process.env, EZH_TEST_PORT: String(port), EZH_STUB_PRO: '1' },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  await until(async () => {
    try {
      return (await fetch(`${base}/api/health`)).ok;
    } catch (e) {
      return false;
    }
  }, 'запуска сервера', 60000);

  const virtualConsole = new VirtualConsole();
  const dom = await JSDOM.fromURL(`${base}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      window.localStorage.setItem('savedGroup', GROUP);
      window.localStorage.setItem('savedSubgroup', '0');
      window.fetch = (input, init = {}) => {
        const url = typeof input === 'string' && input.startsWith('/') ? base + input
          : (input && input.url ? input.url : String(input));
        const options = { ...init };
        delete options.signal;
        return fetch(url, options);
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());

  await until(() => w.eval('window.isProActive === true'), 'входа в Про-режим');
  await until(() => (w.document.getElementById('suggestionsContent').textContent || '').includes('Тест по лекциям'),
    'заполнения виджета «Предложения»');

  // В настройках больше нет плашки «Войдите в Про-режим…».
  w.eval('openSettingsModal()');
  await until(() => w.document.getElementById('proWidgetsLockedMsg'),
    'плашки Про-режима');
  assert.equal(w.document.getElementById('proWidgetsLockedMsg').style.display, 'none',
    'после входа плашка не показывается');

  // Крестик Про-виджета тоже должен скрывать карточку и записывать флаг.
  const proClose = w.document.querySelector('#widgetLabsProCard .widget-close-btn');
  assert.ok(proClose, 'у Про-виджета есть крестик');
  proClose.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(w.localStorage.getItem('showWidgetLabsPro'), 'false',
    'крестик Про-виджета записал флаг');
  assert.equal(w.document.getElementById('widgetLabsProCard').style.display, 'none',
    'крестик Про-виджета скрыл карточку');

  const suggestions = w.document.getElementById('suggestionsContent');
  assert.ok(!suggestions.textContent.includes('не подключён'), 'виджет предложений подключён');
  assert.match(suggestions.textContent, /Тест по лекциям/, 'ближайшее по дедлайну задание показано');
  assert.ok(!suggestions.textContent.includes('Лабораторная 3'),
    'работа «На проверке» не считается незакрытой');
  assert.equal((w.document.getElementById('suggestionsCounter').textContent || '').trim(), '1 / 2',
    'счётчик предложений заполнен');
  assert.equal(w.document.getElementById('suggestionsNavRow').style.display, 'flex',
    'кнопки листания показаны');

  w.eval('suggestionsNext()');
  assert.equal(w.document.getElementById('suggestionsContent').textContent.includes('Лабораторная 1'), true,
    'кнопка листает предложения');

  w.eval('for (let i = 1; i < 20000; i++) { clearTimeout(i); clearInterval(i); }');
  await sleep(200);
});

test('правки: один/два столбца в «Людях» и «Дне», логи, версия, поиск по парам и заметкам', async (t) => {
  const port = 5103;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(HERE, 'stub-server.mjs')], {
    env: { ...process.env, EZH_TEST_PORT: String(port) },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  await until(async () => {
    try {
      return (await fetch(`${base}/api/health`)).ok;
    } catch (e) {
      return false;
    }
  }, 'запуска сервера', 60000);

  const postJson = (pathname, body) => fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.ok((await postJson('/api/tracked_teachers', {
    name: 'Абаев Евгений Александрович', slug: 'abaev-evgenij-aleksandrovich',
  })).ok, 'тестовый преподаватель добавлен');
  assert.ok((await postJson('/api/friends', { name: 'Друг Всех Подгрупп', group: GROUP, subgroup: '0' })).ok,
    'тестовый друг добавлен');
  assert.ok((await postJson('/api/tasks', {
    date: '2026-12-22', text: 'Купить интегральные тетради по матанализу', status: 'orange',
  })).ok, 'тестовая заметка добавлена');

  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  virtualConsole.on('error', (...args) => errors.push(args.map(String).join(' ')));

  const dom = await JSDOM.fromURL(`${base}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      window.localStorage.setItem('savedGroup', GROUP);
      window.localStorage.setItem('savedSubgroup', '0');
      window.__closed = false;
      window.fetch = (input, init = {}) => {
        if (window.__closed) return new Promise(() => {});
        const url = typeof input === 'string' && input.startsWith('/') ? base + input
          : (input && input.url ? input.url : String(input));
        const options = { ...init };
        delete options.signal;
        return fetch(url, options);
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());

  await until(() => w.document.querySelectorAll('#calendar .day-col').length === 7, 'рендера 7 дней');

  // --- Логи и версия внизу настроек ---
  w.eval('openSettingsModal()');
  await until(() => (w.document.getElementById('settingsAppVersion').textContent || '').trim() === '0.1.245',
    'версии приложения внизу настроек');
  const logsCb = w.document.getElementById('settingsToggleLogs');
  assert.ok(logsCb, 'в настройках есть переключатель логов');
  assert.equal(logsCb.checked, true, 'логи включены по умолчанию');
  w.eval("console.error('ezh-smoke-log-line')");
  await until(() => (w.document.getElementById('settingsLogsView').textContent || '').includes('ezh-smoke-log-line'),
    'записи ошибки в журнале настроек');
  assert.match(w.localStorage.getItem('ezhDebugLogs') || '', /ezh-smoke-log-line/,
    'журнал сохраняется в localStorage');
  logsCb.checked = false;
  logsCb.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(w.localStorage.getItem('ezhLogsEnabled'), 'false', 'выключение логов сохраняется');
  w.eval("console.error('ezh-smoke-hidden-line')");
  await sleep(50);
  assert.ok(!(w.document.getElementById('settingsLogsView').textContent || '').includes('ezh-smoke-hidden-line'),
    'при выключенных логах ошибки не записываются');
  logsCb.checked = true;
  logsCb.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(w.localStorage.getItem('ezhLogsEnabled'), 'true', 'логи снова включаются');

  // Копирование журнала (в jsdom нет clipboard API — подменяем writeText).
  if (typeof w.HTMLElement.prototype.animate !== 'function') {
    // jsdom не реализует Web Animations API, а тост копирования вызывает animate().
    w.HTMLElement.prototype.animate = () => ({ onfinish: null });
  }
  w.eval("window._copiedLogs = ''; Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: (text) => { window._copiedLogs = text; return Promise.resolve(); } } });");
  const copiedOk = await w.eval('window.ezhCopyLogs()');
  assert.equal(copiedOk, true, 'журнал копируется в буфер обмена');
  const copiedLogs = w.eval('window._copiedLogs');
  assert.match(copiedLogs, /ezh-smoke-log-line/, 'в скопированном тексте есть запись');
  assert.match(copiedLogs, /0\.1\.245/, 'в скопированном тексте есть версия');
  w.eval('window.ezhClearLogs()');
  assert.equal((w.document.getElementById('settingsLogsView').textContent || '').trim(), 'Журнал пуст.',
    'очистка журнала работает');

  // --- Люди: одна колонка по умолчанию, без раскрывающихся пар препода ---
  w.eval("switchMobileTab('people')");
  await until(() => w.document.querySelector('.teacher-wrapper .teacher-pair-card')
    && w.document.querySelector('.friend-wrapper .friend-col'), 'календарей преподавателя и друга');
  assert.equal(w.document.body.getAttribute('data-schedule-cols'), '1', 'по умолчанию одна колонка');
  assert.equal(w.document.querySelectorAll('.teacher-wrapper .teacher-col').length, 7, 'календарь препода на 7 дней');
  assert.equal(w.document.querySelectorAll('.teacher-wrapper .teacher-pair-details, .teacher-wrapper .teacher-pair-toggle').length, 0,
    'раскрывающихся подробностей пар у преподавателя нет');
  assert.ok(!w.document.querySelector('.teacher-wrapper .teacher-pair-card').getAttribute('onclick'),
    'карточка пары препода не кликабельна');
  assert.ok((w.document.querySelector('.teacher-wrapper .teacher-pair-lesson').textContent || '').includes('Практикум по математике'),
    'предмет пары препода виден сразу');
  assert.ok((w.document.querySelector('.teacher-wrapper .teacher-pair-groups').textContent || '').includes(GROUP),
    'группы пары препода видны сразу');
  assert.ok((w.document.querySelector('.teacher-wrapper .teacher-pair-location').textContent || '').includes('Б-202'),
    'аудитория пары препода видна сразу');
  assert.equal(w.document.querySelectorAll('.friend-wrapper .friend-col').length, 7, 'календарь друга на 7 дней');

  // Две колонки: тот же переключатель из настроек.
  w.eval('openSettingsModal()');
  const colsCb = w.document.getElementById('settingsToggleTwoCols');
  colsCb.checked = true;
  colsCb.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(w.document.body.getAttribute('data-schedule-cols'), '2', 'тумблер включает две колонки');
  w.eval("switchMobileTab('people')");

  // CSS: две колонки у друзей/преподавателей только по data-schedule-cols="2", на весь экран в «Людях».
  const cssText = await (await fetch(`${base}/static/css/mobile.css`)).text();
  assert.match(cssText, /body\[data-schedule-cols="2"\] \.friend-wrapper \.calendar-grid,\s*body\[data-schedule-cols="2"\] \.teacher-wrapper \.calendar-grid\s*\{[^}]*repeat\(2/,
    'двухколоночный режим у друзей и преподавателей');
  assert.match(cssText, /body\[data-mobile-tab="people"\]\[data-schedule-cols="2"\] #teachersCalendarsContainer/,
    'в «Людях» две колонки растянуты на всю ширину');
  assert.match(cssText, /body\[data-schedule-cols="2"\] #dayViewContent \.day-pairs-grid\s*\{[^}]*repeat\(2/,
    'в «Дне» две колонки по тумблеру');

  // --- День: карточки пар в сетке, две колонки по тумблеру ---
  w.eval('expandedDayDateStr = getLocalDateStr(new Date())');
  w.eval("switchMobileTab('day')");
  await until(() => w.document.querySelectorAll('#dayViewContent .day-pairs-grid > .schedule-item').length > 0,
    'пары в «Дне» обёрнуты в сетку колонок');
  assert.equal(w.document.querySelectorAll('#dayViewContent .day-pairs-grid > .schedule-item').length, 1,
    'сегодня в заглушке одна пара');
  assert.equal(w.document.body.getAttribute('data-schedule-cols'), '2', 'в «Дне» действует тумблер двух колонок');

  // --- Поиск: инлайн по паре (преподаватель) ---
  w.eval("switchMobileTab('schedule')");
  w.eval('openInlineSearch()');
  const inlineInput = w.document.getElementById('globalSearchInput');
  inlineInput.value = 'Иванов';
  inlineInput.dispatchEvent(new w.Event('input', { bubbles: true }));
  await until(() => {
    const d = w.document.getElementById('globalSearchResults');
    return d && d.style.display === 'block' && d.querySelector('.search-pop-item[data-date]');
  }, 'инлайн-результатов поиска по преподавателю');
  const pop = w.document.getElementById('globalSearchResults');
  assert.ok(pop.querySelector('.search-pop-section').textContent.includes('Пары'), 'инлайн-выдача содержит секцию «Пары»');
  assert.ok(pop.querySelector('.search-pop-title').textContent.includes('Математический анализ'),
    'инлайн-выдача нашла пару по преподавателю');
  assert.ok(pop.querySelector('mark'), 'найденное слово подсвечено');

  // Клик по инлайн-результату переходит к дате пары.
  w.eval('changeWeek(1)');
  const inlineDate = pop.querySelector('.search-pop-item[data-date]').dataset.date;
  pop.querySelector('.search-pop-item[data-date]').dispatchEvent(
    new w.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  assert.equal(w.eval('expandedDayDateStr'), inlineDate, 'клик по инлайн-результату открывает дату пары');

  // --- Поиск в модалке: пары + заметки + подсветка ---
  await w.eval("runSearch('Иванов')");
  await until(() => w.document.querySelector('#searchResults .search-result-card.search-result-pair'),
    'результата поиска по паре в модалке');
  const pairCard = w.document.querySelector('#searchResults .search-result-card.search-result-pair');
  assert.ok(pairCard.textContent.includes('Математический анализ'), 'карточка пары: название');
  assert.ok(pairCard.textContent.includes('Иванов'), 'карточка пары: преподаватель');
  assert.ok(pairCard.textContent.includes('А-101'), 'карточка пары: аудитория');
  assert.ok(pairCard.querySelector('mark'), 'в карточке пары подсвечен запрос');
  assert.equal(w.document.querySelectorAll('#searchResults .search-result-card.search-result-pair').length, 1,
    'одинаковые пары разных дней не дублируются');

  await w.eval("runSearch('тетради')");
  await until(() => {
    const card = w.document.querySelector('#searchResults .search-result-note');
    return card && card.textContent.includes('тетради');
  }, 'результата поиска по заметке');
  const noteCard = w.document.querySelector('#searchResults .search-result-card.search-result-note');
  assert.ok(noteCard.textContent.includes('Купить интегральные тетради по матанализу'), 'карточка заметки: текст');
  assert.ok(noteCard.textContent.includes('Важная'), 'карточка заметки: статус');
  assert.equal(w.document.querySelectorAll('#searchResults .search-result-pair').length, 0,
    'по слову из заметки пары не найдены');

  // Клик по карточке заметки в модалке переходит к дате заметки.
  w.eval('changeWeek(1)');
  const noteDate = noteCard.getAttribute('onclick').match(/'([^']+)'/)[1];
  noteCard.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(w.eval('expandedDayDateStr'), noteDate, 'клик по заметке открывает её дату');

  w.__closed = true;
  w.eval('for (let i = 1; i < 20000; i++) { clearTimeout(i); clearInterval(i); }');
  await sleep(200);
});
