// runner.js — connect the IT runtime to the IDE's Console and Preview panes.
// Program text output goes to the Console; WIN/TEXT/BAR/BTN go to Preview.

import { parse, SyntaxError_ } from '../interpreter/parser.js';
import { Runtime, RuntimeFault, formatInt } from '../interpreter/runtime.js';

export class Runner {
  constructor({ consolePane, previewPane, onState, onSlots, onProblems, onOpenPreview }) {
    this.console = consolePane;
    this.preview = previewPane;
    this.onState = onState;
    this.onSlots = onSlots;
    this.onProblems = onProblems;
    this.onOpenPreview = onOpenPreview;

    this.running = false;
    this.abort = false;
    this.runtime = null;
    this.pendingWaits = new Set();
  }

  get isRunning() { return this.running; }

  /** Parse only; returns { ok, error } without executing. */
  check(source) {
    try {
      parse(source);
      return { ok: true };
    } catch (e) {
      if (e instanceof SyntaxError_) {
        return { ok: false, error: { line: e.line, message: e.message } };
      }
      throw e;
    }
  }

  stop() {
    this.abort = true;
    this.liveRuntime = null;
    this.console.cancelPending();
    for (const resolve of [...this.pendingWaits]) resolve();
    this.pendingWaits.clear();
  }

  async run(source, name = 'program.it') {
    if (this.running) return { kind: 'busy' };
    this.liveRuntime = null;

    let program;
    try {
      program = parse(source);
    } catch (e) {
      if (e instanceof SyntaxError_) {
        this.console.fault(`SYNTAX ERROR  ${e.message}`);
        this.console.meta(`  line ${e.line}`);
        this.onProblems?.([{ line: e.line, message: e.message }]);
        this.onState?.('failed');
        return { kind: 'syntax', error: e };
      }
      throw e;
    }

    this.onProblems?.([]);
    this.console.clear();
    this.console.banner(`--- running ${name} ---`);
    this.preview.reset();

    this.running = true;
    this.abort = false;
    this.onState?.('running');

    let usedWindows = false;

    const host = this.makeHost(() => usedWindows, () => { usedWindows = true; });
    const runtime = new Runtime(program, host);
    this.runtime = runtime;
    this.liveRuntime = runtime; // kept after the run so BTN handlers still work

    let result;
    try {
      result = await runtime.run();
    } catch (e) {
      if (this.abort) {
        this.console.meta('--- stopped ---');
        this.onState?.('stopped');
        return { kind: 'stopped' };
      }
      if (e instanceof RuntimeFault) {
        this.console.fault(e.fault ? `RUNTIME FAULT ${e.fault}` : e.message);
        if (e.line) this.console.meta(`  line ${e.line}`);
        this.onProblems?.([{ line: e.line, message: `RUNTIME FAULT ${e.fault || ''}`.trim() }]);
        this.onState?.('failed');
        this.onSlots?.(runtime.slots);
        return { kind: 'fault', error: e };
      }
      this.console.fault(`INTERNAL ERROR ${e.message}`);
      this.onState?.('failed');
      throw e;
    } finally {
      this.running = false;
      this.runtime = null;
      this.console.setMode('idle');
    }

    if (this.abort) {
      this.console.meta('--- stopped ---');
      this.onState?.('stopped');
      return { kind: 'stopped' };
    }

    this.console.meta(`--- finished (exit 0) ---`);
    this.onState?.('done');
    this.onSlots?.(runtime.slots);
    return { kind: result.kind };
  }

  makeHost(isWindowsUsed, markWindows) {
    const c = this.console;
    const p = this.preview;
    const self = this;

    return {
      print(text) { c.print(text); },
      async ask() {
        if (self.abort) return 0;
        return c.ask();
      },
      async askKey() {
        if (self.abort) return 0;
        return c.askKey();
      },
      async wait(seconds) {
        if (seconds <= 0 || self.abort) return;
        await new Promise((resolve) => {
          const t = setTimeout(() => { self.pendingWaits.delete(resolve); resolve(); }, seconds * 1000);
          self.pendingWaits.add(resolve);
          self.pendingWaits.add(() => { clearTimeout(t); });
        });
      },
      beep() {
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) return;
          self.audio ??= new Ctx();
          const osc = self.audio.createOscillator();
          const gain = self.audio.createGain();
          osc.type = 'square';
          osc.frequency.value = 880;
          gain.gain.value = 0.03;
          osc.connect(gain).connect(self.audio.destination);
          osc.start();
          osc.stop(self.audio.currentTime + 0.07);
        } catch { /* audio is best effort */ }
      },
      clear() { c.clear(); },

      win(title) {
        markWindows();
        self.onOpenPreview?.();
        return p.win(title);
      },
      pos(x, y) { p.pos(x, y); },
      size(w, h) { p.size(w, h); },
      close(handle) { p.close(handle); },
      hide(handle) { p.hide(handle); },
      show(handle) { p.show(handle); },
      color(n) { p.color(n); },
      beginRow() { p.beginRow(); },
      endRow() { p.endRow(); },
      text(value, slot, runtime) { p.text(value, slot, runtime ?? self.runtime); },
      bar(slot, max, runtime) { p.bar(slot, max, runtime ?? self.runtime); },
      box(slot, runtime) { p.box(slot, runtime ?? self.runtime); },
      button(label, node) {
        p.button(label, () => self.invokeHandler(node));
      },

      onSlotChanged(slot, value) { p.notifySlot(slot, value); },
    };
  }

  /** Run a BTN handler as an atomic sub-script (§4.32). */
  async invokeHandler(node) {
    // Handlers stay live after the main script finishes, so keep a reference
    // to the runtime that produced the windows instead of nulling it out.
    const rt = this.liveRuntime;
    if (!rt || this.runningHandler) return;
    this.runningHandler = true;
    try {
      await rt.execList(node.body, { loopDepth: 0 });
      this.onSlots?.(rt.slots);
    } catch (sig) {
      if (sig instanceof RuntimeFault) {
        this.console.fault(`RUNTIME FAULT ${sig.fault || ''}`.trim());
        if (sig.line) this.console.meta(`  line ${sig.line}`);
      } else if (sig instanceof Error) {
        this.console.fault(`INTERNAL ERROR ${sig.message}`);
      } else if (typeof sig === 'symbol' && String(sig).includes('stop-program')) {
        // STOP outside a loop in a handler ends the whole program (§4.32).
        this.console.meta('--- program ended from handler ---');
        this.running = false;
        this.onState?.('done');
      }
    } finally {
      this.runningHandler = false;
    }
  }
}

export { formatInt };
