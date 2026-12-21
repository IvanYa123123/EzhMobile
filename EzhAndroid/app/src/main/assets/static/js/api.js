// Обёртки над fetch. Все запросы автоматически проверяют на ошибки HTTP.
// API_BASE подставляется из index.html: пустая строка (тот же origin) или
// 'http://127.0.0.1:5000' (WebViewAssetLoader на Android).
//
// Таймаут: 30 секунд. Без него зависший бэкенд/СевГУ держит UI на
// лоадере до TCP-таймаута ОС (минуты).

const _API_BASE = (typeof window.API_BASE === 'string') ? window.API_BASE : '';
function _api(path) { return _API_BASE + path; }

const API_TIMEOUT_MS = 30000;

async function _fetchWithTimeout(url, opts = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
    try {
        return await fetch(url, Object.assign({}, opts, { signal: ctrl.signal }));
    } catch (e) {
        if (e && (e.name === 'AbortError' || e.code === 20)) {
            throw new Error('timeout');
        }
        throw e;
    } finally {
        clearTimeout(t);
    }
}

async function apiGet(url) {
    const r = await _fetchWithTimeout(_api(url));
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.json();
}

async function apiPost(url, body) {
    const r = await _fetchWithTimeout(_api(url), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.json();
}

async function apiPut(url, body) {
    const r = await _fetchWithTimeout(_api(url), {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.json();
}

async function apiDelete(url) {
    const r = await _fetchWithTimeout(_api(url), { method: 'DELETE' });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.json();
}

async function apiLoadGroups()            { return apiGet('/api/groups'); }
async function apiAddCustomGroup(name)    { return apiPost('/api/groups/custom', {name}); }
async function apiLoadSchedule(group, sg) { return apiGet(`/api/schedule_all?group=${encodeURIComponent(group)}&subgroup=${sg}`); }
async function _fetchScheduleResult(url) {
    const r = await _fetchWithTimeout(_api(url));
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    const items = await r.json();
    return {items, exhausted: r.headers.get('X-Schedule-Exhausted') === '1'};
}
async function apiSyncSchedule(group, sg) { return _fetchScheduleResult(`/api/schedule_sync?group=${encodeURIComponent(group)}&subgroup=${sg}`); }
async function apiLoadLabs(group)         { return apiGet(`/api/labs?group=${encodeURIComponent(group)}`); }
async function apiSaveLabs(items)         { return apiPost('/api/labs', items); }
async function apiLoadTasks(start, end)   { return apiGet(`/api/tasks?start=${start}&end=${end}`); }
async function apiCreateTask(t)           { return apiPost('/api/tasks', t); }
async function apiUpdateTask(id, t)       { return apiPut(`/api/tasks/${id}`, t); }
async function apiDeleteTask(id)          { return apiDelete(`/api/tasks/${id}`); }
async function apiLoadTaskDates()         { return apiGet('/api/task_dates'); }
async function apiLoadFriends()           { return apiGet('/api/friends'); }
async function apiCreateFriend(f)         { return apiPost('/api/friends', f); }
async function apiUpdateFriend(id, f)     { return apiPut(`/api/friends/${id}`, f); }
async function apiDeleteFriend(id)        { return apiDelete(`/api/friends/${id}`); }
async function apiLoadSubjects()          { return apiGet('/api/subjects'); }
async function apiSaveSubject(s)          { return apiPost('/api/subjects', s); }
async function apiLoadCustomSchedule(g)   { return apiGet(`/api/custom_schedule?group=${encodeURIComponent(g)}`); }
async function apiCreateCustomSchedule(x) { return apiPost('/api/custom_schedule', x); }
async function apiUpdateCustomSchedule(id, x) { return apiPut(`/api/custom_schedule/${id}`, x); }
async function apiDeleteCustomSchedule(id)    { return apiDelete(`/api/custom_schedule/${id}`); }
async function apiSearch(q) {
    const group = (document.getElementById('groupSelect')?.value || '').trim();
    const subgroup = document.getElementById('subgroupSelect')?.value || '0';
    let url = `/api/search?q=${encodeURIComponent(q)}`;
    if (group) url += `&group=${encodeURIComponent(group)}&subgroup=${encodeURIComponent(subgroup)}`;
    return apiGet(url);
}
async function apiHealth()                    { return apiGet('/api/health'); }
async function apiSyncScheduleForce(group, sg){ return _fetchScheduleResult(`/api/schedule_sync?group=${encodeURIComponent(group)}&subgroup=${sg}&force=1`); }
async function apiLoadSyncInfo(group, sg)   { return apiGet(`/api/sync_info?group=${encodeURIComponent(group)}&subgroup=${sg}`); }

async function apiLoadLabItems(group)               { return apiGet(`/api/lab_items?group=${encodeURIComponent(group)}`); }
async function apiSyncLabItems(group, items)        { return apiPost('/api/lab_items/sync', {group, items}); }
async function apiUpdateLabItem(id, patch)          { return apiPut(`/api/lab_items/${id}`, patch); }
async function apiAddLabItem(group, subject)        { return apiPost('/api/lab_items/add', {group, subject}); }
async function apiRemoveLastLabItem(group, subject) { return apiPost('/api/lab_items/remove_last', {group, subject}); }
