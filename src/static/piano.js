"use strict";

// ---------------------------------------------------------------------------
// Notes: A3 (MIDI 57) up to and including C6 (MIDI 84).
// ---------------------------------------------------------------------------

const FIRST_MIDI = 57;
const LAST_MIDI = 84;

// Per pitch class: letter name, whether it's a sharp, and its diatonic step
// (C=0 … B=6), which is what decides its vertical position on the staff.
const PITCH_CLASSES = [
  { name: "C", sharp: false, step: 0 },
  { name: "C", sharp: true, step: 0 },
  { name: "D", sharp: false, step: 1 },
  { name: "D", sharp: true, step: 1 },
  { name: "E", sharp: false, step: 2 },
  { name: "F", sharp: false, step: 3 },
  { name: "F", sharp: true, step: 3 },
  { name: "G", sharp: false, step: 4 },
  { name: "G", sharp: true, step: 4 },
  { name: "A", sharp: false, step: 5 },
  { name: "A", sharp: true, step: 5 },
  { name: "B", sharp: false, step: 6 },
];

// Computer keyboard layout (by physical key, so it works on QWERTZ/AZERTY
// too), one entry per note from A3 up. Bottom row = white keys A3–B4 with
// the home row above for their black keys (S sits between Z and X, and so
// on, like on a piano); top row = white keys C5–C6 with the number row
// for black keys.
const KEY_CODES = [
  "KeyZ", "KeyS", "KeyX", // A3 A♯3 B3
  "KeyC", "KeyF", "KeyV", "KeyG", "KeyB", "KeyN", "KeyJ", "KeyM", "KeyK", "Comma", "KeyL", "Period", // C4–B4
  "KeyQ", "Digit2", "KeyW", "Digit3", "KeyE", "KeyR", "Digit5", "KeyT", "Digit6", "KeyY", "Digit7", "KeyU", // C5–B5
  "KeyI", // C6
];

// Fallback labels (US layout), used until/unless the browser tells us the
// user's actual layout — see applyKeyboardLayout().
const KEY_NAMES = { Comma: ",", Period: "." };

function keyName(code) {
  return KEY_NAMES[code] ?? code.replace(/^Key|^Digit/, "");
}

// Relabel every <kbd data-code> with the character that physical key types
// on the user's layout (e.g. KeyZ → "Y" on German QWERTZ, KeyQ → "A" on
// AZERTY). The Keyboard Map API only exists in Chromium-based browsers;
// elsewhere the US-layout labels stay.
function applyKeyboardLayout() {
  if (!navigator.keyboard || !navigator.keyboard.getLayoutMap) return;
  navigator.keyboard.getLayoutMap().then((layout) => {
    for (const el of document.querySelectorAll("kbd[data-code]")) {
      const ch = layout.get(el.dataset.code);
      if (ch) el.textContent = ch.toLocaleUpperCase();
    }
  }).catch(() => { /* e.g. not allowed in this context: keep fallbacks */ });
}

function noteInfo(midi) {
  const pc = PITCH_CLASSES[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return {
    midi,
    sharp: pc.sharp,
    label: pc.name + (pc.sharp ? "♯" : "") + octave,
    // Diatonic index across octaves; E4 (bottom staff line) = 30.
    diatonic: octave * 7 + pc.step,
    freq: 440 * Math.pow(2, (midi - 69) / 12),
  };
}

const NOTES = [];
for (let m = FIRST_MIDI; m <= LAST_MIDI; m++) NOTES.push(noteInfo(m));
if (KEY_CODES.length !== NOTES.length) throw new Error("KEY_CODES must have one entry per note");

// ---------------------------------------------------------------------------
// Sound: a small additive "piano-ish" synth on the Web Audio API.
// ---------------------------------------------------------------------------

let audio = null;
let master = null;
let wave = null;

function ensureAudio() {
  if (!audio) {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    master = audio.createDynamicsCompressor();
    master.connect(audio.destination);
    // Harmonic amplitudes roughly shaped like a struck string.
    const harmonics = [0, 1, 0.45, 0.25, 0.14, 0.08, 0.05, 0.03];
    wave = audio.createPeriodicWave(
      new Float32Array(harmonics.length),
      new Float32Array(harmonics),
    );
  }
  if (audio.state === "suspended") audio.resume();
}

const voices = new Map(); // midi -> { osc, gain, filter }

function startVoice(note) {
  ensureAudio();
  stopVoice(note.midi, 0.03);

  const now = audio.currentTime;
  const osc = audio.createOscillator();
  osc.setPeriodicWave(wave);
  osc.frequency.value = note.freq;

  // Brightness fades as the note decays, like a real string.
  const filter = audio.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(Math.min(note.freq * 8, 12000), now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(note.freq * 2, 400), now + 1.5);

  const gain = audio.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.35, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.12, now + 0.4);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 4);

  osc.connect(filter).connect(gain).connect(master);
  osc.start(now);
  osc.stop(now + 4.1);
  voices.set(note.midi, { osc, gain });
}

function stopVoice(midi, release = 0.25) {
  const v = voices.get(midi);
  if (!v) return;
  voices.delete(midi);
  const now = audio.currentTime;
  v.gain.gain.cancelScheduledValues(now);
  v.gain.gain.setValueAtTime(Math.max(v.gain.gain.value, 0.0001), now);
  v.gain.gain.exponentialRampToValueAtTime(0.0001, now + release);
  v.osc.stop(now + release + 0.05);
}

// ---------------------------------------------------------------------------
// Keyboard UI
// ---------------------------------------------------------------------------

const keyboardEl = document.getElementById("keyboard");
const keyEls = new Map(); // midi -> element

function buildKeyboard() {
  const whiteCount = NOTES.filter((n) => !n.sharp).length;
  const whiteWidth = 100 / whiteCount;
  const blackWidth = whiteWidth * 0.62;
  let whiteIndex = 0;

  NOTES.forEach((note, i) => {
    const el = document.createElement("div");
    el.className = "key " + (note.sharp ? "black" : "white");
    el.dataset.midi = note.midi;
    el.setAttribute("aria-label", note.label);

    const label = document.createElement("span");
    label.className = "label";
    label.innerHTML = `<span>${note.label}</span><kbd data-code="${KEY_CODES[i]}">${keyName(KEY_CODES[i])}</kbd>`;
    el.appendChild(label);

    if (note.sharp) {
      el.style.left = `calc(${whiteIndex * whiteWidth - blackWidth / 2}%)`;
      el.style.width = `${blackWidth}%`;
    } else {
      whiteIndex++;
    }
    keyboardEl.appendChild(el);
    keyEls.set(note.midi, el);
  });
}

const held = new Set(); // midi numbers currently held, from any input

function press(midi) {
  if (held.has(midi)) return;
  held.add(midi);
  const note = NOTES[midi - FIRST_MIDI];
  startVoice(note);
  keyEls.get(midi).classList.add("down");
  recordNote(midi);
}

function release(midi) {
  if (!held.has(midi)) return;
  held.delete(midi);
  stopVoice(midi);
  keyEls.get(midi).classList.remove("down");
  renderStaff();
}

// Pointer input: each pointer (finger / mouse) tracks which key it's on, so
// you can slide across keys (glissando) and use several fingers at once.
const pointerKeys = new Map(); // pointerId -> midi

function keyAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const key = el && el.closest(".key");
  return key ? Number(key.dataset.midi) : null;
}

function movePointerTo(pointerId, midi) {
  const prev = pointerKeys.get(pointerId);
  if (prev === midi) return;
  if (prev != null) {
    pointerKeys.delete(pointerId);
    if (![...pointerKeys.values()].includes(prev)) release(prev);
  }
  if (midi != null) {
    pointerKeys.set(pointerId, midi);
    press(midi);
  }
}

keyboardEl.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  keyboardEl.setPointerCapture(e.pointerId);
  movePointerTo(e.pointerId, keyAt(e.clientX, e.clientY));
});

keyboardEl.addEventListener("pointermove", (e) => {
  if (!pointerKeys.has(e.pointerId)) return;
  movePointerTo(e.pointerId, keyAt(e.clientX, e.clientY));
});

for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  keyboardEl.addEventListener(type, (e) => movePointerTo(e.pointerId, null));
}

// iOS Safari ignores touch-action: none and doesn't let a cancelled
// pointerdown stop its gestures, so quick repeated taps on keys would zoom.
// Cancelling the raw touchstart stops zoom/scroll on the keyboard; the
// pointer events above are dispatched before it and still fire.
keyboardEl.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });

// Rest of the page: touch-action: manipulation (style.css) covers most
// browsers, but iOS Safari can still double-tap-zoom. Cancel the second of
// two quick single-finger taps; two-finger pinch zoom is unaffected.
let lastTouchEnd = -Infinity;
document.addEventListener("touchend", (e) => {
  const singleFinger = e.touches.length === 0 && e.changedTouches.length === 1;
  if (singleFinger && e.timeStamp - lastTouchEnd < 350) e.preventDefault();
  lastTouchEnd = e.timeStamp;
}, { passive: false });

// Computer keyboard input.
const codeToMidi = new Map(KEY_CODES.map((code, i) => [code, FIRST_MIDI + i]));

window.addEventListener("keydown", (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const midi = codeToMidi.get(e.code);
  if (midi == null) return;
  e.preventDefault();
  press(midi);
});

window.addEventListener("keyup", (e) => {
  const midi = codeToMidi.get(e.code);
  if (midi != null) release(midi);
});

// Don't leave notes stuck if the window loses focus mid-press.
window.addEventListener("blur", () => {
  for (const midi of [...held]) release(midi);
  pointerKeys.clear();
});

document.getElementById("show-labels").addEventListener("change", (e) => {
  keyboardEl.classList.toggle("show-labels", e.target.checked);
});

// ---------------------------------------------------------------------------
// Staff: treble clef, recently played notes left to right. Notes pressed
// while the latest column still has a held note join it as a chord.
// ---------------------------------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";
const staffEl = document.getElementById("staff");

const SPACE = 12; // distance between staff lines
const BOTTOM_LINE_Y = 110; // E4
const BOTTOM_LINE_DIATONIC = 30; // E4
const STAFF_LEFT = 8;
let viewWidth = 800; // set per render by sizeStaff()
let viewTop = 0;
const FIRST_COLUMN_X = 100;
const COLUMN_GAP = 62;
const NAMES_TOP_Y = 160;
const NAME_LINE = 15;
const MAX_HISTORY = 12;

function maxColumns() {
  return Math.floor((viewWidth - 20 - FIRST_COLUMN_X) / COLUMN_GAP) + 1;
}

let columns = []; // [{ notes: [midi, ...] }]

function recordNote(midi) {
  const last = columns[columns.length - 1];
  if (last && last.notes.some((m) => m !== midi && held.has(m))) {
    if (!last.notes.includes(midi)) last.notes.push(midi);
  } else {
    columns.push({ notes: [midi] });
    if (columns.length > MAX_HISTORY) columns.shift();
  }
  renderStaff();
}

function yFor(diatonic) {
  return BOTTOM_LINE_Y - (diatonic - BOTTOM_LINE_DIATONIC) * (SPACE / 2);
}

function svg(tag, attrs = {}, parent = staffEl) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.appendChild(el);
  return el;
}

// Glyphs come from Bravura (SMuFL), positioned with its published metrics
// (redist/Bravura.json): at font-size = 4 staff spaces, 1 em = 4 spaces and
// each glyph's baseline is the staff position it belongs to.
const FONT_SIZE = 4 * SPACE;
const GLYPH = { gClef: "", noteheadBlack: "", accidentalSharp: "" };
const HEAD_WIDTH = 1.18 * SPACE; // noteheadBlack bbox width
const STEM_ATTACH_Y = 0.168 * SPACE; // stemUpSE / stemDownNW anchors
const SHARP_WIDTH = 0.996 * SPACE;
const STAFF_LINE = 1.1;
const STEM_WIDTH = 1.3;
const LEDGER_WIDTH = 1.6;
const LEDGER_EXTENSION = 0.4 * SPACE;
const STEM_LENGTH = 3.5 * SPACE;
const MIDDLE_LINE_DIATONIC = 34; // B4

function glyph(name, x, y, parent) {
  const t = svg("text", { class: "glyph", x, y, "font-size": FONT_SIZE }, parent);
  t.textContent = GLYPH[name];
  return t;
}

function drawStaffLines() {
  for (let i = 0; i < 5; i++) {
    const y = BOTTOM_LINE_Y - i * SPACE;
    svg("line", { x1: STAFF_LEFT, x2: viewWidth - STAFF_LEFT, y1: y, y2: y, stroke: "currentColor", "stroke-width": STAFF_LINE });
  }
  // The G clef's origin sits on the G4 line (second line from the bottom).
  glyph("gClef", STAFF_LEFT + 10, BOTTOM_LINE_Y - SPACE, staffEl);
}

function drawLedgerLines(g, headLeft, diatonic) {
  const lines = [];
  for (let d = 28; d >= diatonic; d -= 2) lines.push(d); // below: C4, A3, …
  for (let d = 40; d <= diatonic; d += 2) lines.push(d); // above: A5, C6, …
  for (const d of lines) {
    const y = yFor(d);
    svg("line", {
      x1: headLeft - LEDGER_EXTENSION, x2: headLeft + HEAD_WIDTH + LEDGER_EXTENSION, y1: y, y2: y,
      stroke: "currentColor", "stroke-width": LEDGER_WIDTH,
    }, g);
  }
}

// Picks the drawing's width (in staff units) before each render. Normally
// a fixed width, narrower on small screens so notes stay readable. When the
// CSS gives the staff a fixed box (phones, see style.css --staff-fill), the
// width follows that box's aspect ratio so the drawing fills it, and the
// empty strip above the highest possible note (C6) is cropped off.
function sizeStaff() {
  const fill = getComputedStyle(staffEl).getPropertyValue("--staff-fill").trim() === "1";
  viewTop = fill ? 24 : 0;
  const heightFor = (cols) =>
    NAMES_TOP_Y + (Math.max(1, ...cols.map((c) => c.notes.length)) - 1) * NAME_LINE + 12 - viewTop;
  const { clientWidth: w, clientHeight: h } = staffEl;
  if (fill && w > 0 && h > 0) {
    // Width depends on height here, so size for the whole history rather
    // than just the visible columns (which depend on the width).
    const viewHeight = heightFor(columns);
    viewWidth = Math.min(1600, Math.max(420, Math.round((w / h) * viewHeight)));
    return viewHeight;
  }
  viewWidth = w < 560 ? 420 : 800;
  return heightFor(columns.slice(-maxColumns()));
}

function renderStaff() {
  const viewHeight = sizeStaff();
  staffEl.replaceChildren();
  drawStaffLines();

  const visible = columns.slice(-maxColumns());
  visible.forEach((col, ci) => {
    const center = FIRST_COLUMN_X + ci * COLUMN_GAP;
    // x is the left edge of the column's (unflipped) note heads.
    const x = center - HEAD_WIDTH / 2;
    const notes = col.notes.map((m) => NOTES[m - FIRST_MIDI]).sort((a, b) => a.diatonic - b.diatonic);

    // One shared stem per column. The note farthest from the middle line
    // decides the direction: below it → stem up (right side of the heads),
    // on or above it → stem down (left side).
    const low = notes[0].diatonic;
    const high = notes[notes.length - 1].diatonic;
    const stemUp = MIDDLE_LINE_DIATONIC - low > high - MIDDLE_LINE_DIATONIC;
    const stemX = stemUp ? x + HEAD_WIDTH - STEM_WIDTH / 2 : x + STEM_WIDTH / 2;

    // Notes a second apart can't share a side of the stem: walking away from
    // the stem's anchor note, every other note of a cluster flips across it.
    const flipOffset = HEAD_WIDTH - STEM_WIDTH;
    const offsets = new Map();
    const order = stemUp ? notes : notes.slice().reverse();
    let prev = null;
    let prevFlipped = false;
    for (const note of order) {
      const flipped = prev !== null && Math.abs(note.diatonic - prev.diatonic) <= 1 && !prevFlipped;
      offsets.set(note.midi, flipped ? (stemUp ? flipOffset : -flipOffset) : 0);
      prev = note;
      prevFlipped = flipped;
    }
    const leftmostX = x + Math.min(0, ...offsets.values());

    const columnHeld = notes.some((n) => held.has(n.midi));
    const stemG = svg("g", { class: "note" + (columnHeld ? " held" : "") });
    const middleY = yFor(MIDDLE_LINE_DIATONIC);
    const [stemStart, stemEnd] = stemUp
      ? [yFor(low) - STEM_ATTACH_Y, Math.min(yFor(high) - STEM_LENGTH, middleY)]
      : [yFor(high) + STEM_ATTACH_Y, Math.max(yFor(low) + STEM_LENGTH, middleY)];
    svg("line", {
      x1: stemX, x2: stemX, y1: stemStart, y2: stemEnd,
      stroke: "currentColor", "stroke-width": STEM_WIDTH,
    }, stemG);

    let sharpIndex = 0;
    notes.forEach((note) => {
      const headLeft = x + offsets.get(note.midi);
      const y = yFor(note.diatonic);

      const g = svg("g", { class: "note" + (held.has(note.midi) ? " held" : "") });
      drawLedgerLines(g, headLeft, note.diatonic);
      glyph("noteheadBlack", headLeft, y, g);
      if (note.sharp) {
        const sx = leftmostX - 0.25 * SPACE - SHARP_WIDTH - (sharpIndex % 2) * 1.1 * SPACE;
        glyph("accidentalSharp", sx, y, g);
        sharpIndex++;
      }
    });

    // Note names under the staff, stacked like the chord (highest on top).
    notes.slice().reverse().forEach((note, i) => {
      const g = svg("g", { class: "note" + (held.has(note.midi) ? " held" : "") });
      const t = svg("text", { class: "note-name", x: center, y: NAMES_TOP_Y + i * NAME_LINE }, g);
      t.textContent = note.label;
    });
  });

  // The height grows downwards if a big chord needs more name rows.
  staffEl.setAttribute("viewBox", `0 ${viewTop} ${viewWidth} ${viewHeight}`);
}

// Resizes include phone rotation, which switches layouts.
window.addEventListener("resize", renderStaff);

// Rotation hint (portrait phones, see style.css): once dismissed, never
// again. Storage can be unavailable (private mode etc.) — then it simply
// shows again next visit.
const ROTATE_HINT_KEY = "simple-piano.rotate-hint-dismissed";
try {
  if (localStorage.getItem(ROTATE_HINT_KEY)) {
    document.documentElement.classList.add("rotate-hint-dismissed");
  }
} catch { /* ignore */ }

document.getElementById("rotate-hint").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  document.documentElement.classList.add("rotate-hint-dismissed");
  try { localStorage.setItem(ROTATE_HINT_KEY, "1"); } catch { /* ignore */ }
});

buildKeyboard();
applyKeyboardLayout();
// The user may switch keyboard layouts while the page is open.
window.addEventListener("focus", applyKeyboardLayout);
renderStaff();
