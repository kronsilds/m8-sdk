// What describeFxValue says about FX values that mean something else in a table than in a phrase.
import { describe, expect, test } from 'bun:test'
import { analyzeFxLane, analyzeRelativeFx, describeFxLane, describeFxValue, describeRelativeFx, formatFxValue, formatRepStep } from '../src/fxInsight'

const inTable = (row: number) => ({ inTable: true, row })

describe('describeFxValue in a table', () => {
    test('HOP X0 jumps for ever, HOP XY jumps X times, a HOP onto its own row stops the column', () => {
        expect(describeFxValue('HOP', 0x00, inTable(4))).toBe('always jumps back to row 0: the rows in between loop')
        expect(describeFxValue('HOP', 0x21, inTable(3))).toBe('jumps to row 1 twice, then the column runs on past it')
        expect(describeFxValue('HOP', 0x0f, inTable(15))).toBe('this column stops on row F')
    })

    test('TIC sets the rate of its own column, read in steps', () => {
        expect(describeFxValue('TIC', 0x01, inTable(15))).toBe('this column moves one row every 1 tick (6 rows per step)')
        expect(describeFxValue('TIC', 0x06, inTable(15))).toBe('this column moves one row every 6 ticks (one row per step)')
        expect(describeFxValue('TIC', 0x0c, inTable(15))).toBe('this column moves one row every 12 ticks (one row every 2 steps)')
        expect(describeFxValue('TIC', 0x04, inTable(15))).toBe('this column moves one row every 4 ticks')
        expect(describeFxValue('TIC', 0xff, inTable(15))).toBe('this column moves one row every 5 ms (200 Hz)')
        expect(describeFxValue('TIC', 0xfe, inTable(0))).toBe('note map: the note played picks the table row (instrument tables only)')
    })

    test('REP and RTO count rows in a table', () => {
        expect(describeFxValue('REP', 0x05, inTable(1))).toBe('plays the command above it 5 more times, one row each')
        expect(describeFxValue('REP', 0x00, inTable(1))).toBeNull()
        expect(describeFxValue('RTO', 0x20, inTable(1))).toBe('repeats the relative command above it until it has added 20 in total')
        expect(describeFxValue('RTO', 0xe0, inTable(1))).toBe('repeats the relative command above it until it has added E0 (-32) in total')
    })

    test('DEL holds the playhead, MTT does nothing, THO moves every column', () => {
        expect(describeFxValue('DEL', 0x03, inTable(2))).toBe("holds the table's playhead for 3 ticks")
        expect(describeFxValue('MTT', 0x04, inTable(2))).toBe('no effect in a table')
        expect(describeFxValue('THO', 0x02, inTable(7))).toBe('every column of the table jumps to row 2')
    })
})

describe('describeFxValue in a phrase', () => {
    test('REP and RTO are left to the lane trace', () => {
        expect(describeFxValue('REP', 0x05, { row: 1 })).toBeNull()
        expect(describeFxValue('RTO', 0x20, { row: 1 })).toBeNull()
    })

    test('a negative MTT does nothing on the first step', () => {
        expect(describeFxValue('MTT', 0xfc, { row: 0 })).toBe('no effect: a row cannot be moved earlier on the first step')
        expect(describeFxValue('MTT', 0xfc, { row: 1 })).toBe('shifts the row by −4/8 tick')
    })

    test("TIC and THO act on the instrument's table", () => {
        expect(describeFxValue('TIC', 0x03, { row: 0 })).toBe("the instrument's table moves one row every 3 ticks (2 rows per step)")
        expect(describeFxValue('THO', 0x04, { row: 0 })).toBe("the instrument's table jumps to row 4 (the aux table when a TBX is on this step)")
        expect(describeFxValue('HOP', 0x04, { row: 0 })).toBe('jumps to row 4 of the next phrase')
    })
})

describe('analyzeFxLane: REP shifts the computed value', () => {
    const cell = (raw: string | null) => ({ rawValue: raw ?? '---', hexValue: raw != null && /^[0-9A-F]{2}$/.test(raw) ? Number.parseInt(raw, 16) : null, isEmpty: raw == null })
    const rows = (lane: Record<number, [string, string]>) =>
        Array.from({ length: 16 }, (_, i) => ({ fields: { fx1cmd: cell(lane[i]?.[0] ?? null), fx1val: cell(lane[i]?.[1] ?? null) } }))

    test('a relative command gains the REP step in quarters, as an offset', () => {
        const phrase = rows({ 0: ['CUT', '70'], 1: ['REP', '04'] })
        expect(analyzeFxLane(phrase, 1, 1)).toMatchObject({ event: 'rep', value: null, offset: 113 })
        expect(analyzeFxLane(phrase, 1, 3)).toMatchObject({ event: 'continue', offset: 115 })
        expect(analyzeFxLane(rows({ 0: ['CUT', 'F0'], 1: ['REP', '01'] }), 1, 2).offset).toBe(-15.5)
        expect(describeFxLane(analyzeFxLane(phrase, 1, 3))).toBe("REP still active (+1 per row since step 1): CUT is +115 from the instrument's own value on this row")
    })

    test('an absolute value stops at FF, 00 and the RTO value without wrapping', () => {
        expect(analyzeFxLane(rows({ 0: ['DEL', 'F0'], 1: ['REP', '7F'] }), 1, 5)).toMatchObject({ value: 0xff, held: 'max' })
        expect(analyzeFxLane(rows({ 0: ['DEL', '02'], 1: ['REP', 'FC'] }), 1, 5)).toMatchObject({ value: 0, held: 'min' })
        expect(analyzeFxLane(rows({ 0: ['DEL', '02'], 1: ['REP', '04'], 2: ['RTO', '04'] }), 1, 8)).toMatchObject({ value: 4, held: 'limit', atLimit: true })
    })

    test('relative totals add the REP steps, not the command again', () => {
        const state = analyzeRelativeFx(rows({ 0: ['CUT', '70'], 1: ['REP', '04'] }), 3).CUT
        expect(state).toMatchObject({ total: 115, count: 4, viaRep: true })
        expect(describeRelativeFx(state)).toContain('CUT has moved by +115 over 4 rows')
    })

    test('relative values read as signed decimals', () => {
        expect(formatFxValue('CUT', 0x70)).toBe('70 (+112)')
        expect(formatFxValue('CUT', 0xf0)).toBe('F0 (−16)')
        expect(formatFxValue('DEL', 0xf0)).toBe('F0')
        expect(formatRepStep(0x01)).toBe('+0.25')
        expect(formatRepStep(0xfc)).toBe('−1')
    })
})
