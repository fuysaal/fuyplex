// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { Section } from '../../src/renderer/src/components/settings/Section'
import { revealSetting } from '../../src/renderer/src/components/settings/revealSetting'

afterEach(cleanup)

const make = (props: Partial<React.ComponentProps<typeof Section>> = {}): void => {
  render(
    createElement(
      Section,
      { title: 'Session logs', summary: 'Off', ...props } as React.ComponentProps<typeof Section>,
      createElement('label', null, createElement('input', { type: 'checkbox' }), 'Record')
    )
  )
}

test('a closed section shows its title and summary and hides its settings', () => {
  make()
  const head = screen.getByRole('button', { name: /Session logs/ })
  expect(head.getAttribute('aria-expanded')).toBe('false')
  expect(head.textContent).toContain('Off')
  expect(screen.getByText('Record').closest('[inert]')).not.toBeNull()
})

test('clicking the title opens and closes it', () => {
  make()
  const head = screen.getByRole('button', { name: /Session logs/ })
  fireEvent.click(head)
  expect(head.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('Record').closest('[inert]')).toBeNull()
  fireEvent.click(head)
  expect(head.getAttribute('aria-expanded')).toBe('false')
})

test('defaultOpen starts open', () => {
  make({ defaultOpen: true })
  expect(screen.getByRole('button', { name: /Session logs/ }).getAttribute('aria-expanded')).toBe(
    'true'
  )
})

test('a risky setting inside marks the title', () => {
  make({ risky: true })
  expect(
    screen.getByRole('button', { name: /Session logs/ }).querySelector('.nav-risk-dot')
  ).not.toBeNull()
})

test('revealSetting opens the section around an element and reports it', () => {
  make()
  const label = screen.getByText('Record')
  let opened = false
  act(() => {
    opened = revealSetting(label)
  })
  expect(opened).toBe(true)
  expect(screen.getByRole('button', { name: /Session logs/ }).getAttribute('aria-expanded')).toBe(
    'true'
  )
  act(() => {
    opened = revealSetting(label)
  })
  expect(opened).toBe(false)
})

test('without a summary the title counts the switches inside and spots risk badges', () => {
  render(
    createElement(
      Section,
      { title: 'Connections' } as React.ComponentProps<typeof Section>,
      createElement('input', { type: 'checkbox', defaultChecked: true, 'aria-label': 'a' }),
      createElement('input', { type: 'checkbox', 'aria-label': 'b' }),
      createElement('span', { className: 'risk-badge' })
    )
  )
  const head = screen.getByRole('button', { name: /Connections/ })
  expect(head.textContent).toContain('1 of 2 on')
  expect(head.querySelector('.nav-risk-dot')).not.toBeNull()
})

test('attention unfolds a closed section', () => {
  const { rerender } = render(
    createElement(Section, { title: 'Sync folder' } as React.ComponentProps<typeof Section>, 'x')
  )
  const head = screen.getByRole('button', { name: /Sync folder/ })
  expect(head.getAttribute('aria-expanded')).toBe('false')
  rerender(
    createElement(
      Section,
      { title: 'Sync folder', attention: true } as React.ComponentProps<typeof Section>,
      'x'
    )
  )
  expect(head.getAttribute('aria-expanded')).toBe('true')
})

test('opening a group folds the one open beside it', () => {
  render(
    createElement(
      'div',
      null,
      createElement(Section, { title: 'Alpha' } as React.ComponentProps<typeof Section>, 'a'),
      createElement(Section, { title: 'Beta' } as React.ComponentProps<typeof Section>, 'b')
    )
  )
  const a = screen.getByRole('button', { name: /Alpha/ })
  const b = screen.getByRole('button', { name: /Beta/ })
  fireEvent.click(a)
  expect(a.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(b)
  expect(b.getAttribute('aria-expanded')).toBe('true')
  expect(a.getAttribute('aria-expanded')).toBe('false')
})
