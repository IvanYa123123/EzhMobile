// Журнал отладки (ошибки, предупреждения, сбои сети) и версия приложения.
// Настройка хранится в localStorage: ezhLogsEnabled = 'true' | 'false',
// по умолчанию журнал включён. Записи — в ezhDebugLogs (последние 300).

const LOGS_STORAGE_KEY = 'ezhDebugLogs';
const LOGS_ENABLED_KEY = 'ezhLogsEnabled';
const LOGS_MAX_ENTRIES = 300;
let logsEnabled = (function () {
    try { return localStorage.getItem(LOGS_ENABLED_KEY) !== 'false'; } catch (e) { return true; }
})();
let _logsBuffer = [];
let _logsHooksInstalled = false;
let _appVersion = '';

function _logsTimestamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function _logsLoad() {
    try {
        const raw = localStorage.getItem(LOGS_STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        if (Array.isArray(arr)) {
            _logsBuffer = arr.filter((x) => typeof x === 'string').slice(-LOGS_MAX_ENTRIES);
        }
    } catch (e) { _logsBuffer = []; }
}

function _logsSave() {
    try { localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(_logsBuffer)); } catch (e) {}
}

function _logsFormatArg(arg) {
    if (arg === null || arg === undefined) return String(arg);
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return `${arg.name || 'Error'}: ${arg.message || ''}`;
    try { return JSON.stringify(arg); } catch (e) { return String(arg); }
}

function _logsPush(line) {
    if (!logsEnabled) return;
    try {
        _logsBuffer.push(`[${_logsTimestamp()}] ${line}`);
        if (_logsBuffer.length > LOGS_MAX_ENTRIES) {
            _logsBuffer.splice(0, _logsBuffer.length - LOGS_MAX_ENTRIES);
        }
        _logsSave();
        refreshLogsUI();
    } catch (e) {}
}

function _logsInstallHooks() {
    if (_logsHooksInstalled) return;
    _logsHooksInstalled = true;

    const origWarn = console.warn.bind(console);
    const origError = console.error.bind(console);
    console.warn = function (...args) {
        _logsPush('WARN ' + args.map(_logsFormatArg).join(' '));
        return origWarn(...args);
    };
    console.error = function (...args) {
        _logsPush('ERROR ' + args.map(_logsFormatArg).join(' '));
        return origError(...args);
    };

    window.addEventListener('error', function (ev) {
        const msg = ev.message || (ev.error && ev.error.message) || 'Неизвестная ошибка';
        let where = '';
        if (ev.filename) {
            const file = String(ev.filename).split('/').pop().split('?')[0];
            where = ` (${file}:${ev.lineno || 0})`;
        }
        _logsPush(`ERROR ${msg}${where}`);
    });

    window.addEventListener('unhandledrejection', function (ev) {
        const reason = ev.reason;
        const text = (reason && reason.message) ? `${reason.name || 'Error'}: ${reason.message}` : _logsFormatArg(reason);
        _logsPush(`REJECTION ${text}`);
    });

    if (typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = function (input, init) {
            const raw = typeof input === 'string' ? input : ((input && input.url) || '');
            return origFetch(input, init).then(function (resp) {
                if (!resp.ok && raw.includes('/api/')) _logsPush(`HTTP ${resp.status} ${raw}`);
                return resp;
            }, function (err) {
                if (raw.includes('/api/')) _logsPush(`NET ${raw}: ${(err && err.message) || err}`);
                throw err;
            });
        };
    }
}

function initLogs() {
    _logsLoad();
    _logsInstallHooks();
}

function refreshLogsUI() {
    const cb = document.getElementById('settingsToggleLogs');
    if (cb) cb.checked = !!logsEnabled;
    const pre = document.getElementById('settingsLogsView');
    if (pre) {
        pre.textContent = _logsBuffer.length ? _logsBuffer.join('\n') : 'Журнал пуст.';
        pre.scrollTop = pre.scrollHeight;
    }
    const count = document.getElementById('settingsLogsCount');
    if (count) count.textContent = _logsBuffer.length ? `${_logsBuffer.length} / ${LOGS_MAX_ENTRIES}` : '';
}
window.refreshLogsUI = refreshLogsUI;

function getLogsText() {
    const header = `EzhMobile${_appVersion ? ' ' + _appVersion : ''} · ${new Date().toLocaleString('ru-RU')}`;
    const body = _logsBuffer.length ? _logsBuffer : ['(журнал пуст)'];
    return [header, ...body].join('\n');
}

async function ezhCopyLogs() {
    const text = getLogsText();
    let ok = false;
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            ok = true;
        }
    } catch (e) { ok = false; }
    if (!ok) {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            if (typeof ta.select === 'function') ta.select();
            ok = typeof document.execCommand === 'function' && document.execCommand('copy');
            document.body.removeChild(ta);
        } catch (e) { ok = false; }
    }
    if (typeof showUpdateNotification === 'function') {
        showUpdateNotification(ok ? '📋 Логи скопированы' : '❌ Не удалось скопировать логи');
    }
    return ok;
}
window.ezhCopyLogs = ezhCopyLogs;

function ezhClearLogs() {
    _logsBuffer = [];
    _logsSave();
    refreshLogsUI();
}

async function refreshAppVersion() {
    const el = document.getElementById('settingsAppVersion');
    if (!el) return;
    try {
        const data = await apiHealth();
        _appVersion = (data && data.version) ? String(data.version) : '';
        el.textContent = _appVersion || '—';
    } catch (e) {
        if (!_appVersion) el.textContent = '—';
    }
}
window.refreshAppVersion = refreshAppVersion;

initLogs();
