// Глобальный поиск: заметки, события и пары из расписания.
// Инлайн-поле в компактной шапке (#globalSearchInput) + модалка (Ctrl+K).

let _searchDebounceTimer = null;
let _searchResults = { tasks: [], events: [], pairs: [] };
let _searchLastQuery = '';

const _searchMeta = { count: 0, query: '' };

function _searchData(data) {
    return {
        tasks:  Array.isArray(data && data.tasks)  ? data.tasks  : [],
        events: Array.isArray(data && data.events) ? data.events : [],
        pairs:  Array.isArray(data && data.pairs)  ? data.pairs  : [],
    };
}

function _searchTotal(res) {
    return res.tasks.length + res.events.length + res.pairs.length;
}

// === Инлайн-поиск в шапке ===
let _inlineSearchDebounce = null;
let _inlineSearchQuery = '';
let _inlineSearchDropdown = null;

function initInlineSearch() {
    const input = document.getElementById('globalSearchInput');
    if (!input) return;

    if (!_inlineSearchDropdown) {
        _inlineSearchDropdown = document.createElement('div');
        _inlineSearchDropdown.id = 'globalSearchResults';
        _inlineSearchDropdown.className = 'autocomplete-list search-pop';
        _inlineSearchDropdown.style.position = 'absolute';
        document.body.appendChild(_inlineSearchDropdown);
    }
    const dropdown = _inlineSearchDropdown;

    function position() {
        const rect = input.getBoundingClientRect();
        const vw = window.innerWidth || document.documentElement.clientWidth;
        const width = Math.min(vw - 16, Math.max(rect.width, 320));
        let left = rect.left;
        if (left + width > vw - 8) left = Math.max(8, vw - width - 8);
        dropdown.style.left = left + 'px';
        dropdown.style.top = (rect.bottom + 2) + 'px';
        dropdown.style.width = width + 'px';
    }
    function hide() { dropdown.style.display = 'none'; }
    function show() { position(); dropdown.style.display = 'block'; }

    async function fetchAndRender(query) {
        try {
            const data = await apiSearch(query);
            if (_inlineSearchQuery !== query) return;
            _renderInlineResults(data, query);
            show();
        } catch (e) {
            console.error('[inline-search] failed', e);
        }
    }

    function _renderInlineResults(data, q) {
        const res = _searchData(data);
        const { tasks, events, pairs } = res;

        if (_searchTotal(res) === 0) {
            dropdown.innerHTML = `<div class="autocomplete-item autocomplete-empty">Ничего не найдено по «${escapeHtml(q)}»</div>`;
            return;
        }

        let html = '';
        if (pairs.length > 0) {
            html += `<div class="search-pop-section"><span>📚 Пары</span><span class="search-pop-count">${pairs.length}</span></div>`;
            pairs.slice(0, 4).forEach(p => {
                const sub = [p.type_name, p.teacher, p.location].filter(Boolean)
                    .map(x => highlightText(x, q)).join(' · ');
                html += `<div class="autocomplete-item search-pop-item" data-date="${escapeAttr(p.date)}">
                    <div class="search-pop-when">${formatDateRu(p.date)}${p.time_range ? ' · ' + escapeHtml(p.time_range) : ''}</div>
                    <div class="search-pop-title">${highlightText(p.lesson, q)}</div>
                    ${sub ? `<div class="search-pop-sub">${sub}</div>` : ''}
                </div>`;
            });
        }
        if (events.length > 0) {
            html += `<div class="search-pop-section"><span>🎯 События</span><span class="search-pop-count">${events.length}</span></div>`;
            events.slice(0, 4).forEach(ev => {
                const sub = [ev.is_event ? 'Событие' : 'Пара', ev.time_range, ev.location].filter(Boolean)
                    .map(x => highlightText(x, q)).join(' · ');
                html += `<div class="autocomplete-item search-pop-item" data-date="${escapeAttr(ev.base_date)}">
                    <div class="search-pop-when">${formatDateRu(ev.base_date)}</div>
                    <div class="search-pop-title">${highlightText(ev.lesson, q)}</div>
                    ${sub ? `<div class="search-pop-sub">${sub}</div>` : ''}
                </div>`;
            });
        }
        if (tasks.length > 0) {
            html += `<div class="search-pop-section"><span>📝 Заметки</span><span class="search-pop-count">${tasks.length}</span></div>`;
            tasks.slice(0, 5).forEach(t => {
                html += `<div class="autocomplete-item search-pop-item" data-date="${escapeAttr(t.date)}">
                    <div class="search-pop-when">${formatDateRu(t.date)}${t.status && t.status !== 'green' ? ' · ' + escapeHtml(statusLabel(t.status)) : ''}</div>
                    <div class="search-pop-title">${highlightText(t.text, q)}</div>
                </div>`;
            });
        }
        html += `<div class="search-pop-more">Всего найдено: ${_searchTotal(res)}</div>`;
        dropdown.innerHTML = html;
    }

    input.addEventListener('input', () => {
        _inlineSearchQuery = input.value.trim();
        if (_inlineSearchDebounce) clearTimeout(_inlineSearchDebounce);
        if (_inlineSearchQuery.length < 2) { hide(); return; }
        _inlineSearchDebounce = setTimeout(() => fetchAndRender(_inlineSearchQuery), 220);
    });

    input.addEventListener('focus', () => {
        const q = input.value.trim();
        if (q.length >= 2) {
            _inlineSearchQuery = q;
            fetchAndRender(q);
        }
    });

    input.addEventListener('blur', () => {
        setTimeout(hide, 180);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { hide(); input.blur(); }
        if (e.key === 'Enter') {
            e.preventDefault();
            const first = dropdown.querySelector('.autocomplete-item[data-date]');
            if (first) onInlineSearchClick(first.dataset.date);
        }
    });

    dropdown.addEventListener('mousedown', (e) => {
        const item = e.target.closest('.autocomplete-item[data-date]');
        if (!item) return;
        e.preventDefault();
        onInlineSearchClick(item.dataset.date);
    });

    window.addEventListener('scroll', () => { if (dropdown.style.display === 'block') position(); }, true);
    window.addEventListener('resize', () => { if (dropdown.style.display === 'block') position(); });
}

// Переход к результату должен открыть «Расписание», даже если поиск
// запущен из «Дня», «Людей» или «Настроек»: сам jumpToDate вкладку не меняет.
function _ensureScheduleVisible() {
    if (window.innerWidth >= 992) return;
    const tab = document.body.getAttribute('data-mobile-tab');
    if (tab && tab !== 'schedule' && typeof switchMobileTab === 'function') {
        switchMobileTab('schedule');
    }
}

function onInlineSearchClick(dateStr) {
    const input = document.getElementById('globalSearchInput');
    if (input) input.value = '';
    if (_inlineSearchDropdown) _inlineSearchDropdown.style.display = 'none';
    if (typeof closeInlineSearch === 'function') closeInlineSearch();
    _ensureScheduleVisible();
    if (typeof jumpToDate === 'function') jumpToDate(dateStr);
}

// === Разворачивание поля в компактной шапке ===
function openInlineSearch() {
    const normalRow  = document.getElementById('compactHeaderNormal');
    const actionsRow = document.getElementById('compactHeaderActions');
    const searchRow  = document.getElementById('compactSearchRow');
    const input      = document.getElementById('globalSearchInput');
    if (!searchRow || !input) return;

    if (normalRow)  normalRow.classList.add('d-none');
    if (actionsRow) actionsRow.classList.add('d-none');
    searchRow.classList.remove('d-none');
    searchRow.classList.add('d-flex');
    setTimeout(() => input.focus(), 30);
}

function closeInlineSearch() {
    const normalRow  = document.getElementById('compactHeaderNormal');
    const actionsRow = document.getElementById('compactHeaderActions');
    const searchRow  = document.getElementById('compactSearchRow');
    const input      = document.getElementById('globalSearchInput');
    if (!searchRow) return;

    searchRow.classList.add('d-none');
    searchRow.classList.remove('d-flex');
    if (normalRow)  normalRow.classList.remove('d-none');
    if (actionsRow) actionsRow.classList.remove('d-none');

    if (input) input.value = '';
    if (_inlineSearchDropdown) _inlineSearchDropdown.style.display = 'none';
    _inlineSearchQuery = '';
}

// === Модалка поиска (Ctrl+K fallback) ===

function openSearchModal() {
    const modalEl = document.getElementById('searchModal');
    if (!modalEl) {
        console.warn('[search] modal #searchModal не найден в DOM');
        return;
    }
    const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
    modal.show();
}

function closeSearchModal() {
    const modalEl = document.getElementById('searchModal');
    const modal = modalEl ? bootstrap.Modal.getInstance(modalEl) : null;
    if (modal) modal.hide();
}

function initSearch() {
    const input = document.getElementById('searchInput');
    const modalEl = document.getElementById('searchModal');

    if (!input) return;
    if (!modalEl) return;

    input.addEventListener('input', () => {
        if (_searchDebounceTimer) clearTimeout(_searchDebounceTimer);
        _searchDebounceTimer = setTimeout(() => runSearch(input.value), 220);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            jumpToFirstResult();
        }
    });

    modalEl.addEventListener('shown.bs.modal', () => {
        input.focus();
        input.select();
    });
    modalEl.addEventListener('hidden.bs.modal', () => {
        input.value = '';
        _searchResults = { tasks: [], events: [], pairs: [] };
        _searchLastQuery = '';
        _searchMeta.count = 0;
        _searchMeta.query = '';
        renderSearchResults();
    });

    initInlineSearch();
}

async function runSearch(rawQuery) {
    const q = (rawQuery || '').trim();
    _searchLastQuery = q;
    _searchMeta.query = q;

    const container = document.getElementById('searchResults');

    if (q.length < 2) {
        _searchResults = { tasks: [], events: [], pairs: [] };
        _searchMeta.count = 0;
        renderSearchResults();
        return;
    }

    if (container) {
        container.innerHTML = '<div class="text-center text-muted small py-4">⏳ Ищем…</div>';
    }

    try {
        const data = await apiSearch(q);
        if (q !== _searchLastQuery) return;

        _searchResults = _searchData(data);
        const total = _searchTotal(_searchResults);
        _searchMeta.count = (typeof data.count === 'number') ? data.count : total;
        renderSearchResults();

    } catch (e) {
        console.error('[search] request failed:', e);
        if (container) {
            const status = e && e.status ? ` (HTTP ${e.status})` : '';
            container.innerHTML = `
                <div class="text-center text-danger small py-4">
                    ❌ Ошибка поиска${status}<br>
                    <span class="text-muted">${escapeHtml(e.message || String(e))}</span>
                </div>`;
        }
    }
}

function _searchBadge(text) {
    return text ? `<span class="search-kind-badge">${text}</span>` : '';
}

function renderSearchResults() {
    const container = document.getElementById('searchResults');
    if (!container) return;

    const q = _searchLastQuery;

    if (q.length < 2) {
        container.innerHTML = '<div class="text-center text-muted small py-4">Начните вводить запрос (минимум 2 символа)</div>';
        return;
    }

    const tasks  = _searchResults.tasks  || [];
    const events = _searchResults.events || [];
    const pairs  = _searchResults.pairs  || [];
    const total = tasks.length + events.length + pairs.length;

    if (total === 0) {
        container.innerHTML = `
            <div class="search-empty">
                <div class="search-empty-icon">🔍</div>
                <div>Ничего не найдено по запросу «${escapeHtml(q)}»</div>
                <div class="text-muted small mt-1">Попробуйте другое слово или проверьте раскладку</div>
            </div>
            <div class="search-meta">Запрос: «${escapeHtml(q)}» · Найдено: 0</div>`;
        return;
    }

    let html = '';

    if (pairs.length > 0) {
        html += `<div class="search-section-title">📚 Пары из расписания · ${pairs.length}</div>`;
        pairs.forEach(p => {
            const dateStr = formatDateRu(p.date);
            const time = p.time_range ? ` · ${escapeHtml(p.time_range)}` : '';
            const extra = [];
            if (p.teacher) extra.push(`👤 ${highlightText(p.teacher, q)}`);
            if (p.location) extra.push(`📍 ${highlightText(p.location, q)}`);
            html += `
                <div class="search-result-card search-result-pair" onclick="onSearchResultClick('${escapeAttr(p.date)}')">
                    <div class="search-result-head">
                        <span class="search-result-date">📅 ${dateStr}${time}</span>
                        ${_searchBadge(highlightText(p.type_name || '', q))}
                    </div>
                    <div class="search-result-text">${highlightText(p.lesson, q)}</div>
                    ${extra.length ? `<div class="search-result-extra">${extra.join(' · ')}</div>` : ''}
                </div>`;
        });
    }

    if (events.length > 0) {
        html += `<div class="search-section-title mt-3">✏️ События и пары · ${events.length}</div>`;
        events.forEach(ev => {
            const kindLabel = ev.is_event ? 'Событие' : 'Своя пара';
            const time = ev.time_range ? ` · ${escapeHtml(ev.time_range)}` : '';
            const extra = [];
            if (ev.type_name) extra.push(highlightText(ev.type_name, q));
            if (ev.teacher) extra.push(`👤 ${highlightText(ev.teacher, q)}`);
            if (ev.location) extra.push(`📍 ${highlightText(ev.location, q)}`);
            html += `
                <div class="search-result-card" onclick="onSearchResultClick('${escapeAttr(ev.base_date)}')">
                    <div class="search-result-head">
                        <span class="search-result-date">📅 ${formatDateRu(ev.base_date)}${time}</span>
                        ${_searchBadge(escapeHtml(kindLabel))}
                    </div>
                    <div class="search-result-text">${highlightText(ev.lesson, q)}</div>
                    ${extra.length ? `<div class="search-result-extra">${extra.join(' · ')}</div>` : ''}
                </div>`;
        });
    }

    if (tasks.length > 0) {
        html += `<div class="search-section-title mt-3">📝 Заметки · ${tasks.length}</div>`;
        tasks.forEach(t => {
            const label = statusLabel(t.status);
            const color = statusColor(t.status);
            html += `
                <div class="search-result-card search-result-note" onclick="onSearchResultClick('${escapeAttr(t.date)}')">
                    <div class="search-result-head">
                        <span class="search-result-date">📅 ${formatDateRu(t.date)}</span>
                        <span class="badge" style="background:${color}; font-size:0.65em;">${escapeHtml(label)}</span>
                    </div>
                    <div class="search-result-text">${highlightText(t.text, q)}</div>
                </div>`;
        });
    }

    html += `<div class="search-meta">Запрос: «${escapeHtml(q)}» · Найдено: ${_searchMeta.count || total}</div>`;

    container.innerHTML = html;
}

function onSearchResultClick(dateStr) {
    closeSearchModal();
    _ensureScheduleVisible();
    if (typeof jumpToDate === 'function') jumpToDate(dateStr);
}

function jumpToFirstResult() {
    if (_searchLastQuery.length < 2) return;
    const p = _searchResults.pairs || [];
    const e = _searchResults.events || [];
    const t = _searchResults.tasks || [];
    if (p.length > 0) return onSearchResultClick(p[0].date);
    if (e.length > 0) return onSearchResultClick(e[0].base_date);
    if (t.length > 0) return onSearchResultClick(t[0].date);
}

function statusLabel(s) {
    return ({
        green: 'Обычная',
        orange: 'Важная',
        red: 'Срочная',
        completed: 'Выполнено'
    })[s] || s || '';
}

function statusColor(s) {
    return ({
        green: '#10b981',
        orange: '#f59e0b',
        red: '#ef4444',
        completed: '#94a3b8'
    })[s] || '#94a3b8';
}

function highlightText(text, query) {
    const safeText = escapeHtml(text || '');
    if (!query) return safeText;

    const safeQuery = escapeHtml(query);
    const regexSafe = safeQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!regexSafe) return safeText;

    try {
        const regex = new RegExp(`(${regexSafe})`, 'gi');
        return safeText.replace(regex, '<mark>$1</mark>');
    } catch (e) {
        return safeText;
    }
}
