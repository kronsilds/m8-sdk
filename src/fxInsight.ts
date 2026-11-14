/**
 * fxInsight.ts
 *
 * Explains what an FX value does and follows FX "lanes" (FX1/FX2/FX3 columns)
 * down a phrase, so a REP command - or an empty cell sitting under one - can be
 * described in terms of the command it shifts.
 *
 * REP does not type the command above it again: it shifts the value that command
 * computed, on every row, by its own value counted in quarters (01 = +0.25,
 * 04 = +1, FC = -1). The value stops at 00 and FF, or at the RTO value (absolute);
 * it never wraps.
 *
 * Purely structural: works on already-parsed cells, no dependency on viewContext.
 */

import { isRelativeFx } from './fxCommands'

export { isRelativeFx }

/** The subset of a parsed cell this module needs. */
export interface FxCell {
  rawValue: string
  hexValue: number | null
  isEmpty: boolean
}

/** One phrase step, indexed by column key ('note', 'fx1cmd', 'fx1val', …). */
export interface FxStepRow {
  fields: Record<string, FxCell | undefined>
}

export type FxLaneEvent =
  /** Nothing FX-related happens in this lane at this step. */
  | 'none'
  /** A regular command starts a new base value; any REP ends. */
  | 'set'
  /** A regular command replaces a REP that was running. */
  | 'replace'
  /** REP XX (XX>0) starts repeating. */
  | 'rep'
  /** REP XX while another REP was already running (new step). */
  | 'repChange'
  /** REP 00 stops the repeat. */
  | 'repStop'
  /** REP with no earlier command in this lane and none carried over. */
  | 'orphan'
  /** RTO sets the limit for the running REP. */
  | 'rto'
  /** Empty cell while a REP is active: the value is shifted once more. */
  | 'continue'

export interface M8FxLaneTrace {
  /** FX lane, 1-3. */
  lane: number
  /** Phrase step this trace was computed for. */
  step: number
  event: FxLaneEvent
  /** Last regular command in the lane at or before `step`. */
  source: { cmd: string; value: number | null; step: number } | null
  /** True when a REP is running after this step. */
  active: boolean
  /** The running REP's step as typed (0x01-0x7F up, 0x80-0xFF down), in quarters: 04 = +1 per row. */
  increment: number | null
  /** Value set with RTO, if any: an absolute value, not a shift. */
  limit: number | null
  /**
   * Value of the command at this step while a REP runs, whole part (00-FF). Null for a
   * relative command (the instrument's own value is not on this screen: see `offset`),
   * and when unknown.
   */
  value: number | null
  /**
   * While a REP runs on a relative command: how far the parameter is from the instrument's
   * own value (the command's signed value plus the REP's steps; 0.25 units). The stop at
   * 00, FF or the RTO value is not applied, since the instrument's value is unknown here.
   */
  offset: number | null
  /** Why the REP no longer moves `value`: it reached FF, 00 or the RTO value. */
  held: 'max' | 'min' | 'limit' | null
  /** True when `value` is held at the RTO value. */
  atLimit: boolean
  /** Step where the running REP began. */
  repStartStep: number | null
  /** True when a REP from a previous phrase is running here (value unknown). */
  carried: boolean
}

//  formatting helpers 

export const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0')
const hex1 = (n: number): string => n.toString(16).toUpperCase()
const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
const signed8 = (n: number): number => (n > 0x7f ? n - 0x100 : n)
const fmtSigned = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}`

/** Signed decimal reading of a relative value: 70 -> '+112', F0 -> '−16', 00 -> '±0'. */
export const formatSignedFxValue = (value: number): string => fmtSigned(signed8(value))

/** Hex text of a value, with its signed decimal reading when the command is relative: '70 (+112)', 'F0 (−16)'. */
export function formatFxValue(cmd: string, value: number): string {
  if (isRelativeFx(cmd)) return `${hex2(value)} (${formatSignedFxValue(value)})`
  return hex2(value)
}

/** REP steps count in quarters. */
const QUARTERS = 4
const MAX_QUARTERS = 0xff * QUARTERS

/** A REP value in quarters: 00-7F up, 80-FF down. */
export const repStepQuarters = (step: number): number => signed8(step)

/** A REP value as the decimal step it is: 01 -> '+0.25', 04 -> '+1', FC -> '−1'. */
export function formatRepStep(step: number): string {
  return fmtSigned(repStepQuarters(step) / QUARTERS)
}

//  notes (for ARP) 

const PITCH_CLASSES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-']

function noteToIndex(note: string | null | undefined): number | null {
  const m = /^([A-G])([#-])(\d)$/.exec((note ?? '').trim().toUpperCase())
  if (!m) return null
  const pc = PITCH_CLASSES.indexOf(`${m[1]}${m[2]}`)
  return pc < 0 ? null : Number(m[3]) * 12 + pc
}

function indexToNote(i: number): string {
  return `${PITCH_CLASSES[((i % 12) + 12) % 12]}${Math.floor(i / 12)}`
}

//  value interpretation 

export interface FxValueContext {
  /** Note on the same step (used by ARP to spell out the notes). */
  note?: string | null
  /** Table view: HOP, CHA, DEL, TIC, REP, RTO and MTT mean something different there. */
  inTable?: boolean
  /** Row (phrase step or table row) the command is on: a HOP onto its own row, MTT on the first step. */
  row?: number | null
}

const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** Ticks in a step with the default groove. */
const TICKS_PER_STEP = 6

/** How a table rate of `ticks` per row reads in steps: "2 rows per step", "one row every 2 steps", or ''. */
function rowsPerStep(ticks: number): string {
  if (ticks === TICKS_PER_STEP) return 'one row per step'
  if (TICKS_PER_STEP % ticks === 0) return `${TICKS_PER_STEP / ticks} rows per step`
  if (ticks % TICKS_PER_STEP === 0) return `one row every ${ticks / TICKS_PER_STEP} steps`
  return ''
}

/** TIC value meaning; `where` is 'this column' in a table, "the instrument's table" in a phrase. */
function describeTic(value: number, where: string): string | null {
  if (value === 0) return `${where} moves one row each time the instrument is triggered`
  if (value <= 0xfb) {
    const steps = rowsPerStep(value)
    return `${where} moves one row every ${value} tick${value === 1 ? '' : 's'}${steps ? ` (${steps})` : ''}`
  }
  // FC to FF
  const modes = [
    'octave map: the octave played picks the table row (instrument tables only)',
    'velocity map: the velocity played picks the table row (instrument tables only)',
    'note map: the note played picks the table row (instrument tables only)',
    `${where} moves one row every 5 ms (200 Hz)`,
  ]
  return modes[value - 0xfc] ?? null
}

/**
 * Short explanation of what `value` does for `cmd` (phrase view), or null when
 * the command has no interpretation worth adding beyond its name.
 */
export function describeFxValue(cmd: string, value: number, ctx: FxValueContext = {}): string | null {
  const c = cmd.toUpperCase()
  const x = value >> 4
  const y = value & 0xf
  const ticks = (n: number) => `${n} tick${n === 1 ? '' : 's'}`

  switch (c) {
    case 'ARP': {
      const base = noteToIndex(ctx.note)
      const semis = `+${x} and +${y} semitones`
      if (base == null) return `plays the note, then ${semis}`
      return `${semis}: ${indexToNote(base)} ${indexToNote(base + x)} ${indexToNote(base + y)}`
    }
    case 'ARC':
      return `arp mode ${x}, speed ${ticks(y)}`
    case 'CHA':
      if (ctx.inTable) return `everything left of it plays with probability ${value}/255 (00 never, FF always)`
      return `${x}/15 chance for what is left of it, ${y}/15 for what is right (0 never, F always)`
    case 'DEL':
      if (ctx.inTable) return `holds the table's playhead for ${ticks(value)}`
      return `delays this row by ${ticks(value)}`
    case 'KIL':
      return `stops the note after ${ticks(value)}`
    case 'OFF':
      return `note off after ${ticks(value)}`
    case 'PSL':
      return `portamento over ${ticks(value)}`
    case 'GRV':
      return `track uses groove ${hex2(value)}`
    case 'GGR':
      return `all tracks use groove ${hex2(value)}`
    case 'INS':
      return `switches to instrument ${hex2(value)}`
    case 'TBL':
      return `instrument uses table ${hex2(value)}`
    case 'TBX':
      return value === 0 ? 'stops the auxiliary table' : `plays table ${hex2(value)} alongside the instrument table`
    case 'THO':
      if (ctx.inTable) return `every column of the table jumps to row ${hex1(y)}`
      return `the instrument's table jumps to row ${hex1(y)} (the aux table when a TBX is on this step)`
    case 'HOP':
      if (ctx.inTable) {
        // A HOP that lands on its own row keeps landing there: the column stops.
        if (y === ctx.row) return x === 0 ? `this column stops on row ${hex1(y)}` : `holds this column on row ${hex1(y)} ${times(x)}`
        if (x === 0) return `always jumps back to row ${hex1(y)}: the rows in between loop`
        return `jumps to row ${hex1(y)} ${times(x)}, then the column runs on past it`
      }
      return value === 0xff ? 'stops this track' : `jumps to row ${hex1(y)} of the next phrase`
    case 'REP':
      if (!ctx.inTable || value === 0) return null
      return `plays the command above it ${value} more time${value === 1 ? '' : 's'}, one row each`
    case 'RTO': {
      if (!ctx.inTable) return null
      const total = value > 0x7f ? `${hex2(value)} (${signed8(value)})` : hex2(value)
      return `repeats the relative command above it until it has added ${total} in total`
    }
    case 'RMX':
      return `tracks to its left (selection ${hex1(x)}) jump to phrase row ${hex1(y)}`
    case 'RND':
      return `randomises the previous FX: left range ${x}, right range ${y} (0 none, F full)`
    case 'RNL':
      return `randomises the FX to its left: left range ${x}, right range ${y} (0 none, F full)`
    case 'RET':
      if (y === 0) return `single retrig after ${ticks(x)}`
      return `retrigs every ${ticks(y)}, volume ${x < 8 ? 'falls' : 'rises'} on each retrig (ramp ${x})`
    case 'PVB':
    case 'PVX':
      return `vibrato speed ${x}, depth ${y}`
    case 'PBN':
      return value < 0x80 ? `pitch slides up by ${value}` : `pitch slides down by ${0x100 - value}`
    case 'SCA':
    case 'SCG': {
      const key = KEY_NAMES[x]
      return `${c === 'SCA' ? 'track' : 'song'} scale ${y.toString(16).toUpperCase()}${key ? `, key ${key}` : ''}`
    }
    case 'SNG':
      return `moves the song position by ${fmtSigned(signed8(value))} row(s)`
    case 'SED':
      return `random seed ${hex2(value)}`
    case 'NXT':
      return `plays instrument ${hex2(value)} on the next track`
    case 'MTT': {
      if (ctx.inTable) return 'no effect in a table'
      const eighths = signed8(value)
      if (eighths < 0 && ctx.row === 0) return 'no effect: a row cannot be moved earlier on the first step'
      return eighths === 0 ? 'no timing shift' : `shifts the row by ${fmtSigned(eighths)}/8 tick`
    }
    case 'TPO':
      return `${value} BPM`
    case 'TSP':
      return `transposes the song by ${fmtSigned(signed8(value))} semitones`
    case 'TIC':
      return describeTic(value, ctx.inTable ? 'this column' : "the instrument's table")
    case 'XRZ':
      return value > 0 ? 'reverb freeze on' : 'reverb freeze off'
    default:
      break
  }

  if (isRelativeFx(c)) {
    const s = signed8(value)
    if (c === 'PIT') return s === 0 ? 'no change' : `${fmtSigned(s)} semitones`
    return s === 0 ? 'no change' : fmtSigned(s)
  }
  return null
}

//  FX lane tracing (REP / RTO) 

type Held = M8FxLaneTrace['held']

/**
 * Moves a value (in quarters) by one REP step. An absolute value stops at 00, FF and the
 * RTO value and never wraps; a relative offset just adds up (its stops depend on the
 * instrument's own value).
 */
function advance(q: number, relative: boolean, delta: number, limit: number | null): { q: number; held: Held } {
  if (relative) return { q: q + delta, held: null }
  let next = q + delta
  let held: Held = null
  if (limit != null) {
    const bound = limit * QUARTERS
    if ((delta > 0 && next >= bound && q <= bound) || (delta < 0 && next <= bound && q >= bound)) {
      next = bound
      held = 'limit'
    }
  }
  if (next >= MAX_QUARTERS && delta > 0) {
    next = MAX_QUARTERS
    held = 'max'
  } else if (next <= 0 && delta < 0) {
    next = 0
    held = 'min'
  }
  return { q: next, held }
}

/**
 * Walks FX lane `lane` (1-3) from step 0 to `step` and reports what is in effect
 * there. `rows` must hold every step of the phrase, index = step.
 *
 * Model: REP XX shifts the value the lane's last command computed by XX quarters on
 * each row (its own row included), keeps going through empty cells, and stops on a
 * new command or REP00. RTO XX in the same lane sets the absolute value it stops at.
 * `carriedIn` says a REP from a previous phrase is running (the '^^' marker).
 */
export function analyzeFxLane(rows: FxStepRow[], lane: number, step: number, carriedIn = false): M8FxLaneTrace {
  let source: M8FxLaneTrace['source'] = null
  let relative = false
  // Quarters: the command's value, or a relative command's signed offset.
  let level: number | null = null
  let inc: number | null = null
  let limit: number | null = null
  let active = carriedIn
  let held: Held = null
  let repStart: number | null = null
  let event: FxLaneEvent = 'none'

  const last = Math.min(step, rows.length - 1)
  for (let i = 0; i <= last; i += 1) {
    const cmdCell = rows[i].fields[`fx${lane}cmd`]
    const valCell = rows[i].fields[`fx${lane}val`]
    event = 'none'

    if (cmdCell && !cmdCell.isEmpty) {
      const cmd = cmdCell.rawValue.toUpperCase()
      const val = valCell && !valCell.isEmpty ? valCell.hexValue : null

      if (cmd === 'REP') {
        if (!val) {
          event = 'repStop'
          active = false
          inc = null
          held = null
        } else if (!source && !carriedIn) {
          event = 'orphan'
        } else {
          event = active ? 'repChange' : 'rep'
          if (!active) repStart = i
          active = true
          inc = val
          if (level != null) ({ q: level, held } = advance(level, relative, repStepQuarters(inc), limit))
        }
      } else if (cmd === 'RTO') {
        event = 'rto'
        limit = val
      } else {
        event = active ? 'replace' : 'set'
        source = { cmd, value: val, step: i }
        relative = isRelativeFx(cmd)
        level = val == null ? null : (relative ? signed8(val) : val) * QUARTERS
        active = false
        inc = null
        limit = null
        held = null
        repStart = null
      }
    } else if (active) {
      event = 'continue'
      if (level != null && inc != null) ({ q: level, held } = advance(level, relative, repStepQuarters(inc), limit))
    }
  }

  const running = active && level != null
  return {
    lane,
    step,
    event,
    source,
    active,
    increment: inc,
    limit,
    value: running && !relative && level != null ? Math.floor(level / QUARTERS) : null,
    offset: running && relative && level != null ? level / QUARTERS : null,
    held: active ? held : null,
    atLimit: active && held === 'limit',
    repStartStep: repStart,
    carried: active && !source,
  }
}

/**
 * One-sentence explanation of a lane trace, or null when the lane has nothing to
 * say at this step. Meant to be appended to the cell description.
 */
export function describeFxLane(t: M8FxLaneTrace): string | null {
  const src = t.source
  const inc = t.increment != null ? formatRepStep(t.increment) : ''
  const stop = t.limit != null ? `, or at the RTO value ${hex2(t.limit)} (${t.limit})` : ''
  // Where the value stands on this row.
  const now = (): string => {
    if (t.offset != null) return `${src?.cmd} is ${fmtSigned(t.offset)} from the instrument's own value on this row`
    if (t.value == null) return `${src?.cmd} has no value to shift`
    const held = t.held === 'limit' ? ', held at the RTO value' : t.held === 'max' ? ', it cannot go above FF' : t.held === 'min' ? ', it cannot go below 00' : ''
    return `${src?.cmd} is ${hex2(t.value)} (${t.value}) on this row${held}`
  }

  switch (t.event) {
    case 'rep':
    case 'repChange': {
      if (t.carried) return `REP ${inc} per row continues the shift from the previous phrase`
      const verb = t.event === 'rep' ? 'shifts' : 'now shifts'
      return `${verb} ${src?.cmd} by ${inc} per row: ${now()}; it stops at 00 and FF${stop}, without wrapping`
    }
    case 'continue':
      if (t.carried) return 'REP from a previous phrase is still active in this lane (^^)'
      return `REP still active (${inc} per row since step ${t.repStartStep?.toString(16).toUpperCase()}): ${now()}`
    case 'repStop':
      return src ? `REP00 stops the shifting of ${src.cmd}` : 'REP00 stops the shifting'
    case 'orphan':
      return 'REP has no earlier command in this lane of the phrase to shift'
    case 'rto':
      return t.limit != null ? `sets the value a REP stops at: ${hex2(t.limit)} (${t.limit}), an absolute value, not a shift` : 'sets the value a REP stops at'
    case 'replace':
      return src ? `replaces the running REP (${src.cmd} is no longer shifted)` : null
    default:
      return null
  }
}

//  relative commands 

/**
 * What a relative instrument command (VOL, CUT, PIT…) has done to its parameter
 * since the last note trigger.
 */
export interface M8RelativeFxState {
  cmd: string
  /** Net change applied to the parameter (signed, in 0.25 units when a REP is involved; the device stops at the parameter's range). */
  total: number
  /** Rows that moved the parameter (the rows of a running REP included). */
  count: number
  /** Step of the last trigger that reset it, or null when none happened in this phrase. */
  resetStep: number | null
  /** What reset it: a row with an instrument number in the I column, or a RET command. */
  resetBy: 'instrument' | 'ret' | null
  /** True when some of the change came from a running REP. */
  viaRep: boolean
}

/**
 * What makes step `row` trigger the instrument again, which resets every relative change:
 * an instrument number in the I column, a RET command, or nothing (null).
 */
export function relativeResetBy(row: FxStepRow): M8RelativeFxState['resetBy'] {
  const inst = row.fields.inst
  if (inst && !inst.isEmpty) return 'instrument'
  const retriggers = [1, 2, 3].some((lane) => {
    const c = row.fields[`fx${lane}cmd`]
    return c != null && !c.isEmpty && c.rawValue.toUpperCase() === 'RET'
  })
  return retriggers ? 'ret' : null
}

/**
 * Follows every relative instrument command through the phrase up to `step` (inclusive).
 *
 * Model (manual: "Relative and Absolute FX Commands"): a relative command adds its
 * value (01-7F) or subtracts it (80-FF) from the instrument's parameter, and the change
 * stays until a note is triggered with a RET command or with an instrument number in
 * the I column, which puts every parameter back to the instrument's assigned value.
 * A row that triggers resets first, then applies its own commands. A REP under a
 * relative command adds its own step (in quarters) on each row. State from a
 * previous phrase isn't visible, so totals only cover this phrase.
 */
export function analyzeRelativeFx(
  rows: FxStepRow[],
  step: number,
  carriedLane: number | null = null,
): Record<string, M8RelativeFxState> {
  const states: Record<string, M8RelativeFxState> = {}
  let resetStep: number | null = null
  let resetBy: M8RelativeFxState['resetBy'] = null

  const last = Math.min(step, rows.length - 1)
  for (let i = 0; i <= last; i += 1) {
    const trigger = relativeResetBy(rows[i])
    if (trigger) {
      for (const k of Object.keys(states)) delete states[k]
      resetStep = i
      resetBy = trigger
    }

    for (const lane of [1, 2, 3]) {
      const trace = analyzeFxLane(rows, lane, i, carriedLane === lane)
      const src = trace.source
      if (!src || trace.carried || !isRelativeFx(src.cmd)) continue

      let applied: number | null = null
      let viaRep = false
      if (trace.event === 'set' || trace.event === 'replace') applied = src.value == null ? null : signed8(src.value)
      else if ((trace.event === 'rep' || trace.event === 'repChange' || trace.event === 'continue') && trace.increment != null && src.value != null) {
        applied = repStepQuarters(trace.increment) / QUARTERS
        viaRep = true
      }
      if (applied == null) continue

      let st = states[src.cmd]
      if (!st) {
        st = { cmd: src.cmd, total: 0, count: 0, resetStep, resetBy, viaRep: false }
        states[src.cmd] = st
      }
      st.total += applied
      st.count += 1
      st.viaRep ||= viaRep
    }
  }
  return states
}

/** "+10", "−31", "+1.25": the net change of a relative command, in signed decimal. */
const fmtOffset = (n: number): string => fmtSigned(n)

/** Where the accumulation started, for messages. */
function sinceText(s: M8RelativeFxState): string {
  if (s.resetStep == null) return 'the start of this phrase (earlier state unknown)'
  const at = s.resetStep.toString(16).toUpperCase()
  return s.resetBy === 'ret' ? `the RET on step ${at}` : `the instrument number on step ${at}`
}

const RESET_HINT = 'stays until a note with an instrument number (I) or a RET resets it'

/** Sentence about a relative command's accumulated effect, for the cell that applies it. */
export function describeRelativeFx(s: M8RelativeFxState | null | undefined): string {
  if (!s || s.count <= 1) return `relative: ${RESET_HINT}`
  const rep = s.viaRep ? ', REP steps included' : ''
  const moved = s.total === 0 ? `has had no net effect` : `has moved by ${fmtOffset(s.total)}`
  return `relative: ${s.cmd} ${moved} over ${s.count} rows since ${sinceText(s)}${rep}; ${RESET_HINT}`
}

/**
 * For an instrument number typed on a step: which relative changes are still in force
 * and will be wiped by the note it triggers. Null when nothing relative is active.
 */
export function describeRelativeReset(active: Record<string, M8RelativeFxState>): string | null {
  const list = Object.values(active).filter((s) => s.total !== 0)
  if (!list.length) return null
  return `triggers the instrument again: resets the relative changes still in force (${list.map((s) => `${s.cmd} ${fmtOffset(s.total)}`).join(', ')})`
}
