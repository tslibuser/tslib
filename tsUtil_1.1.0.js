/*
 * tsUtil - utility class for Tampermonkey scripts (Firefox / Ubuntu)
 * Version:   1.1.0
 * Generated: 2026-12-13 19:31 (Europe/Berlin, UTC+01:00)
 *
 * Changes vs 1.0.0:
 *  - new method showInConsole(object)
 *  - console has a content area (left) and a button area (right); default button area: close "x" only,
 *    the log filter buttons (T/E/W/I/D) appear while the log is shown
 *  - menu entry "console" renamed to "log console" (shows the log)
 *  - page stays scrollable to its end while the console is visible
 *
 * Usage: @require this file in your userscript and add
 *        // @grant GM_getValue
 *        // @grant GM_setValue
 *        (without the grants, settings are kept in localStorage of the page).
 * Use ONE instance per page; otherwise the buttons of several instances overlap.
 */
class tsUtil {
  static get VERSION() { return '1.1.0'; }
  static get BUILD_DATE() { return '2026-12-13 19:31 (Europe/Berlin, UTC+01:00)'; }
  static get STORAGE_KEY() { return 'tsUtil_settings'; }
  static get LOG_TYPES() { return ['error', 'warning', 'info', 'debug']; }
  static get CORNERS() { return ['bottom-right', 'bottom-left', 'top-right', 'top-left']; }
  static get DEFAULTS() {
    return { corner: 'bottom-right', distX: 4, distY: 4, buttonHeightMm: 6, fontSize: 13, consoleHeight: null };
  }

  // ------------------------------------------------------------------ public API

  /** Creates the class, builds the control elements and adds the default buttons. */
  constructor() {
    this._settings = this._loadSettings();
    this._logBuffer = [];
    this._maxLog = 5000;
    this._consoleVisible = false;
    this._mode = 'log';            // 'log' | 'object'
    this._objText = '';
    this._padSaved = null;
    this._filters = { time: false, error: true, warning: true, info: true, debug: true };
    this._menuEntries = [];
    this._menuOpen = false;
    this._dragging = false;
    this._buildUi();
    this._applyLayout();
    window.addEventListener('resize', () => this._applyLayout());
    document.addEventListener('pointerdown', (e) => {
      if (!this._menuOpen) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (e.target === this._host || path.includes(this._host)) return;
      this._toggleMenu(false);
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this._dlg.style.display === 'block') this._closeSettings();
      else if (this._menuOpen) this._toggleMenu(false);
    }, true);
    this.log('info', 'tsUtil ', this.version(), ' initialized');
  }

  /** Adds a tool button next to the ts button. Returns the button element. */
  addToolButton(name, callback) {
    return this._btn(String(name), 'b', this._dock, () => this._run(name, callback));
  }

  /** Adds an entry to the ts menu. */
  addMenuEntry(name, callback) {
    this._menuEntries.push({ name: String(name), cb: callback });
  }

  /**
   * log(logType, string1, string2, ...)
   * logType: "error" | "warning" | "info" | "debug".
   * The strings are concatenated WITHOUT separator (add spaces yourself).
   */
  log(logType, ...parts) {
    let type = String(logType === undefined ? 'info' : logType).toLowerCase();
    if (!tsUtil.LOG_TYPES.includes(type)) { parts.unshift(logType); type = 'info'; }
    const text = parts.map((p) => tsUtil._str(p)).join('');
    const fn = { error: 'error', warning: 'warn', info: 'info', debug: 'debug' }[type];
    try { console[fn](type + ': ' + text); } catch (e) { /* ignore */ }
    const entry = { time: new Date(), type, text };
    this._logBuffer.push(entry);
    let trimmed = false;
    while (this._logBuffer.length > this._maxLog) { this._logBuffer.shift(); trimmed = true; }
    if (this._consoleVisible && this._mode === 'log') {
      if (trimmed) { this._renderContent(); return; }
      if (this._filters[type]) {
        const log = this._logEl;
        const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
        log.appendChild(this._lineEl(entry));
        if (atBottom) log.scrollTop = log.scrollHeight;
      }
    }
  }

  /**
   * Opens the console (if not already open) and shows the given object in it,
   * replacing a previously shown object. Strings are shown as they are,
   * everything else as indented JSON.
   */
  showInConsole(object) {
    this._objText = tsUtil._fmtObj(object);
    this._mode = 'object';
    this._consoleVisible = true;
    this._applyLayout();
    this._renderContent();
  }

  /** Opens the console (if not already open) and shows the log buffer. */
  showLog() {
    this._mode = 'log';
    this._consoleVisible = true;
    this._applyLayout();
    this._renderContent();
  }

  /** Shows/hides/toggles the console (keeps the current content mode). */
  toggleConsole(force) {
    this._consoleVisible = force === undefined ? !this._consoleVisible : !!force;
    this._applyLayout();
    if (this._consoleVisible) this._renderContent();
  }

  /** Returns the version string, e.g. "1.1.0". */
  version() { return tsUtil.VERSION; }

  // ------------------------------------------------------------------ helpers

  static _str(p) {
    if (typeof p === 'string') return p;
    if (p instanceof Error) return p.stack || p.message;
    if (p !== null && typeof p === 'object') { try { return JSON.stringify(p); } catch (e) { /* fall through */ } }
    return String(p);
  }

  static _fmtObj(o) {
    if (typeof o === 'string') return o;
    if (o === undefined) return 'undefined';
    if (typeof o === 'function') return String(o);
    if (o instanceof Error) return o.stack || o.message;
    const seen = new WeakSet();
    try {
      const s = JSON.stringify(o, (k, v) => {
        if (typeof v === 'function') return '[Function ' + (v.name || 'anonymous') + ']';
        if (typeof v === 'bigint') return v.toString() + 'n';
        if (v !== null && typeof v === 'object') {
          if (seen.has(v)) return '[Circular or repeated]';
          seen.add(v);
        }
        return v;
      }, 2);
      return s === undefined ? String(o) : s;
    } catch (e) { return String(o); }
  }

  static _sanitize(o) {
    o = (o && typeof o === 'object') ? o : {};
    const D = tsUtil.DEFAULTS;
    const num = (v, min, max, def) => {
      v = Number(v);
      return isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
    };
    const noCh = o.consoleHeight === null || o.consoleHeight === undefined || o.consoleHeight === '';
    return {
      corner: tsUtil.CORNERS.includes(o.corner) ? o.corner : D.corner,
      distX: Math.round(num(o.distX, 0, 2000, D.distX)),
      distY: Math.round(num(o.distY, 0, 2000, D.distY)),
      buttonHeightMm: num(o.buttonHeightMm, 4, 20, D.buttonHeightMm),
      fontSize: Math.round(num(o.fontSize, 8, 40, D.fontSize)),
      consoleHeight: noCh ? null : Math.round(num(o.consoleHeight, 40, 5000, 100))
    };
  }

  _loadSettings() {
    let raw = null;
    try {
      raw = (typeof GM_getValue === 'function')
        ? GM_getValue(tsUtil.STORAGE_KEY, null)
        : localStorage.getItem(tsUtil.STORAGE_KEY);
    } catch (e) { /* ignore */ }
    let obj = {};
    if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch (e) { /* ignore */ } }
    else if (raw && typeof raw === 'object') obj = raw;
    return tsUtil._sanitize(obj);
  }

  _saveSettings() {
    const raw = JSON.stringify(this._settings);
    try {
      if (typeof GM_setValue === 'function') GM_setValue(tsUtil.STORAGE_KEY, raw);
      else localStorage.setItem(tsUtil.STORAGE_KEY, raw);
    } catch (e) { /* ignore */ }
  }

  _run(name, cb) {
    try { if (typeof cb === 'function') cb(); }
    catch (e) { this.log('error', 'Callback "', name, '" failed: ', (e && e.message) || e); }
  }

  _consoleHeightPx() {
    const max = Math.floor(window.innerHeight * 0.9);
    const h = this._settings.consoleHeight !== null ? this._settings.consoleHeight : Math.round(window.innerHeight / 8);
    return Math.max(40, Math.min(h, max));
  }

  _el(tag, parent, props) {
    const e = document.createElement(tag);
    if (props) {
      if (props.id) e.id = props.id;
      if (props.cls) e.className = props.cls;
      if (props.text !== undefined) e.textContent = props.text;
      if (props.title) e.title = props.title;
    }
    if (parent) parent.appendChild(e);
    return e;
  }

  _btn(text, cls, parent, onclick) {
    const b = this._el('button', parent, { cls, text });
    b.type = 'button';
    b.addEventListener('click', (e) => { e.stopPropagation(); onclick(e); });
    return b;
  }

  // ------------------------------------------------------------------ UI

  static get CSS() {
    return `
:host{all:initial}
*{box-sizing:border-box}
#r{font-family:sans-serif;font-size:var(--fs);color:#fff}
.b{background:#000;color:#fff;border:1px solid #fff;border-radius:0;margin:0;padding:0 4px;
   min-width:var(--bh);min-height:var(--bh);font:inherit;line-height:1;cursor:pointer;white-space:nowrap}
.off{opacity:.4}
#dock{position:fixed;z-index:2147483500;display:flex;gap:2px;pointer-events:none}
#dock>*{pointer-events:auto}
#menu{position:absolute;display:none;flex-direction:column;gap:1px;background:#000;border:1px solid #fff;
      padding:1px;max-height:70vh;overflow:auto;min-width:20mm}
.m{text-align:left;width:100%}
#con{position:fixed;left:0;right:0;bottom:0;z-index:2147483000;display:none;flex-direction:column;
     background:#000;border-top:1px solid #fff}
#grip{flex:none;height:6px;cursor:ns-resize;background:#555;touch-action:none}
#crow{flex:1;min-height:0;display:flex}
#log{flex:1;min-width:0;overflow:auto;padding:0 3px;font-family:monospace;line-height:1.2;background:#000}
#log div{white-space:pre-wrap;word-break:break-word;margin:0;padding:0}
.l-error{color:red}.l-warning{color:yellow}.l-info{color:white}.l-debug{color:lightblue}.l-obj{color:white}
#side{flex:none;display:grid;grid-auto-flow:column;grid-template-rows:repeat(auto-fill,var(--cbh));
      align-content:start;gap:1px;padding:1px;overflow:hidden}
.sb{min-height:var(--cbh);min-width:var(--cbh);padding:0 3px}
#dlgbg{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.5);z-index:2147483640;display:none}
#dlg{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483646;background:#000;
     border:1px solid #fff;padding:4px;width:max-content;min-width:60mm;max-width:95vw;max-height:95vh;
     overflow:auto;display:none}
.t{font-weight:bold;margin-bottom:3px}
.f{display:grid;grid-template-columns:auto 1fr;gap:2px 6px;align-items:center}
input,select,textarea{background:#000;color:#fff;border:1px solid #fff;border-radius:0;font:inherit;
                      padding:1px 2px;margin:0;min-width:0}
.f input,.f select{width:100%}
textarea{width:100%;height:5em;font-family:monospace;margin-top:3px;resize:vertical}
.row{display:flex;flex-wrap:wrap;gap:2px;margin-top:3px}
.info{margin-top:3px;color:#ccc;font-size:.85em}
`;
  }

  _buildUi() {
    const host = document.createElement('div');
    host.id = 'tsutil-host';
    const sh = host.attachShadow({ mode: 'open' });
    this._host = host;

    // Style: constructable stylesheet (CSP-safe) with <style> fallback
    let styled = false;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(tsUtil.CSS);
      sh.adoptedStyleSheets = [sheet];
      styled = true;
    } catch (e) { /* fallback below */ }
    if (!styled) { const st = document.createElement('style'); st.textContent = tsUtil.CSS; sh.appendChild(st); }

    const root = this._root = this._el('div', sh, { id: 'r' });

    // dock: ts button, tool buttons (flex layout -> no overlap), menu popup
    this._dock = this._el('div', root, { id: 'dock' });
    this._tsBtn = this._btn('ts', 'b', this._dock, () => this._toggleMenu());
    this._tsBtn.title = 'tsUtil menu';
    this._menu = this._el('div', this._dock, { id: 'menu' });

    // console: content area (left) + button area (right)
    const con = this._con = this._el('div', root, { id: 'con' });
    const grip = this._el('div', con, { id: 'grip', title: 'Drag to resize' });
    const crow = this._el('div', con, { id: 'crow' });
    this._logEl = this._el('div', crow, { id: 'log' });
    const side = this._el('div', crow, { id: 'side' });
    const sb = (label, title, fn) => { const b = this._btn(label, 'b sb', side, fn); b.title = title; return b; };
    sb('x', 'Close console', () => this.toggleConsole(false));
    this._sideBtns = {};
    const filt = (key, label, title) => {
      this._sideBtns[key] = sb(label, title, () => {
        this._filters[key] = !this._filters[key];
        this._updateSideState();
        this._renderContent();
      });
    };
    filt('time', 'T', 'Toggle timestamp');
    filt('error', 'E', 'Toggle errors');
    filt('warning', 'W', 'Toggle warnings');
    filt('info', 'I', 'Toggle info');
    filt('debug', 'D', 'Toggle debug');
    this._updateSideState();

    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._dragging = true;
      try { grip.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    grip.addEventListener('pointermove', (e) => {
      if (!this._dragging) return;
      const h = Math.round(window.innerHeight - e.clientY);
      this._settings.consoleHeight = Math.max(40, Math.min(h, Math.floor(window.innerHeight * 0.9)));
      this._applyLayout();
    });
    const endDrag = (e) => {
      if (!this._dragging) return;
      this._dragging = false;
      try { grip.releasePointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      this._saveSettings();
    };
    grip.addEventListener('pointerup', endDrag);
    grip.addEventListener('pointercancel', endDrag);

    this._buildDialog(root);
    document.documentElement.appendChild(host);
  }

  _buildDialog(root) {
    this._dlgBg = this._el('div', root, { id: 'dlgbg' });
    const dlg = this._dlg = this._el('div', root, { id: 'dlg' });
    this._el('div', dlg, { cls: 't', text: 'tsUtil settings' });
    const f = this._el('div', dlg, { cls: 'f' });
    this._in = {};
    const field = (key, label, el) => { this._el('span', f, { text: label }); f.appendChild(el); this._in[key] = el; };
    const num = (min, max, step) => {
      const i = document.createElement('input');
      i.type = 'number'; i.min = min; i.max = max; i.step = step;
      return i;
    };
    const sel = document.createElement('select');
    tsUtil.CORNERS.forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; sel.appendChild(o); });
    field('corner', 'Button position', sel);
    field('distX', 'Distance width (px)', num(0, 2000, 1));
    field('distY', 'Distance height (px)', num(0, 2000, 1));
    field('buttonHeightMm', 'Button height (mm)', num(4, 20, 0.5));
    field('fontSize', 'Font size (px)', num(8, 40, 1));
    const ch = num(40, 5000, 1); ch.placeholder = 'auto (1/8)';
    field('consoleHeight', 'Console height (px)', ch);

    this._ta = this._el('textarea', dlg);
    this._ta.placeholder = 'Settings as JSON (Export / Import)';
    this._ta.spellcheck = false;

    const row = this._el('div', dlg, { cls: 'row' });
    this._btn('Export', 'b', row, () => {
      this._ta.value = JSON.stringify(this._settings, null, 1);
      this._status.textContent = 'Exported.';
    });
    this._btn('Import', 'b', row, () => {
      try {
        const parsed = JSON.parse(this._ta.value);
        if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
        this._settings = tsUtil._sanitize(parsed);
        this._saveSettings();
        this._applyLayout();
        this._populate();
        this._status.textContent = 'Imported and saved.';
        this.log('info', 'Settings imported');
      } catch (e) {
        this._status.textContent = 'Import failed: ' + e.message;
        this.log('error', 'Settings import failed: ', e.message);
      }
    });
    this._btn('Defaults', 'b', row, () => this._populate(tsUtil._sanitize({})));
    this._btn('OK', 'b', row, () => {
      this._settings = this._readForm();
      this._saveSettings();
      this._applyLayout();
      this._closeSettings();
    });
    this._btn('Cancel', 'b', row, () => this._closeSettings());
    this._status = this._el('div', dlg, { cls: 'info', text: '' });
    this._el('div', dlg, {
      cls: 'info',
      text: 'tsUtil v' + tsUtil.VERSION + ' - created ' + tsUtil.BUILD_DATE
    });
  }

  _populate(s) {
    s = s || this._settings;
    this._in.corner.value = s.corner;
    this._in.distX.value = s.distX;
    this._in.distY.value = s.distY;
    this._in.buttonHeightMm.value = s.buttonHeightMm;
    this._in.fontSize.value = s.fontSize;
    this._in.consoleHeight.value = s.consoleHeight === null ? '' : s.consoleHeight;
  }

  _readForm() {
    const v = {};
    Object.keys(this._in).forEach((k) => { v[k] = this._in[k].value; });
    return tsUtil._sanitize(v);
  }

  _openSettings() {
    this._populate();
    this._status.textContent = '';
    this._dlgBg.style.display = 'block';
    this._dlg.style.display = 'block';
  }

  _closeSettings() {
    this._dlgBg.style.display = 'none';
    this._dlg.style.display = 'none';
  }

  _toggleMenu(force) {
    this._menuOpen = force === undefined ? !this._menuOpen : !!force;
    if (this._menuOpen) { this._renderMenu(); this._menu.style.display = 'flex'; }
    else this._menu.style.display = 'none';
  }

  _renderMenu() {
    this._menu.textContent = '';
    const logShown = this._consoleVisible && this._mode === 'log';
    const entries = [
      { name: 'log console' + (logShown ? ' ✓' : ''), cb: () => this.showLog() },
      { name: 'settings', cb: () => this._openSettings() }
    ].concat(this._menuEntries);
    entries.forEach((en) => {
      this._btn(en.name, 'b m', this._menu, () => {
        this._toggleMenu(false);
        this._run(en.name, en.cb);
      });
    });
  }

  _updateSideState() {
    const isLog = this._mode === 'log';
    Object.keys(this._sideBtns).forEach((k) => {
      this._sideBtns[k].classList.toggle('off', !this._filters[k]);
      this._sideBtns[k].style.display = isLog ? '' : 'none';   // filter buttons only for the log view
    });
  }

  /** Keeps the page scrollable to its end while the console covers the bottom. */
  _applyPagePadding(h) {
    const b = document.body;
    if (!b) return;
    if (h > 0) {
      if (!this._padSaved) {
        this._padSaved = {
          v: b.style.getPropertyValue('padding-bottom'),
          p: b.style.getPropertyPriority('padding-bottom'),
          base: parseFloat(getComputedStyle(b).paddingBottom) || 0
        };
      }
      b.style.setProperty('padding-bottom', (this._padSaved.base + h) + 'px', 'important');
    } else if (this._padSaved) {
      if (this._padSaved.v) b.style.setProperty('padding-bottom', this._padSaved.v, this._padSaved.p);
      else b.style.removeProperty('padding-bottom');
      this._padSaved = null;
    }
  }

  _applyLayout() {
    const s = this._settings;
    const r = this._root.style;
    r.setProperty('--bh', s.buttonHeightMm + 'mm');
    r.setProperty('--cbh', 'calc(' + s.buttonHeightMm + 'mm * 0.75)');
    r.setProperty('--fs', s.fontSize + 'px');

    const bottom = s.corner.indexOf('bottom') === 0;
    const right = s.corner.slice(-5) === 'right';
    const conH = this._consoleVisible ? this._consoleHeightPx() : 0;

    this._con.style.display = this._consoleVisible ? 'flex' : 'none';
    this._con.style.height = this._consoleHeightPx() + 'px';
    this._applyPagePadding(conH);
    this._updateSideState();

    const d = this._dock.style;
    d.top = bottom ? 'auto' : s.distY + 'px';
    d.bottom = bottom ? (s.distY + conH) + 'px' : 'auto';   // shift up above the console
    d.left = right ? 'auto' : s.distX + 'px';
    d.right = right ? s.distX + 'px' : 'auto';
    d.flexDirection = right ? 'row-reverse' : 'row';
    d.flexWrap = bottom ? 'wrap-reverse' : 'wrap';          // extra rows grow away from the edge
    d.maxWidth = 'calc(100vw - ' + (s.distX + 2) + 'px)';

    const m = this._menu.style;                              // menu opens away from the edge
    m.top = bottom ? 'auto' : '100%';
    m.bottom = bottom ? '100%' : 'auto';
    m.left = right ? 'auto' : '0';
    m.right = right ? '0' : 'auto';
  }

  _lineEl(entry) {
    const div = document.createElement('div');
    div.className = 'l-' + entry.type;
    const p = (n) => String(n).padStart(2, '0');
    const t = this._filters.time
      ? p(entry.time.getHours()) + ':' + p(entry.time.getMinutes()) + ':' + p(entry.time.getSeconds()) + ' '
      : '';
    div.textContent = t + entry.type + ': ' + entry.text;
    return div;
  }

  _renderContent() {
    if (!this._consoleVisible) return;
    const frag = document.createDocumentFragment();
    if (this._mode === 'object') {
      const div = document.createElement('div');
      div.className = 'l-obj';
      div.textContent = this._objText;
      frag.appendChild(div);
    } else {
      this._logBuffer.forEach((en) => { if (this._filters[en.type]) frag.appendChild(this._lineEl(en)); });
    }
    this._logEl.textContent = '';
    this._logEl.appendChild(frag);
    this._logEl.scrollTop = this._mode === 'object' ? 0 : this._logEl.scrollHeight;
  }
}

try { window.tsUtil = window.tsUtil || tsUtil; } catch (e) { /* ignore */ }
