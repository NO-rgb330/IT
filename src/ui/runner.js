// runner.js — connect the IT runtime to the IDE's Console and Preview panes.
// Program text output goes to the Console; WIN/TEXT/BAR/BTN go to Preview.

import { parse, parseAll, SyntaxError_ } from '../interpreter/parser.js';
import { Runtime, RuntimeFault, formatInt, seedRandom, setRandom } from '../interpreter/runtime.js';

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

  /** Parse only; returns { ok, errors } without executing. Reports every error. */
  check(source) {
    const { errors } = parseAll(source);
    if (!errors.length) return { ok: true, errors: [] };
    return { ok: false, errors, error: errors[0] };
  }

  stop() {
    this.abort = true;
    this.liveRuntime = null;
    this.console.cancelPending();
    for (const resolve of [...this.pendingWaits]) resolve();
    this.pendingWaits.clear();
    // Release a paused debugger so the run can unwind instead of hanging.
    const d = this.runtime?.debug;
    if (d?.resume) { const r = d.resume; d.resume = null; r(); }
    this.onDebugResume?.();
  }

  /** Resume from a pause and run to the next breakpoint. */
  continueRun() {
    const d = this.runtime?.debug;
    if (!d?.resume) return;
    d.step = false;
    const r = d.resume;
    d.resume = null;
    this.onDebugResume?.();
    r();
  }

  /** Advance exactly one statement. */
  stepOnce() {
    const d = this.runtime?.debug;
    if (!d?.resume) return;
    d.step = true;
    const r = d.resume;
    d.resume = null;
    this.onDebugResume?.();
    r();
  }

  get isPaused() { return !!this.runtime?.debug?.resume; }

  /**
   * Rewind one statement: restore the slot snapshot from the trail and stay
   * paused on the previous line. Only slot values are restored, not widgets,
   * so this is for inspecting state, not for undoing output.
   */
  stepBack() {
    const d = this.runtime?.debug;
    if (!d?.resume || !d.trail?.length) return false;
    // The last entry is the current pause; the one before it is the previous.
    d.trail.pop();
    const prev = d.trail[d.trail.length - 1];
    if (!prev) return false;
    this.runtime.slots = new Map(prev.slots);
    this.runtime.steps = prev.steps;
    d.onPause?.({
      line: prev.line,
      reason: 'step-back',
      steps: prev.steps,
      slots: new Map(prev.slots),
      canStepBack: d.trail.length > 1,
    });
    d.skipLine = prev.line;
    return true;
  }

  async run(source, name = 'program.it', { debug = null, seed = null } = {}) {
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

    if (debug) {
      runtime.debug = {
        breakpoints: new Set(debug.breakpoints ?? []),
        step: !!debug.stopOnEntry,   // pause before the first statement
        skipLine: null,
        paused: false,
        resume: null,
        trail: [],                  // slot snapshots for step-back
        profile: debug.profile ? new Map() : null,
        onPause: (state) => this.onDebugPause?.(state),
      };
    }

    let result;
    // A seed makes RANDIT/RANDNO reproducible for a debugging session.
    const prevRandom = seedRandom(seed);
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
      setRandom(prevRandom);
      // Keep the profile counts (the debug object dies with the runtime).
      this.profileCounts = runtime.debug?.profile ?? null;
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
