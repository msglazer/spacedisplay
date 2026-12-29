// Tells the display board when to light its overhead LED or its comm pass LED: POST /api/overhead or
// /api/comm on the ESP32, which passes it on to the Teensy (docs/api.md). One Led for each.
//
// Each message is repeated every 10 seconds. The Teensy turns an LED off after 30 seconds without
// one, so the LED can't stay on when this app, the PC or the Wi-Fi stops.

const REPEAT = 10 * 1000;
const TIMEOUT = 5 * 1000;

export const OVERHEAD = { name: 'overhead LED', path: '/api/overhead', needs: '0.6.0' }; // needs: ESP32 version
export const COMM = { name: 'comm pass LED', path: '/api/comm', needs: '0.7.0' };

export class Led {
  constructor(which, request = fetch) {
    this.which = which;
    this.request = request;
    this.sent = null;    // the last message: { address, on, at }
    this.sending = false;
    this.result = null;  // what the board made of it: { ok, text }, for the settings page
    this.failures = 0;   // in a row
    this.problem = null; // the same once it keeps failing, for everyone
  }

  /** Call every second. `address` is the board's, or null if the LED isn't used. `now` counts milliseconds. */
  update(address, on, now = performance.now()) {
    if (this.sending) return;
    if (!address) {
      if (this.sent?.on) this.send(this.sent.address, false, now); // just turned off in the settings
      else this.sent = this.result = this.problem = null;
      return;
    }
    const { sent } = this;
    if (sent?.address !== address) this.failures = 0;
    if (sent?.address !== address || sent.on !== on || now - sent.at >= REPEAT) this.send(address, on, now);
  }

  async send(address, on, now) {
    this.sending = true;
    this.sent = { address, on, at: now };
    const wrong = await this.post(address, on);
    this.failures = wrong ? this.failures + 1 : 0;
    this.result = { ok: !wrong, text: wrong ?? `The ${this.which.name} is ${on ? 'on' : 'off'}.` };
    this.problem = this.failures > 1 ? `${wrong} Trying again every 10 seconds.` : null; // one lost message doesn't matter
    this.sending = false;
  }

  /** Returns what went wrong, or null. */
  async post(address, on) {
    const { name, path, needs } = this.which;
    let response, answer;
    try {
      response = await this.request(`http://${address}${path}?value=${on ? 1 : 0}`, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT) });
      answer = await response.text();
    } catch {
      return `The display board doesn't answer at ${address}.`;
    }
    try { answer = JSON.parse(answer); } catch { answer = null; }
    if (answer?.ok === true) return null;
    if (response.status === 404) return `The display board at ${address} needs ESP32 software ${needs} or newer for the ${name}.`;
    return `The display board at ${address} can't set the ${name}: ${answer?.error ?? `unexpected answer (${response.status})`}.`;
  }
}
