// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { cleanup } from '@testing-library/react'
import { ComboBox } from '../../src/renderer/src/components/ComboBox'
import { comboChoices, comboPlace } from '../../src/renderer/src/components/comboChoices'

afterEach(cleanup)

const SHELLS = [
  { value: 'pwsh', label: 'PowerShell 7' },
  { value: 'cmd', label: 'Command Prompt' },
  { value: 'wsl', label: 'WSL: Ubuntu' }
]

test('a value already in the box does not hide the other choices', () => {
  expect(comboChoices(SHELLS, 'pwsh', false)).toHaveLength(3)
})

test('typing filters by value or label, ignoring case', () => {
  expect(comboChoices(SHELLS, 'ubu', true).map((o) => o.value)).toEqual(['wsl'])
  expect(comboChoices(SHELLS, 'CMD', true).map((o) => o.value)).toEqual(['cmd'])
  expect(comboChoices(SHELLS, '', true)).toHaveLength(3)
})

test('the list opens below its box when there is room', () => {
  expect(comboPlace({ top: 100, bottom: 130 }, 700)).toEqual({ top: 132, maxHeight: 260 })
})

test('at the bottom of the window it opens above the box', () => {
  expect(comboPlace({ top: 644, bottom: 675 }, 700)).toEqual({ bottom: 58, maxHeight: 260 })
})

test('in a small window it shrinks to the larger side', () => {
  expect(comboPlace({ top: 100, bottom: 130 }, 200)).toEqual({ bottom: 102, maxHeight: 90 })
  expect(comboPlace({ top: 60, bottom: 90 }, 200)).toEqual({ top: 92, maxHeight: 100 })
})

function Harness(): React.JSX.Element {
  const [v, setV] = useState('pwsh')
  return createElement(
    'label',
    null,
    'Shell',
    createElement(ComboBox, { value: v, onChange: setV, options: SHELLS })
  )
}

test('opening shows every choice; picking one sets the value', () => {
  render(createElement(Harness))
  const input = screen.getByLabelText('Shell') as HTMLInputElement
  fireEvent.click(screen.getByRole('button', { name: 'Show choices' }))
  expect(screen.getAllByRole('option')).toHaveLength(3)
  fireEvent.mouseDown(screen.getByRole('option', { name: /Command Prompt/ }))
  expect(input.value).toBe('cmd')
  expect(screen.queryAllByRole('option')).toHaveLength(0)
})

test('typing narrows the list; arrows and Enter pick; Escape closes', () => {
  render(createElement(Harness))
  const input = screen.getByLabelText('Shell') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'w' } })
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    expect.stringContaining('PowerShell 7'),
    expect.stringContaining('WSL: Ubuntu')
  ])
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(input.value).toBe('wsl')
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(screen.getAllByRole('option')).toHaveLength(3)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryAllByRole('option')).toHaveLength(0)
})
