import { nextCommand, outputRows } from '../../src/renderer/src/commandMarks'

test('the command before or after a row', () => {
  const rows = [2, 10, 30]
  expect(nextCommand(rows, Infinity, -1)).toBe(2)
  expect(nextCommand(rows, 30, -1)).toBe(1)
  expect(nextCommand(rows, 2, -1)).toBe(-1)
  expect(nextCommand(rows, 2, 1)).toBe(1)
  expect(nextCommand(rows, 30, 1)).toBe(-1)
})

const buffer = (lines: string[]): Parameters<typeof outputRows>[0] => ({
  // "+" marks a row its line wrapped onto.
  getLine: (r) =>
    lines[r] === undefined
      ? undefined
      : { isWrapped: lines[r].startsWith('+'), translateToString: () => lines[r] }
})

test('output rows leave out the command and the blank end', () => {
  const b = buffer(['$ long', '+command', 'one', '', 'two', '', '$ '])
  expect(outputRows(b, 0, 6)).toEqual({ from: 2, to: 4 })
  expect(outputRows(b, 0, 2)).toBeNull()
  expect(outputRows(buffer(['$ true', '$ ']), 0, 1)).toBeNull()
})
