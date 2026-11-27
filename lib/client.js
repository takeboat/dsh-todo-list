/**
 * Client half of `dsh-todo-board`: a sticky card docked in the conversation
 * column of the Web GUI.
 *
 * Surface contract
 * ----------------
 * The card is mounted into the app frame and absolutely positioned against the
 * center column, so it sits in the empty gutter beside the conversation and
 * stays put across route changes. It is not draggable or resizable: the header
 * folds the card in place and the global shortcut toggles it from any page.
 * Collapsing never moves the card away from its anchor.
 *
 * Data contract
 * ----------------
 * `/dsh-todo-board/api/*` on the Host half owns the board. This half never
 * writes durable state itself: every edit goes out as a request and the answer
 * replaces the local list, so several tabs converge instead of racing. A
 * `GET .../stream?since=<rev>` long poll pushes the other tabs' changes in,
 * and `localStorage` carries the small amount of per-window UI state
 * (open, docked side, folded sections).
 *
 * Interaction contract
 * ----------------
 * - Type a title and press Enter to record; Shift+Enter keeps the composer
 *   multi-line, and quick presets or a custom picker attach a deadline.
 * - Saving edits the row in place (title, note, deadline, delete); the tick
 *   left of the row completes it, and completed rows fold into a section that
 *   can be reopened and unticked.
 * - The card starts as a compact small card showing the open count and up to
 *   three priority-sorted previews; clicking it expands in the same spot, and
 *   the capture form itself stays folded until "+ add a task" is clicked.
 *   Everything is keyboard reachable.
 */
window.__ModuleLoader__.load({
  id: 'dsh-todo-board',
  factory(require) {
    /** React is a platform baseline module, so it is required, never bundled. */
    const React = require('react');

    /** JSON API base served by the Host half. */
    const API = '/dsh-todo-board/api';
    /** `localStorage` key holding this browser's UI state. */
    const UI_KEY = 'dsh.todo-board.ui.v2';
    /** Distance kept between the card and the column edge, in CSS pixels. */
    const EDGE = 12;
    /** Default card geometry. */
    const DEFAULT_WIDTH = 300;
    const DEFAULT_HEIGHT = 420;
    const MIN_WIDTH = 264;
    const MIN_HEIGHT = 220;
    /** Where the card docks inside the conversation column. */
    const SIDES = ['right', 'left'];
    /** A deadline this close turns into the "soon" state. */
    const SOON_MS = 24 * 60 * 60 * 1000;
    /** Long-poll retry delay after a transport failure. */
    const RETRY_MS = 4000;
    /** Re-render tick so relative times and overdue states stay honest. */
    const TICK_MS = 30 * 1000;
    /** Bilingual copy; the note follows the GUI locale, defaulting to Chinese. */
    const DICTIONARIES = {
      zh: {
        title: '待办便签',
        placeholder: '记一件事，回车保存…',
        add: '记录',
        due: '设置截止时间',
        dueHint: '截止日期',
        quickAdd: '快速记录',
        addOne: '记一条',
        presetToday: '今天',
        presetTomorrow: '明天',
        presetNextWeek: '下周',
        customDue: '自定义',
        presetDueHint: '预设：{label}',
        emptyPreview: '暂无待办，点卡片开始记录',
        dueClear: '清除截止时间',
        note: '添加备注',
        collapse: '收起',
        expand: '展开',
        overdue: '逾期',
        soon: '临期',
        upcoming: '稍后',
        undated: '无期限',
        completed: '已完成',
        empty: '还没有待办。写一件今天要做的事吧。',
        emptyCompleted: '完成的事会出现在这里。',
        save: '保存',
        remove: '删除',
        removeConfirm: '再点一次删除',
        edit: '编辑',
        saveFailed: '保存失败：{message}',
        loadFailed: '读取失败：{message}',
        count: '{count} 件未完成',
        allDone: '全部完成',
        addedAt: '记录于 {time}',
        overdueBy: '逾期 {time}',
        dueIn: '{time}后到期',
        noDue: '无期限',
        byAgent: 'AI 记录',
        resize: '拖动调整大小',
        move: '切换停靠侧',
        sideLeft: '靠左',
        sideRight: '靠右',
        shortcut: '收起 / 展开便签',
        foldCapture: '收起记录框',
        pickDue: '选择截止时间',
        calClear: '清除',
        calDone: '完成',
        hourLabel: '时',
        minuteLabel: '分',
        prevMonth: '上个月',
        nextMonth: '下个月',
        weekdays: '一二三四五六日',
      },
      en: {
        title: 'Sticky todos',
        placeholder: 'Jot a task, Enter to save…',
        add: 'Add',
        due: 'Set deadline',
        dueHint: 'Due date',
        quickAdd: 'Quick capture',
        addOne: 'Add a task',
        presetToday: 'Today',
        presetTomorrow: 'Tomorrow',
        presetNextWeek: 'Next week',
        customDue: 'Custom',
        presetDueHint: 'Preset: {label}',
        emptyPreview: 'Nothing pinned yet - click to add',
        dueClear: 'Clear deadline',
        note: 'Add a note',
        collapse: 'Collapse',
        expand: 'Expand',
        overdue: 'Overdue',
        soon: 'Due soon',
        upcoming: 'Upcoming',
        undated: 'No deadline',
        completed: 'Completed',
        empty: 'Nothing pinned yet. Write down one thing for today.',
        emptyCompleted: 'Finished tasks show up here.',
        save: 'Save',
        remove: 'Delete',
        removeConfirm: 'Click again to delete',
        edit: 'Edit',
        saveFailed: 'Save failed: {message}',
        loadFailed: 'Could not load: {message}',
        count: '{count} open',
        allDone: 'All clear',
        addedAt: 'Added {time}',
        overdueBy: '{time} overdue',
        dueIn: 'Due in {time}',
        noDue: 'No deadline',
        byAgent: 'Added by AI',
        resize: 'Drag to resize',
        move: 'Switch dock side',
        sideLeft: 'Dock left',
        sideRight: 'Dock right',
        shortcut: 'Collapse or expand the note',
        foldCapture: 'Hide capture box',
        pickDue: 'Pick a deadline',
        calClear: 'Clear',
        calDone: 'Done',
        hourLabel: 'Hr',
        minuteLabel: 'Min',
        prevMonth: 'Previous month',
        nextMonth: 'Next month',
        weekdays: 'MTWTFSS',
      },
    };
    /**
     * Default formatter for locale-bound copy.
     * @param template - dictionary entry.
     * @param params - interpolation values.
     * @returns the formatted string.
     */
    function format(template, params) {
      if (params === undefined) return template;
      return template.replace(/\{(\w+)\}/g, (whole, key) =>
        Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : whole);
    }

    /**
     * Pick the dictionary for a locale code.
     * @param locale - active locale, when known.
     * @returns the dictionary.
     */
    function dictionaryFor(locale) {
      return String(locale || '').toLowerCase().startsWith('en') ? DICTIONARIES.en : DICTIONARIES.zh;
    }

    /**
     * Read this window's UI state.
     * @returns the stored state merged over the defaults.
     */
    function readState() {
      const base = {
        open: false,
        side: 'right',
        showCompleted: false,
        captureOpen: false,
    };
      try {
        const raw = window.localStorage.getItem(UI_KEY);
        if (raw === null) return base;
        const parsed = JSON.parse(raw);
        return { ...base, ...parsed };
      } catch {
        return base;
      }
    }

    /**
     * Persist this window's UI state.
     * @param state - the state to store.
     */
    function writeState(state) {
      try {
        window.localStorage.setItem(UI_KEY, JSON.stringify(state));
      } catch {
        /* a private window without storage still works in-memory */
      }
    }

    /**
     * Convert one stored instant into a Date.
     * @param value - ISO text or null.
     * @returns the date, or null.
     */
    function parseInstant(value) {
      if (value === null || value === undefined) return null;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    /**
     * Resolve a deadline preset to a local datetime-local value.
     * @param preset - `today`, `tomorrow` or `nextweek`.
     * @returns `YYYY-MM-DDTHH:mm` for an `<input type="datetime-local">`.
     */
    function presetDueValue(preset) {
      const now = new Date();
      const date = new Date(now);
      const pad = (value) => String(value).padStart(2, '0');
      if (preset === 'today') {
        date.setHours(23, 59, 0, 0);
      } else if (preset === 'tomorrow') {
        date.setDate(date.getDate() + 1);
        date.setHours(18, 0, 0, 0);
      } else {
        date.setDate(date.getDate() + 7);
        date.setHours(18, 0, 0, 0);
      }
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
        'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    /**
     * Format a duration in the coarsest useful unit.
     * @param ms - duration in milliseconds.
     * @returns text such as `3 天 4 小时` or `12 分钟`.
     */
    function formatSpan(ms, locale) {
      const en = dictionaryFor(locale) === DICTIONARIES.en;
      const minutes = Math.max(1, Math.round(ms / 60000));
      const days = Math.floor(minutes / 1440);
      const hours = Math.floor((minutes % 1440) / 60);
      const rest = minutes % 60;
      const unit = (value, zh, enUnit) => String(value) + (en ? ' ' : '') + (en ? enUnit + (value === 1 ? '' : 's') : zh);
      if (days > 0) return hours > 0 ? unit(days, '天', 'day') + unit(hours, '小时', 'hour') : unit(days, '天', 'day');
      if (hours > 0) return rest > 0 && days === 0 && hours < 6 ? unit(hours, '小时', 'hour') + unit(rest, '分钟', 'minute') : unit(hours, '小时', 'hour');
      return unit(minutes, '分钟', 'minute');
    }

    /**
     * Format a deadline for the note, in the reader's locale.
     * @param date - the deadline.
     * @param locale - active locale.
     * @param now - current instant.
     * @returns the deadline text.
     */
    function formatDue(date, locale, now) {
      const day = date.toLocaleDateString(locale || 'zh-CN', { month: 'numeric', day: 'numeric' });
      const time = date.toLocaleTimeString(locale || 'zh-CN', { hour: '2-digit', minute: '2-digit' });
      const sameDay = date.toDateString() === now.toDateString();
      return sameDay ? time : day + ' ' + time;
    }

    /**
     * Bucket one task for the note.
     * @param task - stored task.
     * @param now - current instant.
     * @returns `overdue`, `soon`, `upcoming`, `undated` or `done`.
     */
    function bucketOf(task, now) {
      if (task.completedAt !== null) return 'done';
      const due = parseInstant(task.dueAt);
      if (due === null) return 'undated';
      const delta = due.getTime() - now.getTime();
      if (delta < 0) return 'overdue';
      if (delta < SOON_MS) return 'soon';
      return 'upcoming';
    }

    /**
     * Order tasks the way the note shows them: urgent first, then recency.
     * @param left - one task.
     * @param right - another task.
     * @returns comparison for `Array#sort`.
     */
    function compareTasks(left, right) {
      const rank = { overdue: 0, soon: 1, upcoming: 2, undated: 3, done: 4 };
      const now = new Date();
      const byBucket = rank[bucketOf(left, now)] - rank[bucketOf(right, now)];
      if (byBucket !== 0) return byBucket;
      const leftDue = parseInstant(left.dueAt);
      const rightDue = parseInstant(right.dueAt);
      if (leftDue !== null && rightDue !== null && leftDue.getTime() !== rightDue.getTime()) {
        return leftDue.getTime() - rightDue.getTime();
      }
      if (left.completedAt !== null && right.completedAt !== null) {
        return right.completedAt.localeCompare(left.completedAt);
      }
      return right.createdAt.localeCompare(left.createdAt);
    }
    /**
     * Create one element with attributes, children and the note's class prefix.
     * @param tag - tag name.
     * @param attrs - attribute map; `class`/`style`/`text`/`html` are special.
     * @param children - child nodes appended in order.
     * @returns the element.
     */
    function h(tag, attrs, ...children) {
      const node = document.createElement(tag);
      for (const [key, value] of Object.entries(attrs || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = String(value);
        else if (key === 'style' && typeof value === 'object') {
          for (const [prop, val] of Object.entries(value)) {
            if (val !== undefined && val !== null) node.style.setProperty(prop, String(val));
          }
        } else if (key === 'dataset' && typeof value === 'object') {
          for (const [prop, val] of Object.entries(value)) {
            if (val !== undefined && val !== null) node.dataset[prop] = String(val);
          }
        } else if (key.startsWith('on') && typeof value === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (value === true) node.setAttribute(key, '');
        else node.setAttribute(key, String(value));
      }
      for (const child of children.flat()) {
        if (child === undefined || child === null || child === false) continue;
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
      }
      return node;
    }

    /**
     * Inline SVG icon from the note's small sprite.
     * @param name - icon name.
     * @returns the svg element.
     */
    function icon(name) {
      const paths = {
        plus: ['M12 5v14', 'M5 12h14'],
        calendar: ['M4.5 6.5h15v13h-15z', 'M4.5 10.5h15', 'M8.5 4v4', 'M15.5 4v4'],
        close: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
        chevron: ['M7 10l5 5 5-5'],
        note: ['M5.5 4.5h13v15h-13z', 'M8.5 9h8', 'M8.5 12.5h8', 'M8.5 16h5'],
        panel: ['M4.5 5h15v14h-15z', 'M14.5 5v14'],
        send: ['M5 12h13', 'M12.5 6.5 18 12l-5.5 5.5'],
    };
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.7');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      for (const definition of paths[name] || []) {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', definition);
        svg.append(path);
      }
      return svg;
    }

    /**
     * Load the stylesheet into the document once.
     * @returns the disposer that removes it.
     */
    function mountStyles() {
      const style = document.createElement('style');
      style.dataset.dshTodoBoard = 'styles';
      style.textContent = STYLES + STYLES_ROWS;
      document.head.append(style);
      return () => style.remove();
    }

    /** The note's whole visual language, expressed only in the theme's tokens. */
    const STYLES = `
      .tb-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 25;
      }
      .tb-note {
        position: absolute;
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        pointer-events: auto;
        overflow: hidden;
        color: var(--dsw-alias-label-primary);
        font-family: var(--dsw-font-family, inherit);
        font-size: 13px;
        line-height: 1.45;
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 88%, transparent);
        backdrop-filter: blur(18px) saturate(140%);
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: var(--dsw-radius-lg, 16px);
        box-shadow: var(--dsw-shadow-lv2, 0 8px 24px rgba(0, 0, 0, 0.12));
        transition: box-shadow 160ms ease, transform 160ms ease;
      }
      .tb-note[data-collapsed] { height: auto !important; }
      .tb-head {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 10px 10px 14px;
        user-select: none;
        flex: 0 0 auto;
      }
      .tb-title {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        font-weight: 600;
        letter-spacing: 0.01em;
      }
      .tb-title svg { width: 16px; height: 16px; opacity: 0.75; flex: 0 0 auto; }
      .tb-badge {
        min-width: 18px;
        padding: 0 6px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 600;
        line-height: 18px;
        text-align: center;
        color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-layer-3);
      }
      .tb-badge[data-tone='alert'] {
        color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
      }
      .tb-spacer { flex: 1 1 auto; }
      .tb-iconbtn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        padding: 0;
        border: 0;
        border-radius: var(--dsw-radius-sm, 8px);
        color: var(--dsw-alias-label-secondary);
        background: transparent;
        cursor: pointer;
      }
      .tb-iconbtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .tb-iconbtn:focus-visible { outline: 2px solid var(--dsw-alias-link); outline-offset: 1px; }
      .tb-iconbtn svg { width: 15px; height: 15px; }
      .tb-iconbtn[data-open='true'] { color: var(--dsw-alias-link); background: var(--dsw-alias-interactive-bg-hover); }
      .tb-iconbtn[data-side] svg { transition: transform 140ms ease; }
      .tb-iconbtn[data-side='left'] svg { transform: rotate(180deg); }
      /* Collapsed: a compact small card with a few priority previews. */
      .tb-note[data-collapsed] .tb-head { cursor: pointer; padding-bottom: 6px; }
      .tb-note[data-collapsed] .tb-list { display: none; }
      .tb-note[data-collapsed] .tb-expand-tip {
        display: inline-flex;
        margin-left: 2px;
        font-size: 11px;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-preview { display: none; }
      .tb-note[data-collapsed] .tb-preview {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 2px 10px 10px;
        border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 60%, transparent);
      }
      .tb-preview-row {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        padding: 5px 6px;
        border-radius: var(--dsw-radius-sm, 8px);
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        cursor: pointer;
      }
      .tb-preview-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .tb-preview-row[data-tone='alert'] .tb-preview-dot { background: var(--dsw-alias-state-error-primary); }
      .tb-preview-row[data-tone='warn'] .tb-preview-dot { background: var(--dsw-alias-state-warn-primary, #b26a00); }
      .tb-preview-dot { width: 5px; height: 5px; flex: 0 0 auto; border-radius: 50%; background: currentColor; opacity: 0.7; }
      .tb-preview-text { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .tb-preview-empty { padding: 4px 6px 2px; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
      .tb-body {
        display: flex;
        flex-direction: column;
        min-height: 0;
        flex: 1 1 auto;
      }
      /* ---- Quick capture: folded behind an add button by default ---- */
      .tb-add {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        margin: 10px 12px 4px;
        padding: 0 12px;
        height: 32px;
        border: 1px dashed var(--dsw-alias-border-l2);
        border-radius: var(--dsw-radius-sm, 8px);
        color: var(--dsw-alias-link);
        background: color-mix(in srgb, var(--dsw-alias-link) 6%, transparent);
        font: inherit;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
        flex: 0 0 auto;
        transition: background 140ms ease, border-color 140ms ease;
      }
      .tb-add:hover { background: color-mix(in srgb, var(--dsw-alias-link) 12%, transparent); border-color: var(--dsw-alias-link); }
      .tb-add svg { width: 14px; height: 14px; }
      .tb-add:focus-visible { outline: 2px solid var(--dsw-alias-link); outline-offset: 1px; }
      .tb-composer-foot-holder { display: contents; }
      .tb-composer {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 4px 12px 12px;
        flex: 0 0 auto;
      }
      .tb-capture {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 11px 11px 10px 13px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-md, 12px);
        background:
          linear-gradient(180deg,
            color-mix(in srgb, var(--dsw-alias-bg-layer-1) 70%, var(--dsw-alias-bg-base)) 0%,
            var(--dsw-alias-bg-base) 100%);
        box-shadow: inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-bg-layer-3) 45%, transparent);
        transition: border-color 160ms ease, box-shadow 160ms ease;
      }
      .tb-capture:focus-within {
        border-color: color-mix(in srgb, var(--dsw-alias-link) 60%, var(--dsw-alias-border-l1));
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-link) 12%, transparent);
      }
      /* The capture box folds away so the list always keeps room. */
      .tb-composer[data-capture='false'] .tb-capture { display: none; }
      .tb-composer[data-capture='true'] .tb-add { display: none; }
      .tb-capture-label {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 10.5px;
        font-weight: 700;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-fold-capture {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        padding: 0;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--dsw-alias-label-tertiary);
        cursor: pointer;
        transform: rotate(180deg);
      }
      .tb-fold-capture:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .tb-fold-capture svg { width: 12px; height: 12px; }
      .tb-capture-label::before {
        content: "";
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--dsw-alias-link);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-link) 16%, transparent);
      }
      .tb-input {
        width: 100%;
        box-sizing: border-box;
        min-height: 40px;
        max-height: 120px;
        border: 0;
        outline: none;
        resize: none;
        padding: 0;
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 14px;
        line-height: 1.5;
        background: transparent;
      }
      .tb-input::placeholder { color: var(--dsw-alias-label-tertiary); font-size: 13px; }
      .tb-capture-foot {
        display: flex;
        align-items: center;
        gap: 6px;
        padding-top: 7px;
        border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 60%, transparent);
      }
      .tb-due-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        min-width: 0;
        height: 28px;
        padding: 0 7px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-sm, 8px);
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-secondary);
        font-size: 11.5px;
        white-space: nowrap;
        transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
      }
      .tb-due-chip:hover { border-color: var(--dsw-alias-link); color: var(--dsw-alias-link); }
      .tb-due-chip[data-set="true"] {
        border-color: color-mix(in srgb, var(--dsw-alias-link) 45%, transparent);
        color: var(--dsw-alias-link);
        background: color-mix(in srgb, var(--dsw-alias-link) 8%, transparent);
      }
      .tb-due-chip svg { width: 13px; height: 13px; flex: 0 0 auto; }
      .tb-due-chip input[type="datetime-local"] {
        width: 0;
        min-width: 0;
        padding: 0;
        border: 0;
        outline: none;
        font: inherit;
        font-size: 11px;
        color: var(--dsw-alias-label-primary);
        background: transparent;
        color-scheme: light dark;
        opacity: 0;
        flex: 0 0 auto;
        transition: width 180ms ease, opacity 180ms ease;
      }
      .tb-due-chip[data-open="true"] input[type="datetime-local"] { width: 152px; opacity: 1; }
      .tb-due-clear {
        border: 0;
        padding: 0 2px;
        border-radius: 4px;
        background: transparent;
        color: var(--dsw-alias-label-tertiary);
        font-size: 14px;
        line-height: 1;
        cursor: pointer;
      }
      .tb-due-clear:hover { color: var(--dsw-alias-state-error-primary); }
      /* Deadline presets: one-tap chips plus a custom panel. */
      .tb-presets {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 5px;
        padding: 2px 0 1px;
      }
      .tb-preset {
        height: 27px;
        padding: 0 8px;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-1);
        font: inherit;
        font-size: 11.5px;
        cursor: pointer;
        transition: color 140ms ease, border-color 140ms ease, background 140ms ease;
      }
      .tb-preset:hover { border-color: var(--dsw-alias-link); color: var(--dsw-alias-link); }
      .tb-preset[data-active='true'] {
        border-color: var(--dsw-alias-link);
        color: var(--dsw-alias-link);
        background: color-mix(in srgb, var(--dsw-alias-link) 12%, transparent);
        font-weight: 600;
      }
      .tb-preset[data-custom='true'] { border-style: dashed; }
      .tb-due-custom { display: none; padding-top: 2px; }
      .tb-due-custom[data-open='true'] { display: block; }
      .tb-due-custom input[type='datetime-local'] {
        width: 100%;
        box-sizing: border-box;
        height: 32px;
        padding: 0 9px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-sm, 8px);
        color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-base);
        font: inherit;
        font-size: 12px;
        outline: none;
        color-scheme: light dark;
      }
      .tb-due-custom input:focus { border-color: var(--dsw-alias-link); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-link) 14%, transparent); }
      .tb-submit {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 30px;
        margin-left: auto;
        padding: 0 12px 0 13px;
        border: 1px solid transparent;
        border-radius: var(--dsw-radius-sm, 8px);
        color: var(--dsw-alias-label-primary-foreground);
        background: var(--dsw-alias-button-primary-fill);
        font: inherit;
        font-size: 12.5px;
        font-weight: 600;
        letter-spacing: 0.01em;
        cursor: pointer;
        box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-link)) 30%, transparent);
        transition: transform 120ms ease, box-shadow 120ms ease, filter 120ms ease;
      }
      .tb-submit svg { width: 14px; height: 14px; }
      .tb-submit:hover:not(:disabled) { filter: brightness(1.08); box-shadow: 0 2px 6px color-mix(in srgb, var(--dsw-alias-brand-primary, var(--dsw-alias-link)) 40%, transparent); }
      .tb-submit:active:not(:disabled) { transform: translateY(1px); box-shadow: none; }
      .tb-submit:disabled { opacity: 0.4; cursor: default; box-shadow: none; }
      .tb-submit:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, var(--dsw-alias-link)); outline-offset: 2px; }
      .tb-list {
        flex: 1 1 auto;
        min-height: 96px;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 0 6px 8px;
      }
      /* Fade the last visible row so a scrolled list never looks cut off. */
      .tb-list[data-more='true'] {
        -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 22px), transparent 100%);
        mask-image: linear-gradient(to bottom, #000 calc(100% - 22px), transparent 100%);
      }
      .tb-list::-webkit-scrollbar { width: 8px; }
      .tb-list::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 32%, transparent);
      }
      .tb-group {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 8px 4px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-group[data-tone='alert'] { color: var(--dsw-alias-state-error-primary); }
      .tb-fold {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: 0;
        padding: 2px 4px;
        margin-left: -4px;
        border-radius: var(--dsw-radius-xs, 6px);
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
      .tb-fold:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .tb-fold svg { width: 12px; height: 12px; transition: transform 140ms ease; }
      .tb-fold[data-collapsed='true'] svg { transform: rotate(-90deg); }
    `;
    /** Second half of the card's stylesheet: rows and edit form. */
    const STYLES_ROWS = `
      .tb-row {
        position: relative;
        display: grid;
        grid-template-columns: auto 1fr auto;
        align-items: start;
        gap: 8px;
        padding: 7px 8px;
        border-radius: var(--dsw-radius-sm, 8px);
      }
      .tb-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .tb-row[data-editing='true'] { background: var(--dsw-alias-bg-layer-1); }
      .tb-tick {
        appearance: none;
        width: 15px;
        height: 15px;
        margin: 2px 0 0;
        border: 1.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.4));
        border-radius: 5px;
        background: transparent;
        cursor: pointer;
        flex: 0 0 auto;
        transition: background 120ms ease, border-color 120ms ease;
      }
      .tb-tick:hover { border-color: var(--dsw-alias-link); }
      .tb-tick:focus-visible { outline: 2px solid var(--dsw-alias-link); outline-offset: 1px; }
      .tb-tick:checked {
        border-color: var(--dsw-alias-link);
        background: var(--dsw-alias-link);
        background-image: linear-gradient(45deg, transparent 46%, var(--dsw-alias-bg-base) 46%, var(--dsw-alias-bg-base) 54%, transparent 54%), linear-gradient(-45deg, transparent 46%, var(--dsw-alias-bg-base) 46%, var(--dsw-alias-bg-base) 54%, transparent 54%);
        background-size: 5px 5px, 5px 5px;
        background-position: 2.5px 5px, 5px 5px;
        background-repeat: no-repeat;
      }
      .tb-main { min-width: 0; }
      .tb-text {
        display: block;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        cursor: text;
      }
      .tb-row[data-done='true'] .tb-text {
        color: var(--dsw-alias-label-tertiary);
        text-decoration: line-through;
        text-decoration-color: color-mix(in srgb, var(--dsw-alias-label-tertiary) 70%, transparent);
      }
      .tb-body-note {
        margin-top: 2px;
        font-size: 12px;
        color: var(--dsw-alias-label-secondary);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      .tb-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-top: 3px;
        font-size: 11.5px;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-meta[data-tone='alert'] { color: var(--dsw-alias-state-error-primary); font-weight: 600; }
      .tb-meta[data-tone='warn'] { color: var(--dsw-alias-state-warn-primary, #b26a00); }
      .tb-tag {
        padding: 0 5px;
        border-radius: 999px;
        font-size: 10.5px;
        line-height: 15px;
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-3);
      }
      .tb-agent { color: var(--dsw-alias-link); }
      .tb-row-tools {
        display: flex;
        gap: 2px;
        opacity: 0;
        transition: opacity 120ms ease;
      }
      .tb-row:hover .tb-row-tools, .tb-row:focus-within .tb-row-tools { opacity: 1; }
      .tb-row[data-done='true'] .tb-row-tools .tb-edit { visibility: hidden; }
      .tb-editor {
        display: flex;
        flex-direction: column;
        gap: 8px;
        grid-column: 1 / -1;
        margin-top: 8px;
        padding: 11px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-md, 12px);
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 60%, transparent);
      }
      .tb-editor-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
      .tb-editor input[type="text"], .tb-editor textarea, .tb-editor input[type="datetime-local"] {
        width: 100%;
        box-sizing: border-box;
        padding: 8px 10px;
        border-radius: var(--dsw-radius-sm, 8px);
        border: 1px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-base);
        font: inherit;
        font-size: 12.5px;
        outline: none;
        transition: border-color 140ms ease, box-shadow 140ms ease;
        color-scheme: light dark;
      }
      .tb-editor textarea { resize: vertical; min-height: 52px; line-height: 1.5; }
      .tb-editor input:focus, .tb-editor textarea:focus {
        border-color: var(--dsw-alias-link);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-link) 12%, transparent);
      }
      .tb-editor-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
      .tb-editor-actions button {
        height: 28px;
        padding: 0 12px;
        border-radius: var(--dsw-radius-sm, 8px);
        border: 1px solid var(--dsw-alias-border-l1);
        font: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-base);
        transition: background 120ms ease, border-color 120ms ease;
      }
      .tb-editor-actions button:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .tb-editor-actions button[data-kind="primary"] {
        color: var(--dsw-alias-label-primary-foreground);
        border-color: transparent;
        background: var(--dsw-alias-button-primary-fill);
        font-weight: 600;
      }
      .tb-editor-actions button[data-kind="primary"]:hover { filter: brightness(1.08); }
      .tb-editor-actions button[data-kind="link"] { border-color: transparent; background: transparent; color: var(--dsw-alias-link); }
      .tb-editor-actions button[data-kind="danger"] { color: var(--dsw-alias-state-error-primary); border-color: transparent; background: transparent; }
      .tb-editor-actions button[data-armed="true"] { color: var(--dsw-alias-bg-base); border-color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-state-error-primary); }
      .tb-empty {
        padding: 18px 14px 22px;
        text-align: center;
        font-size: 12.5px;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-error {
        margin: 0 10px 8px;
        padding: 6px 8px;
        border-radius: var(--dsw-radius-xs, 6px);
        font-size: 12px;
        color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
      }
      /* ---- Custom deadline picker: a compact month grid + time ---- */
      .tb-cal {
        position: fixed;
        z-index: 60;
        width: 264px;
        box-sizing: border-box;
        padding: 10px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: var(--dsw-radius-md, 12px);
        background: var(--dsw-alias-bg-layer-2);
        box-shadow: var(--dsw-shadow-lv3, 0 16px 40px rgba(0, 0, 0, 0.28));
        backdrop-filter: blur(18px) saturate(140%);
        pointer-events: auto;
        color: var(--dsw-alias-label-primary);
        font-size: 12px;
      }
      .tb-cal-head {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 0 2px 8px;
      }
      .tb-cal-title {
        flex: 1 1 auto;
        min-width: 0;
        text-align: center;
        font-size: 12.5px;
        font-weight: 600;
      }
      .tb-cal-nav {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 0;
        border-radius: var(--dsw-radius-xs, 6px);
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
      }
      .tb-cal-nav:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .tb-cal-nav svg { width: 14px; height: 14px; }
      .tb-cal-nav[data-dir='prev'] svg { transform: rotate(90deg); }
      .tb-cal-nav[data-dir='next'] svg { transform: rotate(-90deg); }
      .tb-cal-dow, .tb-cal-grid {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 2px;
      }
      .tb-cal-dow span {
        padding: 2px 0 5px;
        text-align: center;
        font-size: 10.5px;
        font-weight: 600;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-cal-day {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 30px;
        padding: 0;
        border: 1px solid transparent;
        border-radius: var(--dsw-radius-xs, 6px);
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease;
      }
      .tb-cal-day:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .tb-cal-day[data-outside='true'] { color: var(--dsw-alias-label-tertiary); opacity: 0.55; }
      .tb-cal-day[data-today='true'] { border-color: color-mix(in srgb, var(--dsw-alias-link) 45%, transparent); font-weight: 600; }
      .tb-cal-day[data-selected='true'] {
        border-color: var(--dsw-alias-link);
        background: var(--dsw-alias-button-primary-fill);
        color: var(--dsw-alias-label-primary-foreground);
        font-weight: 600;
      }
      .tb-cal-time {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 65%, transparent);
        font-size: 11px;
        color: var(--dsw-alias-label-secondary);
      }
      .tb-cal-time select {
        height: 26px;
        padding: 0 4px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-xs, 6px);
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 11.5px;
        outline: none;
      }
      .tb-cal-time select:focus { border-color: var(--dsw-alias-link); }
      .tb-cal-time > svg {
        width: 14px;
        height: 14px;
        flex: 0 0 auto;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-cal-nodue {
        flex: 0 0 auto;
        white-space: nowrap;
        font-size: 10.5px;
        color: var(--dsw-alias-label-tertiary);
      }
      .tb-cal-foot {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 9px;
      }
      .tb-cal-btn {
        height: 27px;
        padding: 0 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-sm, 8px);
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-secondary);
        font: inherit;
        font-size: 11.5px;
        cursor: pointer;
      }
      .tb-cal-btn:hover { border-color: var(--dsw-alias-link); color: var(--dsw-alias-link); }
      .tb-cal-btn[data-kind='primary'] {
        margin-left: auto;
        border-color: transparent;
        background: var(--dsw-alias-button-primary-fill);
        color: var(--dsw-alias-label-primary-foreground);
        font-weight: 600;
      }
      .tb-cal-btn[data-kind='primary']:hover { filter: brightness(1.08); color: var(--dsw-alias-label-primary-foreground); }
          /* A row scrolled to from the collapsed preview. */
      .tb-row[data-spotlight='true'] { animation: tb-spotlight 1.6s ease-out; }
      @keyframes tb-spotlight {
        0% { background: color-mix(in srgb, var(--dsw-alias-link) 30%, transparent); }
        100% { background: transparent; }
      }
      @media (prefers-reduced-motion: reduce) {
        .tb-note, .tb-fold svg { transition: none; }
      }
    `;
    /**
     * Local time value for `<input type="datetime-local">`.
     * @param date - the instant.
     * @returns the `YYYY-MM-DDTHH:mm` text, or an empty string.
     */
    function localInputValue(date) {
      if (date === null) return '';
      const pad = (value) => String(value).padStart(2, '0');
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
        'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    /**
     * Render the docked card.
     * @param root - card layer element.
     * @param ctx - Client plugin context.
     * @returns teardown for everything the note attached.
     */
    function mountNote(root, ctx) {
      /** Locale-bound copy, refreshed when the GUI language changes. */
      let t = dictionaryFor('zh');
      /** This browser's UI state. */
      const state = readState();
      /** Last known board. */
      let tasks = [];
      /** Board revision the long poll resumes from. */
      let revision = -1;
      /** Id of the row being edited in place. */
      let editingId = null;
      /** Id whose delete button is armed for a second click. */
      let armedId = null;
      /** Whether the board changed under an open editor and we last saw it. */
      let lastError = '';
      /** Stop flag for the long poll. */
      let stopped = false;
      /** Handle of the pending long poll, if any. */
      let pollAbort = null;
      /** Pending composer deadline, kept across re-renders. */
      let composerDue = '';

  /**
   * Rows of one bucket, in display order.
   * @param now - reference time.
   * @param bucket - bucket name.
   * @returns the open tasks in that bucket.
   */
  function bucketRows(now, bucket) {
    return ordered().filter((task) => task.completedAt === null && bucketOf(task, now) === bucket);
  }
      const say = (key, params) => format(t[key] || key, params);
      const record = (next) => {
      Object.assign(state, next);
      writeState(state);
      };

      /** @returns tasks in display order. */
      const ordered = () => [...tasks].sort(compareTasks);

      /**
      * Apply the authoritative board from the Host.
      * @param payload - `{ revision, tasks }`.
      */
      const adopt = (payload) => {
      revision = payload.revision;
      tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
      if (editingId !== null && !tasks.some((task) => task.id === editingId)) editingId = null;
      if (armedId !== null && !tasks.some((task) => task.id === armedId)) armedId = null;
      };

      /**
      * Send one API request.
      * @param method - HTTP method.
      * @param tail - route tail after the API root.
      * @param body - JSON body, when any.
      * @returns the parsed answer.
      */
      async function request(method, tail, body) {
      const init = { method, credentials: 'same-origin', cache: 'no-store' };
      if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
      }
      const response = await fetch(API + '/' + tail, init);
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error((payload && payload.error) || ('HTTP ' + String(response.status)));
      return payload;
      }

      /**
      * Run one mutation, then repaint from the answer.
      * @param method - HTTP method.
      * @param tail - route tail.
      * @param body - JSON body.
      */
      async function mutate(method, tail, body) {
      try {
      lastError = '';
      const payload = await request(method, tail, body);
      if (payload.tasks !== undefined) adopt(payload);
      else {
      const fresh = await request('GET', 'list');
      adopt(fresh);
      }
      } catch (error) {
      lastError = say('saveFailed', { message: error instanceof Error ? error.message : String(error) });
      }
      render();
      }

      /** Reload the whole board. */
      async function reload() {
      try {
      lastError = '';
      adopt(await request('GET', 'list'));
      } catch (error) {
      lastError = say('loadFailed', { message: error instanceof Error ? error.message : String(error) });
      }
      render();
      }

      /**
      * Keep the local board live while the note is open.
      * @returns a function that stops the loop.
      */
      function startPolling() {
      let handle = null;
      let timer = null;
      const schedule = (delay) => {
      if (stopped) return;
      timer = setTimeout(tick, delay);
      };
      const tick = async () => {
      if (stopped) return;
      handle = typeof AbortController === 'function' ? new AbortController() : null;
      pollAbort = handle;
      try {
      const response = await fetch(API + '/stream?since=' + String(revision), {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: handle === null ? undefined : handle.signal,
      });
      const payload = await response.json();
      if (payload.revision !== revision) await reload();
      schedule(0);
      } catch {
      schedule(RETRY_MS);
      }
      };
      void tick();
      return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      if (pollAbort !== null) pollAbort.abort();
      };
      }

      /* ---------- rendering ---------- */

      /** Root of the docked card; reused across renders. */
      const note = h('section', { class: 'tb-note', role: 'complementary', 'aria-label': say('title') });

      /**
      * Paint one task row.
      * @param task - stored task.
      * @param now - current instant.
      * @returns the row element.
      */
      function rowFor(task, now) {
      const due = parseInstant(task.dueAt);
      const done = task.completedAt !== null;
      const bucket = bucketOf(task, now);
      const tone = bucket === 'overdue' ? 'alert' : bucket === 'soon' ? 'warn' : '';
      const editing = editingId === task.id;

      const tick = h('input', {
      class: 'tb-tick', type: 'checkbox', checked: done, 'aria-label': task.title,
      onChange: (event) => {
      void mutate('POST', 'update', { id: task.id, completed: event.target.checked });
      },
      });

      const meta = h('div', { class: 'tb-meta', dataset: { tone } });
      if (due !== null && !done) {
      meta.append(h('span', {
      text: bucket === 'overdue'
      ? say('overdueBy', { time: formatSpan(now.getTime() - due.getTime(), navigator.language) })
      : say('dueIn', { time: formatSpan(due.getTime() - now.getTime(), navigator.language) }),
      }));
      meta.append(h('span', { text: '·' }));
      meta.append(h('span', { text: formatDue(due, navigator.language, now) }));
      } else if (due !== null) {
      meta.append(h('span', { text: formatDue(due, navigator.language, now) }));
      } else {
      meta.append(h('span', { text: say('noDue') }));
      }
      meta.append(h('span', { text: '·' }));
      meta.append(h('span', {
      text: say('addedAt', { time: formatDue(parseInstant(task.createdAt) || now, navigator.language, now) }),
      }));
      if (task.source === 'agent') meta.append(h('span', { class: 'tb-agent', text: say('byAgent') }));
      for (const tag of task.tags) meta.append(h('span', { class: 'tb-tag', text: tag }));

      const tools = h('div', { class: 'tb-row-tools' });
      if (!editing) {
      tools.append(h('button', {
      class: 'tb-iconbtn tb-edit', type: 'button', title: say('edit'), 'aria-label': say('edit'),
      onClick: () => { editingId = task.id; render(); },
      }, icon('note')));
      tools.append(h('button', {
      class: 'tb-iconbtn',
      type: 'button',
      title: armedId === task.id ? say('removeConfirm') : say('remove'),
      'aria-label': say('remove'),
      dataset: { armed: armedId === task.id ? 'true' : 'false' },
      style: armedId === task.id ? { color: 'var(--dsw-alias-state-error-primary)' } : undefined,
      onClick: () => {
      if (armedId === task.id) {
      armedId = null;
      void mutate('POST', 'remove', { id: task.id });
      return;
      }
      armedId = task.id;
      render();
      },
      }, icon('close')));
      }

      const main = h('div', { class: 'tb-main' }, h('span', { class: 'tb-text', text: task.title }));
      if (task.note !== '') main.append(h('div', { class: 'tb-body-note', text: task.note }));
      main.append(meta);

      const row = h('div', {
      class: 'tb-row',
      dataset: { done: done ? 'true' : 'false', editing: editing ? 'true' : 'false', tone, taskId: task.id },
      }, tick, main, tools);
      if (editing) row.append(editorFor(task));
      main.addEventListener('dblclick', () => { editingId = task.id; render(); });
      return row;
      }

      /**
      * Build the in-place editor for one task.
      * @param task - stored task.
      * @returns the editor element.
      */
      function editorFor(task) {
      const title = h('input', { type: 'text', value: task.title, 'aria-label': say('edit') });
      const body = h('textarea', { rows: '2', placeholder: say('note'), 'aria-label': say('note') });
      body.value = task.note;
      /** Local `YYYY-MM-DDTHH:mm` text for this task's deadline. */
      let whenValue = localInputValue(parseInstant(task.dueAt));
      const editorPresets = h('div', { class: 'tb-presets' });
      const editorSpecs = [
        ['today', 'presetToday'], ['tomorrow', 'presetTomorrow'], ['nextweek', 'presetNextWeek'],
      ];
      for (const [key, labelKey] of editorSpecs) {
        const value = presetDueValue(key);
        editorPresets.append(h('button', {
          class: 'tb-preset', type: 'button', text: say(labelKey),
          dataset: { preset: key, active: whenValue === value ? 'true' : 'false' },
          onClick: () => {
            const next = whenValue === value ? '' : value;
            whenValue = next;
            editorPresets.querySelectorAll('.tb-preset[data-preset]').forEach((el) => {
              el.dataset.active = el.dataset.preset === key && next !== '' ? 'true' : 'false';
            });
          },
        }));
      }
      editorPresets.append(h('button', {
        class: 'tb-preset', type: 'button', dataset: { custom: 'true' }, text: say('customDue'),
        onClick: () => {
          openDuePicker({
            anchor: editorPresets.querySelector('.tb-preset[data-custom]'),
            initial: whenValue,
            onSubmit: (text) => {
              whenValue = text;
              editorPresets.querySelectorAll('.tb-preset[data-preset]').forEach((el) => { el.dataset.active = 'false'; });
              editorPresets.querySelector('.tb-preset[data-custom]').dataset.active = 'true';
            },
            onClear: () => {
              whenValue = '';
              editorPresets.querySelectorAll('.tb-preset').forEach((el) => { el.dataset.active = 'false'; });
            },
          });
        },
      }), h('button', {
        class: 'tb-preset', type: 'button', text: say('dueClear'),
        onClick: () => {
          whenValue = '';
          editorPresets.querySelectorAll('.tb-preset').forEach((el) => { el.dataset.active = 'false'; });
        },
      }));
      let armed = false;
      const remove = h('button', { type: 'button', 'data-kind': 'danger' }, say('remove'));
      remove.addEventListener('click', () => {
      if (!armed) {
      armed = true;
      remove.dataset.armed = 'true';
      remove.textContent = say('removeConfirm');
      return;
      }
      editingId = null;
      void mutate('POST', 'remove', { id: task.id });
      });
      const save = () => {
      const nextTitle = title.value.trim();
      if (nextTitle === '') return;
      editingId = null;
      void mutate('POST', 'update', {
      id: task.id,
      title: nextTitle,
      note: body.value,
      dueAt: whenValue === '' ? null : new Date(whenValue).toISOString(),
      });
      };
      const editor = h('div', { class: 'tb-editor' },
      title,
      body,
      editorPresets,
      h('div', { class: 'tb-editor-actions' },
      h('button', { type: 'button', 'data-kind': 'primary', onClick: save }, say('save')),
      h('button', { type: 'button', onClick: () => { editingId = null; render(); } }, say('collapse')),
      h('span', { style: { flex: '1 1 auto' } }),
      remove),
      );
      title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); save(); }
      if (event.key === 'Escape') { event.preventDefault(); editingId = null; render(); }
      });
      queueMicrotask(() => { try { title.focus(); title.setSelectionRange(title.value.length, title.value.length); } catch { /* detached */ } });
      return editor;
      }

      /**
      * Find the conversation column and the frame that hosts our layer.
      * The frame is the grid that lays out sidebar / center / rightbar.
      * @returns `{ frame, center }` when found, otherwise `{ frame: null, center: null }`.
      */
      function findCenter() {
      const overlay = document.querySelector('[data-shell-overlay]');
      const frame = overlay !== null ? overlay.parentElement : null;
      const center = document.querySelector('.centerCol, [class*="centerCol"]');
      return { frame: frame !== null ? frame : null, center: center !== null ? center : null };
      }

      /**
      * Anchor the card inside the conversation column. The layer shares the
      * frame's coordinate system; when the frame is unavailable it falls back
      * to viewport coordinates with the layer pinned to the body.
      */
      function placeCard() {
      const { center } = findCenter();
      const noteEl = note;
      if (center === null) {
        // Layout not up yet: park the card at a safe viewport corner.
        noteEl.style.left = 'auto';
        noteEl.style.right = '20px';
        noteEl.style.top = '20px';
        noteEl.style.width = DEFAULT_WIDTH + 'px';
        noteEl.style.maxHeight = DEFAULT_HEIGHT + 'px';
        return;
      }
      const rect = center.getBoundingClientRect();
      // Never let the card leave the conversation column, but keep a usable
      // minimum width instead of hiding it entirely.
      const cardWidth = Math.max(200, Math.min(DEFAULT_WIDTH, rect.width - 24));
      const cardHeight = Math.max(200, Math.min(DEFAULT_HEIGHT, rect.height - 24));
      const rightGap = state.side === 'right' ? 20 : 0;
      const x = state.side === 'left'
        ? rect.left + 12
        : rect.right - cardWidth - rightGap;
      noteEl.style.left = Math.round(x) + 'px';
      noteEl.style.right = 'auto';
      noteEl.style.top = Math.round(rect.top + 12) + 'px';
      noteEl.style.width = Math.round(cardWidth) + 'px';
      noteEl.style.maxHeight = Math.round(cardHeight) + 'px';
      noteEl.style.display = '';
      }
      /** Currently mounted deadline picker, if any. */
      let pickerTeardown = null;

      /** Close the deadline picker when one is open. */
      function closeDuePicker() {
        if (pickerTeardown !== null) {
          const teardown = pickerTeardown;
          pickerTeardown = null;
          teardown();
        }
      }

      /**
       * Open the compact month-grid deadline picker under an anchor element.
       * The panel is mounted on document.body so the card cannot clip it.
       * @param options - anchor, initial `YYYY-MM-DDTHH:mm`, commit and clear hooks.
       */
      function openDuePicker(options) {
        closeDuePicker();
        const pad = (value) => String(value).padStart(2, '0');
        const start = parseInstant(options.initial === '' ? null : options.initial);
        const base = start !== null ? new Date(start) : new Date();
        if (start === null) {
          if (base.getHours() >= 18) base.setDate(base.getDate() + 1);
          base.setHours(18, 0, 0, 0);
        }
        let viewYear = base.getFullYear();
        let viewMonth = base.getMonth();
        let chosen = { year: base.getFullYear(), month: base.getMonth(), day: base.getDate(), hour: base.getHours(), minute: base.getMinutes() };
        const panel = h('div', { class: 'tb-cal', role: 'dialog', 'aria-label': say('pickDue') });
        const now = new Date();

        const commit = () => {
          const text = chosen.year + '-' + pad(chosen.month + 1) + '-' + pad(chosen.day) +
            'T' + pad(chosen.hour) + ':' + pad(chosen.minute);
          options.onSubmit(text);
          closeDuePicker();
        };

        const renderPanel = () => {
          const head = h('div', { class: 'tb-cal-head' },
            h('button', {
              class: 'tb-cal-nav', type: 'button', dataset: { dir: 'prev' },
              title: say('prevMonth'), 'aria-label': say('prevMonth'),
              onClick: () => {
                viewMonth -= 1;
                if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
                renderPanel();
              },
            }, icon('chevron')),
            h('span', { class: 'tb-cal-title', text: viewYear + ' / ' + pad(viewMonth + 1) }),
            h('button', {
              class: 'tb-cal-nav', type: 'button', dataset: { dir: 'next' },
              title: say('nextMonth'), 'aria-label': say('nextMonth'),
              onClick: () => {
                viewMonth += 1;
                if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
                renderPanel();
              },
            }, icon('chevron')));

          const dows = h('div', { class: 'tb-cal-dow' });
          for (const label of say('weekdays').split('')) dows.append(h('span', { text: label }));

          const first = new Date(viewYear, viewMonth, 1);
          const offset = (first.getDay() + 6) % 7;
          const startDate = new Date(viewYear, viewMonth, 1 - offset);
          const grid = h('div', { class: 'tb-cal-grid' });
          for (let index = 0; index < 42; index += 1) {
            const cell = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + index);
            const outside = cell.getMonth() !== viewMonth;
            const isToday = cell.toDateString() === now.toDateString();
            const isSelected = cell.getFullYear() === chosen.year && cell.getMonth() === chosen.month && cell.getDate() === chosen.day;
            grid.append(h('button', {
              class: 'tb-cal-day', type: 'button', text: String(cell.getDate()),
              dataset: { outside: outside ? 'true' : 'false', today: isToday ? 'true' : 'false', selected: isSelected ? 'true' : 'false' },
              onClick: () => {
                chosen = { year: cell.getFullYear(), month: cell.getMonth(), day: cell.getDate(), hour: chosen.hour, minute: chosen.minute };
                if (outside) { viewYear = cell.getFullYear(); viewMonth = cell.getMonth(); }
                renderPanel();
              },
            }));
          }

          const hours = h('select', { 'aria-label': say('hourLabel') });
          for (let hour = 0; hour < 24; hour += 1) {
            hours.append(h('option', { value: String(hour), text: pad(hour), selected: hour === chosen.hour }));
          }
          hours.addEventListener('change', () => { chosen.hour = Number(hours.value); });
          const minutes = h('select', { 'aria-label': say('minuteLabel') });
          for (let minute = 0; minute < 60; minute += 5) {
            minutes.append(h('option', { value: String(minute), text: pad(minute), selected: minute === chosen.minute }));
          }
          if (chosen.minute % 5 !== 0) {
            minutes.append(h('option', { value: String(chosen.minute), text: pad(chosen.minute), selected: true }));
          }
          minutes.addEventListener('change', () => { chosen.minute = Number(minutes.value); });

          const time = h('div', { class: 'tb-cal-time' },
            icon('calendar'), hours, document.createTextNode(':'), minutes,
            h('span', { style: { flex: '1 1 auto' } }),
            h('span', { class: 'tb-cal-nodue', text: options.initial === '' ? say('noDue') : '' }));

          const foot = h('div', { class: 'tb-cal-foot' },
            h('button', { class: 'tb-cal-btn', type: 'button', text: say('calClear'), onClick: () => { options.onClear(); closeDuePicker(); } }),
            h('button', { class: 'tb-cal-btn', type: 'button', dataset: { kind: 'primary' }, text: say('calDone'), onClick: commit }));

          panel.replaceChildren(head, dows, grid, time, foot);
          place();
        };

        const place = () => {
          const anchorRect = options.anchor.getBoundingClientRect();
          const rect = panel.getBoundingClientRect();
          const width = rect.width || 264;
          const height = rect.height || 320;
          let left = anchorRect.left;
          let top = anchorRect.bottom + 6;
          if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
          if (left < 8) left = 8;
          if (top + height > window.innerHeight - 8) top = anchorRect.top - height - 6;
          if (top < 8) top = 8;
          panel.style.left = Math.round(left) + 'px';
          panel.style.top = Math.round(top) + 'px';
        };

        const onPointerDown = (event) => {
          if (panel.contains(event.target)) return;
          if (options.anchor.contains(event.target)) return;
          closeDuePicker();
        };
        const onKeyDown = (event) => {
          if (event.key === 'Escape') { event.stopPropagation(); closeDuePicker(); }
        };

        document.body.append(panel);
        renderPanel();
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        const onResize = () => place();
        window.addEventListener('resize', onResize);
        pickerTeardown = () => {
          document.removeEventListener('pointerdown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('resize', onResize);
          panel.remove();
        };
      }

      /** Record the composer's text as one task. */
      async function submitComposer() {
      const title = draft.trim();
      if (title === '') return;
      const payload = { title };
      if (composerDue !== '') {
      const when = new Date(composerDue);
      if (!Number.isNaN(when.getTime())) payload.dueAt = when.toISOString();
      }
      draft = '';
      composerDue = '';
      await mutate('POST', 'create', payload);
      // Keep the composer open and focused so several tasks can be jotted in a row.
      focusComposer();
      }

      /** Bound composer state, shared by the composer re-renders. */
      let draft = '';

      root.append(note);
      // Wheel events over the card must not steal the conversation's scroll.
      // When the pointer is over a non-scrollable part of the card, scroll the
      // element underneath instead.
      note.addEventListener('wheel', (event) => {
        // If the wheel is over a list that can scroll itself, let it scroll.
        let el = event.target;
        while (el && el !== note) {
          const st = getComputedStyle(el);
          if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 1) return;
          el = el.parentElement;
        }
        // Otherwise forward the wheel to the conversation beneath the card.
        note.style.pointerEvents = 'none';
        const beneath = document.elementFromPoint(event.clientX, event.clientY);
        note.style.pointerEvents = '';
        let scroller = beneath;
        while (scroller) {
          const st = getComputedStyle(scroller);
          if (/(auto|scroll)/.test(st.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) {
            scroller.scrollTop += event.deltaY;
            event.preventDefault();
            return;
          }
          scroller = scroller.parentElement;
        }
      }, { passive: false });
      const onToggle = () => { record({ open: !state.open }); render(); };
      window.addEventListener('dsh-todo-board:toggle', onToggle);
      // Keep the card anchored when the sidebar/rightbar changes width. The
      // frame may mount after this plugin, so a MutationObserver waits for it.
      const observed = new Set();
      const observer = typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => placeCard()) : null;
      const attachLayout = () => {
        const { frame, center } = findCenter();
        if (frame === null || center === null) return false;
        if (observer !== null) {
          if (!observed.has(frame)) { observed.add(frame); observer.observe(frame); }
          if (!observed.has(center)) { observed.add(center); observer.observe(center); }
        }
        placeCard();
        return true;
      };
      let mutation = null;
      if (!attachLayout() && typeof MutationObserver === 'function') {
        mutation = new MutationObserver(() => {
          if (attachLayout() && mutation !== null) { mutation.disconnect(); mutation = null; }
        });
        mutation.observe(document.body, { childList: true, subtree: true });
      }
      render();
      void reload();
      const stopPolling = startPolling();
      const tickTimer = setInterval(render, TICK_MS);
      const onResize = () => { placeCard(); render(); };
      window.addEventListener('resize', onResize);

      return () => {
        stopped = true;
        stopPolling();
        clearInterval(tickTimer);
        if (observer !== null) observer.disconnect();
        if (mutation !== null) mutation.disconnect();
        window.removeEventListener('resize', onResize);
        window.removeEventListener('dsh-todo-board:toggle', onToggle);
        note.remove();
      };

      /* Re-focus the composer input after a re-render triggered by a chip click. */
      function focusComposer() {
        const field = note.querySelector('.tb-input');
        if (field === null) return;
        field.focus();
        const end = field.value.length;
        field.setSelectionRange(end, end);
      }

      function render() {
        t = dictionaryFor(document.documentElement.lang || navigator.language);
        const now = new Date();
        const open = ordered().filter((task) => task.completedAt === null);
        const overdue = open.filter((task) => bucketOf(task, now) === 'overdue').length;
        note.hidden = false;
        // The card stays in place in both states; only its body folds away.
        if (!state.open) note.dataset.collapsed = '';
        else note.removeAttribute('data-collapsed');
        chrome(note, open.length, overdue);
        placeCard();
      }
      /**
       * @param host - the note element.
       * @param openCount - unfinished task count.
       * @param overdueCount - overdue task count.
       */
      function chrome(host, openCount, overdueCount) {
        const now = new Date();
        const scrollTop = host.querySelector('.tb-list') === null ? 0 : host.querySelector('.tb-list').scrollTop;
        const head = h('header', { class: 'tb-head' },
        h('span', { class: 'tb-title' }, icon('calendar'), document.createTextNode(say('title'))),
        h('span', {
        class: 'tb-badge',
        dataset: { tone: overdueCount > 0 ? 'alert' : '' },
        text: String(openCount),
        title: say('count', { count: openCount }),
        }),
        h('span', { class: 'tb-expand-tip', text: state.open ? '' : say('expand') }),
        h('span', { class: 'tb-spacer' }),
        h('button', {
        class: 'tb-iconbtn', type: 'button', title: say('move'), 'aria-label': say('move'),
        dataset: { side: state.side },
        onClick: () => {
          const index = SIDES.indexOf(state.side);
          record({ side: SIDES[(index + 1) % SIDES.length] });
          render();
        },
        }, icon('panel')),
        h('button', {
        class: 'tb-iconbtn', type: 'button',
        title: state.open ? say('collapse') : say('expand'),
        'aria-label': state.open ? say('collapse') : say('expand'),
        onClick: () => { record({ open: !state.open }); render(); },
        }, icon('chevron')));
        // The whole header toggles the card when collapsed.
        head.addEventListener('click', (event) => {
          if (!state.open && (event.target === null || event.target.closest('button') === null)) {
            record({ open: true }); render();
          }
        });
        const input = h('textarea', {
        class: 'tb-input', rows: '1', placeholder: say('placeholder'), 'aria-label': say('placeholder'),
        });
        input.value = draft;
        input.addEventListener('input', () => {
        draft = input.value;
        input.style.height = 'auto';
        input.style.height = Math.min(120, input.scrollHeight) + 'px';
        });
        input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void submitComposer();
        } else if (event.key === 'Escape') {
        draft = '';
        input.value = '';
        }
        });
        queueMicrotask(() => {
        if (document.activeElement === input) return;
        input.style.height = 'auto';
        input.style.height = Math.min(120, input.scrollHeight) + 'px';
        });
        const submit = h('button', {
          class: 'tb-submit',
          type: 'button',
          disabled: draft.trim() === '',
        }, document.createTextNode(say('add')), icon('send'));
        submit.addEventListener('click', () => { void submitComposer(); });
        const capture = h('div', { class: 'tb-capture' },
          h('div', { class: 'tb-capture-label' },
            document.createTextNode(say('quickAdd')),
            h('span', { style: { flex: '1 1 auto' } }),
            h('button', {
              class: 'tb-fold-capture', type: 'button', title: say('foldCapture'), 'aria-label': say('foldCapture'),
              onClick: () => { record({ captureOpen: false }); render(); },
            }, icon('chevron'))),
          input);
        const presets = h('div', { class: 'tb-presets' });
        const presetSpecs = [
          ['today', 'presetToday'], ['tomorrow', 'presetTomorrow'], ['nextweek', 'presetNextWeek'],
        ];
        for (const [key, labelKey] of presetSpecs) {
          const value = presetDueValue(key);
          const active = composerDue === value;
          presets.append(h('button', {
            class: 'tb-preset', type: 'button',
            dataset: { preset: key, active: active ? 'true' : 'false' },
            title: say('presetDueHint', { label: say(labelKey) }),
            text: say(labelKey),
            onClick: () => {
              composerDue = active ? '' : value;
              render();
              focusComposer();
            },
          }));
        }
        presets.append(h('button', {
          class: 'tb-preset', type: 'button', dataset: { custom: 'true' },
          text: say('customDue'),
          onClick: () => {
            const anchor = presets.querySelector('.tb-preset[data-custom]');
            openDuePicker({
              anchor,
              initial: composerDue,
              onSubmit: (text) => { composerDue = text; render(); focusComposer(); },
              onClear: () => { composerDue = ''; render(); focusComposer(); },
            });
          },
        }));
        if (composerDue !== '') {
          presets.append(h('button', {
            class: 'tb-preset', type: 'button', text: say('dueClear'),
            onClick: () => { composerDue = ''; render(); focusComposer(); },
          }));
        }
        capture.append(presets);
        const dueChip = h('div', { class: 'tb-due-chip', dataset: { set: composerDue !== '' ? 'true' : 'false' } }, icon('calendar'),
          h('span', { text: composerDue !== '' ? formatDue(new Date(composerDue), navigator.language, new Date()) : say('dueHint') }));
        dueChip.addEventListener('click', () => {
          openDuePicker({
            anchor: dueChip,
            initial: composerDue,
            onSubmit: (text) => { composerDue = text; render(); focusComposer(); },
            onClear: () => { composerDue = ''; render(); focusComposer(); },
          });
        });
        const foot = h('div', { class: 'tb-capture-foot' }, dueChip, submit);
        capture.append(foot);
        const add = h('button', {
          class: 'tb-add', type: 'button', title: say('addOne'),
          onClick: () => { record({ captureOpen: true }); render(); queueMicrotask(() => input.focus()); },
        }, icon('plus'), document.createTextNode(say('addOne')));
        const composer = h('div', { class: 'tb-composer', dataset: { capture: state.captureOpen ? 'true' : 'false' } }, add, capture);
        const list = h('div', { class: 'tb-list', role: 'list' });
        const groups = [
        ['overdue', bucketRows(now, 'overdue'), 'alert'],
        ['soon', bucketRows(now, 'soon'), 'warn'],
        ['upcoming', bucketRows(now, 'upcoming'), ''],
        ['undated', bucketRows(now, 'undated'), ''],
        ];
        for (const [key, rows, tone] of groups) {
        if (rows.length === 0) continue;
        list.append(h('div', { class: 'tb-group', dataset: { tone } }, say(key), h('span', { text: String(rows.length) })));
        for (const task of rows) list.append(rowFor(task, now));
        }
        if (openCount === 0) list.append(h('div', { class: 'tb-empty', text: say('empty') }));
        const done = ordered().filter((task) => task.completedAt !== null);
        if (done.length > 0) {
        const fold = h('button', {
        class: 'tb-fold',
        type: 'button',
        dataset: { collapsed: state.showCompleted ? 'false' : 'true' },
        onClick: () => { record({ showCompleted: !state.showCompleted }); render(); },
        }, icon('chevron'), document.createTextNode(say('completed')), h('span', { text: String(done.length) }));
        list.append(h('div', { class: 'tb-group' }, fold));
        if (state.showCompleted) {
        for (const task of done) list.append(rowFor(task, now));
        } else if (done.length > 0 && openCount === 0) {
        list.append(h('div', { class: 'tb-empty', text: say('emptyCompleted') }));
        }
        }
        const body = h('div', { class: 'tb-body' }, state.open ? composer : h('div', { class: 'tb-preview' }));
        if (lastError !== '') body.append(h('div', { class: 'tb-error', text: lastError }));
        body.append(list);
        const preview = body.querySelector('.tb-preview');
        if (preview !== null) {
          const top = ordered().filter((task) => task.completedAt === null).slice(0, 3);
          if (top.length === 0) {
            preview.append(h('div', { class: 'tb-preview-empty', text: say('emptyPreview') }));
          } else {
            for (const task of top) {
              const tone = bucketOf(task, now) === 'overdue' ? 'alert' : bucketOf(task, now) === 'soon' ? 'warn' : '';
              preview.append(h('div', {
                class: 'tb-preview-row', dataset: { tone, taskId: task.id },
                onClick: () => {
                  record({ open: true, spotlight: task.id }); render();
                },
              }, h('span', { class: 'tb-preview-dot' }), h('span', { class: 'tb-preview-text', text: task.title })));
            }
          }
        }
        host.replaceChildren(head, body);
        if (state.spotlight !== undefined && state.spotlight !== null) {
          const target = Array.from(host.querySelectorAll('.tb-row')).find((el) => el.dataset.taskId === state.spotlight);
          if (target !== undefined) {
            target.dataset.spotlight = 'true';
            target.scrollIntoView({ block: 'center' });
            const id = state.spotlight;
            setTimeout(() => { if (state.spotlight === id) { record({ spotlight: null }); } }, 1700);
          }
        }
        const syncFade = () => {
          const more = list.scrollHeight > list.clientHeight + 2 && list.scrollTop + list.clientHeight < list.scrollHeight - 2;
          if (more) list.dataset.more = 'true';
          else delete list.dataset.more;
        };
        list.addEventListener('scroll', syncFade, { passive: true });
        queueMicrotask(() => { list.scrollTop = scrollTop; syncFade(); });
        }
    }
    /**
     * Paint the card: header, composer, grouped list.
     */

    /**
     * The global shortcut that shows or hides the note.
     *
     * Ctrl/Cmd+Shift+L is not claimed by the browser, and `editable` is in the
     * region list so the shortcut also works while the composer has focus.
     */
    const SHORTCUT = {
      id: 'todoBoard.toggle',
      combo: { code: 'KeyL', modifiers: ['primary', 'shift'] },
    };

    /**
     * Register the toggle shortcut on the shortcut service, if the GUI has one.
     *
     * The shortcut only survives inside the injected scope, so the service is
     * reached through ctx.inject and the registration is disposed with it.
     * @param ctx - Client plugin context.
     */
    function mountShortcut(ctx) {
      const registration = ctx.inject === undefined ? undefined : ctx.inject(['shortcuts'], (scope) => {
        const shortcuts = scope.shortcuts;
        if (shortcuts === undefined || shortcuts === null || typeof shortcuts.register !== 'function') return;
        scope.effect(() => shortcuts.register({
          id: SHORTCUT.id,
          label: () => dictionaryFor(document.documentElement.lang || navigator.language).shortcut,
          aliases: [],
          defaults: {
            'web:macos': SHORTCUT.combo,
            'web:windows': SHORTCUT.combo,
            'web:linux': SHORTCUT.combo,
            'desktop:macos': SHORTCUT.combo,
            'desktop:windows': SHORTCUT.combo,
            'desktop:linux': SHORTCUT.combo,
          },
          regions: ['page', 'editable'],
          modals: [],
          resolve: () => ({
            status: 'handled',
            run() {
              window.dispatchEvent(new CustomEvent('dsh-todo-board:toggle'));
            },
          }),
        }), 'todo-board: shortcut');
      });
      // ctx.inject returns a cordis plugin fiber: a thenable, not a real
      // Promise, so it has no .catch method. Swallow rejections through
      // Promise.resolve, the same way cordis handles thenables internally.
      if (registration !== undefined && typeof registration.then === 'function') {
        Promise.resolve(registration).catch(() => {});
      }
    }

    /**
     * Mount the card layer into the app frame so it can dock beside the
     * conversation. The layer is appended to the body initially; placeCard()
     * reparents it into the frame once the layout is available.
     * @param ctx - Client plugin context.
     * @returns teardown that removes the layer and stops its timers/polling.
     */
    function mountOverlay(ctx) {
      const layer = h('div', { class: 'tb-layer' });
      layer.dataset.plugin = 'dsh-todo-board';
      layer.dataset.surface = 'frame';
      document.body.append(layer);
      try {
        const detach = mountNote(layer, ctx);
        return () => {
          detach();
          layer.remove();
        };
      } catch (error) {
        // A half-mounted layer would linger as unstyled DOM and block the
        // page; remove it before reporting the failure.
        layer.remove();
        throw error;
      }
    }
    return {
      inject: [],
      apply(ctx) {
        // Mount the note first: it is the plugin's whole purpose and must
        // never be gated behind the optional shortcut registration.
        ctx.effect(() => mountStyles(), 'todo-board: styles');
        ctx.effect(() => mountOverlay(ctx), 'todo-board: note');
        ctx.effect(() => mountShortcut(ctx), 'todo-board: shortcut');
      },
    };
  },
});

