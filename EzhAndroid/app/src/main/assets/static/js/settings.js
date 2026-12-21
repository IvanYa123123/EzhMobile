// Модальное окно настроек + экспорт/импорт.

const SETTINGS_SECTIONS_KEY = 'settingsSections_v1';
const SETTINGS_SECTIONS_NAMES = ['display', 'widgets', 'status', 'notif'];
const THEMES = ['light', 'dark', 'forest', 'sunset', 'ocean', 'hedgehog',
                'southpark', 'anime', 'oled', 'oled-warm'];

function initSettings() {
    if (typeof migrateLegacyStorageIfNeeded === 'function') {
        migrateLegacyStorageIfNeeded()
            .catch(e => console.warn('[settings] migrate failed', e));
    }

    applyTheme();
    applyScheduleColumns();
    applyWidgetVisibility();
    if (typeof applyFriendsTeachersVisibility === 'function') applyFriendsTeachersVisibility();
    if (typeof initNotesWidget === 'function') initNotesWidget();
    if (typeof initWidgetDragAndDrop === 'function') initWidgetDragAndDrop();
}

function fillSettingsForm() {
    document.getElementById('settingsToggleTeacher').checked  = showTeacher;
    document.getElementById('settingsToggleLocation').checked = showLocation;
    document.getElementById('settingsToggleTwoCols').checked = scheduleTwoColumns;
    document.getElementById('settingsToggleStatus').checked   = showStatus;

    document.getElementById('settingsToggleWidgetMiniCal').checked   = showWidgetMiniCal;
    document.getElementById('settingsToggleWidgetGlobal').checked    = showWidgetGlobal;
    document.getElementById('settingsToggleWidgetLabs').checked      = showWidgetLabs;
    document.getElementById('settingsToggleWidgetPacing').checked    = showWidgetPacing;
    document.getElementById('settingsToggleWidgetSuggestions').checked = showWidgetSuggestions;
    document.getElementById('settingsToggleWidgetNotes1').checked    = showWidgetNotes1;
    document.getElementById('settingsToggleWidgetNotes2').checked    = showWidgetNotes2;
    document.getElementById('settingsToggleWidgetNotes3').checked    = showWidgetNotes3;

    document.getElementById('settingsStatusFormat').value    = statusFormat;
    document.getElementById('settingsStatusPrecision').value = statusPrecision;

    document.getElementById('settingsNotifEnabled').checked = notificationsEnabled;
    document.getElementById('settingsNotifAdvance').value   = notificationAdvance;
    document.getElementById('settingsNotifUnit').value      = notificationUnit;
    document.getElementById('settingsTheme').value          = theme;

    updateNotificationsHint();
    restoreSettingsSections();
    refreshSyncInfo();
    if (typeof refreshLogsUI === 'function') refreshLogsUI();
    if (typeof refreshAppVersion === 'function') refreshAppVersion();
}
window.fillSettingsForm = fillSettingsForm;

// Когда последний раз обновлялись расписание группы и расписания преподавателей.
async function refreshSyncInfo() {
    const schedEl = document.getElementById('settingsScheduleUpdated');
    const teachEl = document.getElementById('settingsTeachersUpdated');
    if (!schedEl || !teachEl) return;

    const group = (document.getElementById('groupSelect')?.value || '').trim();
    const subgroup = document.getElementById('subgroupSelect')?.value || '0';
    try {
        const info = await apiLoadSyncInfo(group, subgroup);
        schedEl.textContent = _formatSyncTime(info.schedule_updated_at);
        teachEl.textContent = _formatSyncTime(info.teachers_updated_at);
    } catch (e) {
        schedEl.textContent = '—';
        teachEl.textContent = '—';
    }
}

function _formatSyncTime(seconds) {
    if (!seconds) return 'нет данных';
    const ms = Number(seconds) * 1000;
    if (!Number.isFinite(ms) || ms <= 0) return 'нет данных';
    return (typeof _formatAgo === 'function') ? _formatAgo(ms)
        : new Date(ms).toLocaleString('ru-RU');
}
window.refreshSyncInfo = refreshSyncInfo;

function applyScheduleColumns() {
    document.body.setAttribute('data-schedule-cols', scheduleTwoColumns ? '2' : '1');
}
window.applyScheduleColumns = applyScheduleColumns;

function openSettingsModal() {
    fillSettingsForm();

    if (typeof placeSettingsContent === 'function') {
        if (window.innerWidth < 992 && typeof switchMobileTab === 'function') {
            placeSettingsContent('settingsTabHost');
            switchMobileTab('settings');
            return;
        }
        placeSettingsContent('settingsModalHost');
    }

    let modalEl = document.getElementById('settingsModal');
    let modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
    modal.show();
}

// Настройки — один и тот же DOM, который переезжает в модалку (десктоп)
// или во вкладку «Настройки» (телефон). Так чекбоксы не дублируются.
function placeSettingsContent(hostId) {
    var content = document.getElementById('settingsContent');
    var host = document.getElementById(hostId);
    if (content && host) host.appendChild(content);
}
window.placeSettingsContent = placeSettingsContent;

function loadSettingsSections() {
    try {
        const raw = localStorage.getItem(SETTINGS_SECTIONS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) { return {}; }
}

function saveSettingsSections(state) {
    try { localStorage.setItem(SETTINGS_SECTIONS_KEY, JSON.stringify(state)); } catch (e) {}
}

function toggleSettingsSection(name) {
    const body  = document.getElementById('settings-section-' + name);
    const arrow = document.getElementById('settings-arrow-' + name);
    if (!body) return;
    const isHidden = body.style.display === 'none';
    body.style.display = isHidden ? 'block' : 'none';
    if (arrow) arrow.textContent = isHidden ? '▾' : '▸';
    const state = loadSettingsSections();
    state[name] = isHidden ? 'open' : 'closed';
    saveSettingsSections(state);
}

function restoreSettingsSections() {
    if (typeof applyWidgetVisibility === 'function') applyWidgetVisibility();

    const state = loadSettingsSections();
    SETTINGS_SECTIONS_NAMES.forEach(name => {
        const body  = document.getElementById('settings-section-' + name);
        const arrow = document.getElementById('settings-arrow-' + name);
        if (!body) return;
        const isOpen = state[name] === 'open';
        body.style.display = isOpen ? 'block' : 'none';
        if (arrow) arrow.textContent = isOpen ? '▾' : '▸';
    });
}

function saveSettingsFromUI() {
    showTeacher  = document.getElementById('settingsToggleTeacher').checked;
    showLocation = document.getElementById('settingsToggleLocation').checked;
    showStatus   = document.getElementById('settingsToggleStatus').checked;

    localStorage.setItem('showTeacher',  showTeacher);
    localStorage.setItem('showLocation', showLocation);
    scheduleTwoColumns = document.getElementById('settingsToggleTwoCols').checked;
    localStorage.setItem('scheduleTwoColumns', scheduleTwoColumns ? 'true' : 'false');
    applyScheduleColumns();
    localStorage.setItem('showStatus',   showStatus);

    showWidgetMiniCal        = document.getElementById('settingsToggleWidgetMiniCal').checked;
    showWidgetGlobal         = document.getElementById('settingsToggleWidgetGlobal').checked;
    showWidgetLabs           = document.getElementById('settingsToggleWidgetLabs').checked;
    showWidgetPacing         = document.getElementById('settingsToggleWidgetPacing').checked;
    showWidgetSuggestions    = document.getElementById('settingsToggleWidgetSuggestions').checked;
    showWidgetNotes1         = document.getElementById('settingsToggleWidgetNotes1').checked;
    showWidgetNotes2         = document.getElementById('settingsToggleWidgetNotes2').checked;
    showWidgetNotes3         = document.getElementById('settingsToggleWidgetNotes3').checked;

    localStorage.setItem('showWidgetMiniCal', showWidgetMiniCal);
    localStorage.setItem('showWidgetGlobal',  showWidgetGlobal);
    localStorage.setItem('showWidgetLabs',    showWidgetLabs);
    localStorage.setItem('showWidgetPacing',  showWidgetPacing);
    localStorage.setItem('showWidgetSuggestions', showWidgetSuggestions);
    localStorage.setItem('showWidgetNotes1',  showWidgetNotes1);
    localStorage.setItem('showWidgetNotes2',  showWidgetNotes2);
    localStorage.setItem('showWidgetNotes3',  showWidgetNotes3);

    applyWidgetVisibility();

    statusFormat = document.getElementById('settingsStatusFormat').value;
    if (!['interval', 'both', 'time'].includes(statusFormat)) statusFormat = 'interval';
    localStorage.setItem('statusFormat', statusFormat);

    let p = document.getElementById('settingsStatusPrecision').value;
    if (!['min', 'sec'].includes(p)) p = 'min';
    statusPrecision = p;
    localStorage.setItem('statusPrecision', statusPrecision);

    notificationsEnabled = document.getElementById('settingsNotifEnabled').checked;

    let adv = parseInt(document.getElementById('settingsNotifAdvance').value, 10);
    if (isNaN(adv) || adv < 1) adv = 1;
    if (adv > 60) adv = 60;
    notificationAdvance = adv;
    document.getElementById('settingsNotifAdvance').value = adv;

    let unit = document.getElementById('settingsNotifUnit').value;
    if (!['min', 'hour', 'day', 'week'].includes(unit)) unit = 'min';
    notificationUnit = unit;

    localStorage.setItem('notificationsEnabled', notificationsEnabled ? 'true' : 'false');
    localStorage.setItem('notificationAdvance', String(notificationAdvance));
    localStorage.setItem('notificationUnit', notificationUnit);

    theme = document.getElementById('settingsTheme').value;
    if (!THEMES.includes(theme)) theme = 'light';
    localStorage.setItem('theme', theme);
    applyTheme();

    const logsCb = document.getElementById('settingsToggleLogs');
    if (logsCb) {
        logsEnabled = logsCb.checked;
        try { localStorage.setItem(LOGS_ENABLED_KEY, logsEnabled ? 'true' : 'false'); } catch (e) {}
        if (typeof refreshLogsUI === 'function') refreshLogsUI();
    }

    renderCalendar();
    updateScheduleStatus();
    restartStatusTimer();
    refreshNotifications();
    if (typeof scheduleAllNotifications === 'function') scheduleAllNotifications();
    updateNotificationsHint();
}

function restartStatusTimer() {
    if (_statusIntervalId) { clearInterval(_statusIntervalId); _statusIntervalId = null; }
    _statusIntervalId = setInterval(updateScheduleStatus, getStatusTickMs());
}

async function handleNotificationsToggle(checkbox) {
    if (checkbox.checked) {
        let result = await requestNotificationPermission();
        if (result !== 'granted') {
            checkbox.checked = false;
            notificationsEnabled = false;
            localStorage.setItem('notificationsEnabled', 'false');
            updateNotificationsHint();
            return;
        }
        if (typeof window.EzhNative !== 'undefined'
                && typeof window.EzhNative.canScheduleExactAlarms === 'function') {
            try {
                if (!window.EzhNative.canScheduleExactAlarms()) {
                    setTimeout(() => {
                        if (confirm(
                            'Для точных напоминаний (например, «за 15 минут до пары») ' +
                            'системе нужно разрешение на точные будильники.\n\n' +
                            'Открыть настройки?\n\n' +
                            'Если отказаться — напоминания всё равно придут, но ' +
                            'могут сработать с задержкой в несколько минут.'
                        )) {
                            window.EzhNative.requestExactAlarmPermission();
                        }
                    }, 200);
                }
            } catch (e) {}
        }
    }
    saveSettingsFromUI();
}

function _nativeNotifPermissionGranted() {
    if (typeof window.EzhNative === 'undefined' || window.EzhNative === null) return null;
    try { return window.EzhNative.hasNotificationPermission() === true; }
    catch (e) { return false; }
}

function _nativeExactAlarmGranted() {
    if (typeof window.EzhNative === 'undefined' || window.EzhNative === null) return null;
    if (typeof window.EzhNative.canScheduleExactAlarms !== 'function') return null;
    try { return window.EzhNative.canScheduleExactAlarms() === true; }
    catch (e) { return false; }
}

function updateNotificationsHint() {
    let hint = document.getElementById('settingsNotifHint');
    if (!hint) return;

    const nativeGranted = _nativeNotifPermissionGranted();
    const advanceText = formatAdvanceText(notificationAdvance, notificationUnit);

    if (nativeGranted !== null) {
        if (!nativeGranted && notificationsEnabled) {
            hint.style.display = 'block';
            hint.textContent = 'Нужно разрешить уведомления в системе — ' +
                'приложение запросит его при следующем открытии.';
            return;
        }
        if (!notificationsEnabled) { hint.style.display = 'none'; return; }

        const exact = _nativeExactAlarmGranted();
        if (exact === false) {
            hint.style.display = 'block';
            hint.textContent =
                `Напоминания включены (за ${advanceText}). Однако системное ` +
                'разрешение на точные будильники не выдано — Android может ' +
                'отложить уведомление на несколько минут. Разрешение можно ' +
                'выдать в системных настройках приложения «Будильники и напоминания».';
        } else {
            hint.style.display = 'block';
            hint.textContent = `Готово. Напомним за ${advanceText} до начала ` +
                'события — уведомления работают, даже если приложение закрыто.';
        }
        return;
    }

    if (!('Notification' in window)) {
        hint.style.display = 'block';
        hint.textContent = 'Ваш браузер не поддерживает уведомления.';
        return;
    }
    let perm = Notification.permission;
    if (perm === 'denied') {
        hint.style.display = 'block';
        hint.textContent = 'Уведомления запрещены в настройках браузера. ' +
            'Разрешите их для этого сайта вручную.';
    } else if (perm === 'default' && notificationsEnabled) {
        hint.style.display = 'block';
        hint.textContent = 'Нужно разрешить уведомления — нажмите на переключатель ещё раз.';
    } else if (perm === 'granted' && notificationsEnabled) {
        hint.style.display = 'block';
        hint.textContent = `Готово. Напомним за ${advanceText} до начала события, ` +
            'пока вкладка открыта.';
    } else {
        hint.style.display = 'none';
    }
}

function applyTheme() {
    const prevTheme = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-bs-theme',
        theme === 'dark' ? 'dark' : 'light');
    if (prevTheme !== theme && typeof refreshChartsTheme === 'function') refreshChartsTheme();
}

// ------------------------------------------------------------
//  Сохранение текстового файла: WebView → EzhNative, браузер → blob
// ------------------------------------------------------------
function _saveTextFile(filename, mime, text) {
    if (typeof window.EzhNative !== 'undefined'
            && typeof window.EzhNative.saveFileFromText === 'function') {
        const result = window.EzhNative.saveFileFromText(filename, mime, text);
        if (!result) throw new Error('Не удалось сохранить файл');
        // content://... — это MediaStore.Downloads (Android 10+):
        // файл реально лежит в системных Загрузках.
        // /data/.../files/... — приватная папка приложения (API < 29
        // или fallback при ошибке MediaStore). Пользователю её в
        // «Загрузках» не видно — не врём.
        if (String(result).startsWith('content://')) {
            showUpdateNotification('✅ Файл сохранён в «Загрузки»');
        } else {
            showUpdateNotification('✅ Файл сохранён в папку приложения');
        }
        return;
    }
    const blob = new Blob([text], { type: mime + ';charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(objectUrl);
    showUpdateNotification('✅ Файл сохранён');
}

// Сетевые вызовы идут через _fetchWithTimeout из api.js (таймаут 30 с).
async function downloadICS() {
    const group    = (document.getElementById('groupSelect').value || '').trim();
    const subgroup = document.getElementById('subgroupSelect').value || '0';
    if (!group) { alert('Сначала выберите группу!'); return; }

    showGlobalLoader('📅 Готовим .ics-файл...');
    try {
        const url = `/api/schedule.ics?group=${encodeURIComponent(group)}` +
                    `&subgroup=${encodeURIComponent(subgroup)}`;
        const resp = await _fetchWithTimeout(_api(url));
        if (!resp.ok) {
            if (resp.status === 409) {
                let text = '';
                try { text = await resp.text(); } catch (e) {}
                throw new Error(text || 'Расписание ещё не загружено.');
            }
            if (resp.status === 429) throw new Error('Слишком часто. Подождите минуту.');
            throw new Error(`HTTP ${resp.status}`);
        }
        let filename = `schedule_${group.replace(/[\/\\:*?"<>|]/g, '_')}_${subgroup}.ics`;
        const cd = resp.headers.get('Content-Disposition') || '';
        let m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
        if (m && m[1]) {
            try { filename = decodeURIComponent(m[1]); } catch (e) {}
        } else {
            m = /filename="?([^";]+)"?/i.exec(cd);
            if (m && m[1]) filename = m[1];
        }
        // Санитизация ПОСЛЕ декодирования: Content-Disposition может
        // содержать «/» (группа ПИН/б-24-1-о), а MediaStore.Downloads
        // с таким DISPLAY_NAME создаёт вложенную папку или падает.
        filename = filename.replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').slice(0, 200);
        const text = await resp.text();
        _saveTextFile(filename, 'text/calendar', text);
    } catch (e) {
        console.error('[ics] download failed', e);
        showUpdateNotification(`❌ ${(e && e.message) || 'Не удалось собрать .ics'}`);
    } finally {
        hideGlobalLoader();
    }
}

async function downloadTasksICS() {
    showGlobalLoader('📝 Готовим .ics с заметками...');
    try {
        const resp = await _fetchWithTimeout(_api('/api/tasks.ics'));
        if (resp.status === 409) {
            let text = '';
            try { text = await resp.text(); } catch (e) {}
            throw new Error(text || 'Заметок пока нет.');
        }
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const text = await resp.text();
        _saveTextFile('ezh_notes.ics', 'text/calendar', text);
    } catch (e) {
        console.error('[ics tasks] failed', e);
        showUpdateNotification(`❌ ${(e && e.message) || 'Не удалось собрать .ics'}`);
    } finally {
        hideGlobalLoader();
    }
}

// ------------------------------------------------------------
//  Резервная копия / восстановление
// ------------------------------------------------------------
async function downloadBackup() {
    showGlobalLoader('💾 Собираем резервную копию...');
    try {
        const resp = await _fetchWithTimeout(_api('/api/backup'));
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const text = JSON.stringify(data, null, 2);
        const ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        _saveTextFile(`ezh_backup_${ts}.json`, 'application/json', text);
    } catch (e) {
        console.error('[backup] download failed', e);
        showUpdateNotification(`❌ ${(e && e.message) || 'Не удалось скачать копию'}`);
    } finally {
        hideGlobalLoader();
    }
}

function pickBackupFile() {
    const input = document.getElementById('backupFileInput');
    if (input) { input.value = ''; input.click(); }
}

async function onBackupFilePicked(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;

    if (!confirm('Восстановление заменит текущие заметки, друзей, лабы, настройки ' +
                 'предметов, кастомное расписание и преподавателей.\n\nПродолжить?')) {
        return;
    }

    showGlobalLoader('📥 Читаем файл резервной копии...');
    try {
        const text = await file.text();
        let payload;
        try { payload = JSON.parse(text); }
        catch (e) { throw new Error('Файл не является валидным JSON'); }

        if (!payload || typeof payload !== 'object' || !payload.tables) {
            throw new Error('Это не похоже на резервную копию Ежедневника');
        }

        const resp = await _fetchWithTimeout(_api('/api/backup'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!resp.ok) {
            let msg = '';
            try {
                const j = await resp.json();
                msg = j && j.error ? j.error : '';
            } catch (e) {}
            throw new Error(msg || `HTTP ${resp.status}`);
        }

        showUpdateNotification('✅ Восстановлено. Перезагружаем…');
        setTimeout(() => location.reload(), 900);
    } catch (e) {
        console.error('[backup] restore failed', e);
        showUpdateNotification(`❌ ${(e && e.message) || 'Ошибка восстановления'}`);
    } finally {
        hideGlobalLoader();
    }
}

function applyWidgetVisibility() {
    const map = [
        ['widgetMiniCalCard',            showWidgetMiniCal],
        ['widgetGlobalCard',             showWidgetGlobal],
        ['widgetLabsCard',               showWidgetLabs],
        ['widgetPacingCard',             showWidgetPacing],
        ['widgetSuggestionsCard',        showWidgetSuggestions],
        ['widgetNotesCard1',             showWidgetNotes1],
        ['widgetNotesCard2',             showWidgetNotes2],
        ['widgetNotesCard3',             showWidgetNotes3],
        ['widgetLabsProCard',            showWidgetLabsPro],
        ['widgetMoodleAvgGradeCard',     showWidgetMoodleAvg],
        ['widgetMoodleSubjectGradesCard',showWidgetMoodleSubj],
    ];
    map.forEach(([id, visible]) => {
        const el = document.getElementById(id);
        if (el) el.style.display = visible ? '' : 'none';
    });
    if (typeof renderSuggestions === 'function' && showWidgetSuggestions) {
        try { renderSuggestions(false); } catch (e) {}
    }
}

// ------------------------------------------------------------
//  Кнопки-крестики в index.html вызывают hideWidget(cardId, toggleId).
//  Раньше функции не было — каждый клик падал с ReferenceError,
//  виджет не скрывался, консоль забивалась ошибками.
// ------------------------------------------------------------
function hideWidget(cardId, toggleId) {
    const card = document.getElementById(cardId);
    if (card) card.style.display = 'none';

    const toggle = document.getElementById(toggleId);
    if (toggle) toggle.checked = false;

    // Меняем ТОЛЬКО флаг этого виджета: раньше здесь вызывался
    // saveSettingsFromUI(), который читал всю форму и при незаполненных
    // чекбоксах сбрасывал настройки и тему.
    const flag = String(toggleId || '').replace(/^settingsToggle/, '');
    const setters = {
        WidgetMiniCal: v => { showWidgetMiniCal = v; localStorage.setItem('showWidgetMiniCal', v); },
        WidgetGlobal: v => { showWidgetGlobal = v; localStorage.setItem('showWidgetGlobal', v); },
        WidgetLabs: v => { showWidgetLabs = v; localStorage.setItem('showWidgetLabs', v); },
        WidgetPacing: v => { showWidgetPacing = v; localStorage.setItem('showWidgetPacing', v); },
        WidgetSuggestions: v => { showWidgetSuggestions = v; localStorage.setItem('showWidgetSuggestions', v); },
        WidgetNotes1: v => { showWidgetNotes1 = v; localStorage.setItem('showWidgetNotes1', v); },
        WidgetNotes2: v => { showWidgetNotes2 = v; localStorage.setItem('showWidgetNotes2', v); },
        WidgetNotes3: v => { showWidgetNotes3 = v; localStorage.setItem('showWidgetNotes3', v); },
        WidgetLabsPro: v => { showWidgetLabsPro = v; localStorage.setItem('showWidgetLabsPro', v); },
        WidgetMoodleAvg: v => { showWidgetMoodleAvg = v; localStorage.setItem('showWidgetMoodleAvg', v); },
        WidgetMoodleSubj: v => { showWidgetMoodleSubj = v; localStorage.setItem('showWidgetMoodleSubj', v); },
    };
    if (setters[flag]) setters[flag](false);

    if (typeof applyWidgetVisibility === 'function') applyWidgetVisibility();
    if (typeof _saveLayout === 'function') _saveLayout();
}
