// tsMessage_1.2.0.js
// Version: 1.2.0
// Generated: 2026-12-14 17:55 (Europe/Berlin)
//
// tsMessage: encrypted broadcast messages between
// Tampermonkey scripts (Firefox, Ubuntu) via the
// BroadcastChannel API (same origin only).
// Message on the wire:
//   { receiver: string (plain),
//     iv: base64, data: base64 (AES-GCM encrypted) }
// The key is NOT stored in this library. The calling
// script passes it to the constructor.
class tsMessage {
  static VERSION = '1.2.0';
  static BUILD = '2026-12-14 17:55 (Europe/Berlin)';
  static CHANNEL = 'tsMessage';

  /**
   * Creates a message endpoint.
   * @param {string} keyBase64 secret (base64). Its raw
   *   bytes are hashed with SHA-256 to get the 256 bit
   *   AES-GCM key.
   * @param {object} [options]
   * @param {function(string,string)} [options.logger]
   *   called as logger(level, text), e.g. a wrapper
   *   around the tsUtil log. Default: console.
   * @param {string} [options.channel] channel name.
   */
  constructor(keyBase64, options = {}) {
    this._keyBase64 = keyBase64;
    this._logger = options.logger || tsMessage._consoleLog;
    this._keyPromise = null;
    this._handlers = new Map();
    this._channel = new BroadcastChannel(
      options.channel || tsMessage.CHANNEL);
    this._channel.onmessage = (ev) => this._onRaw(ev.data);
  }

  /**
   * Encrypts plainData and broadcasts it.
   * @param {string} receiver receiver name (unencrypted).
   * @param {*} plainData any JSON serializable object.
   * @returns {Promise<boolean>} true if sent, false if
   *   failed (the error is logged).
   */
  async send(receiver, plainData) {
    try {
      const enc = await this._encrypt(receiver, plainData);
      this._channel.postMessage({receiver, ...enc});
      return true;
    } catch (e) {
      this._log('error', `send to '${receiver}' failed: ${e}`);
      return false;
    }
  }

  /**
   * Registers a callback for messages to a receiver.
   * @param {string} receiver receiver name to listen for.
   * @param {function(string,*)} callback called as
   *   callback(receiver, plainData) for every message
   *   that is received and decrypted successfully.
   * @returns {function()} call it to unregister.
   */
  onReceive(receiver, callback) {
    if (!this._handlers.has(receiver)) {
      this._handlers.set(receiver, new Set());
    }
    this._handlers.get(receiver).add(callback);
    return () => this._handlers.get(receiver)?.delete(callback);
  }

  /** Closes the channel. No further messages possible. */
  close() {
    this._channel.close();
    this._handlers.clear();
  }

  // Handles a raw message: filters by receiver, decrypts
  // and calls the registered callbacks.
  async _onRaw(msg) {
    const set = this._handlers.get(msg && msg.receiver);
    if (!set || set.size === 0) return;
    try {
      const plain = await this._decrypt(msg);
      for (const cb of [...set]) this._callSafe(cb, msg.receiver, plain);
    } catch (e) {
      this._log('error',
        `receive for '${msg.receiver}' failed: ${e}`);
    }
  }

  // Calls a user callback, logs exceptions it throws.
  _callSafe(cb, receiver, plain) {
    try {
      cb(receiver, plain);
    } catch (e) {
      this._log('error', `callback '${receiver}' threw: ${e}`);
    }
  }

  // Returns (and caches) the AES-GCM CryptoKey derived
  // from the base64 secret via SHA-256.
  _getKey() {
    if (!this._keyPromise) {
      const raw = tsMessage._b64ToBytes(this._keyBase64);
      this._keyPromise = crypto.subtle.digest('SHA-256', raw)
        .then((h) => crypto.subtle.importKey('raw', h,
          {name: 'AES-GCM'}, false, ['encrypt', 'decrypt']));
    }
    return this._keyPromise;
  }

  // Encrypts an object; the receiver is bound as AAD.
  // Returns {iv, data} (both base64).
  async _encrypt(receiver, plainData) {
    const key = await this._getKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const text = new TextEncoder().encode(
      JSON.stringify(plainData));
    const buf = await crypto.subtle.encrypt({
      name: 'AES-GCM', iv,
      additionalData: new TextEncoder().encode(receiver)
    }, key, text);
    return {iv: tsMessage._bytesToB64(iv),
            data: tsMessage._bytesToB64(new Uint8Array(buf))};
  }

  // Decrypts a wire message, returns the plain object.
  async _decrypt(msg) {
    const key = await this._getKey();
    const buf = await crypto.subtle.decrypt({
      name: 'AES-GCM',
      iv: tsMessage._b64ToBytes(msg.iv),
      additionalData: new TextEncoder().encode(msg.receiver)
    }, key, tsMessage._b64ToBytes(msg.data));
    return JSON.parse(new TextDecoder().decode(buf));
  }

  // Logs through the configured logger.
  _log(level, text) {
    try {
      this._logger(level, 'tsMessage: ' + text);
    } catch (e) {
      console.error('tsMessage: logger failed', e);
    }
  }

  // Default logger: browser console.
  static _consoleLog(level, text) {
    (console[level] || console.log).call(console, text);
  }

  // Converts a Uint8Array to a base64 string.
  static _bytesToB64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  // Converts a base64 string to a Uint8Array.
  static _b64ToBytes(b64) {
    // tolerate missing '=' padding
    const s = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
}
