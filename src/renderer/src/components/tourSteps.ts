export interface TourStep {
  id: string
  /** What the light points at; none (or not on screen) = the card waits at the bottom. */
  target?: string
  title: string
  body: string
  /** What to try. The step is done when `done` says so (checked a few times a second). */
  tryIt?: string
  /** Measured when the step starts, handed to `done`. */
  baseline?(): number
  done?(baseline: number): boolean
}

const count = (sel: string): number => document.querySelectorAll(sel).length
/** A modal dialog (Settings, the host form, quick connect...) is on screen. */
export const dialogOpen = (): boolean =>
  document.querySelector('.overlay:not([hidden]) [aria-modal="true"]') !== null

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'tab',
    target: '.titlebar .new-tab',
    title: 'Open a terminal',
    body: 'Each tab is a terminal. The arrow beside + chooses PowerShell, Command Prompt, Git Bash or WSL.',
    tryIt: 'Click + or press Ctrl+T.',
    baseline: () => count('.titlebar [role="tab"]'),
    done: (n) => count('.titlebar [role="tab"]') > n
  },
  {
    id: 'split',
    target: '.workspace .tab-pane.active',
    title: 'Split the screen',
    body: 'Run two things side by side in one tab. Alt+arrows move between panes, Ctrl+W closes one.',
    tryIt: 'Press Ctrl+Shift+→.',
    baseline: () => count('.workspace .tab-pane.active .pane'),
    done: (n) => count('.workspace .tab-pane.active .pane') > n
  },
  {
    id: 'hosts',
    target: '.titlebar [aria-label="Hosts"]',
    title: 'Your servers',
    body: 'Saved SSH, SFTP, RDP, Telnet and serial connections live in the hosts panel, in groups you choose.',
    tryIt: 'Click here or press Ctrl+B.',
    done: () => count('aside.sidebar') > 0
  },
  {
    id: 'host',
    target: 'aside.sidebar [aria-label="New host"]',
    title: 'Add a server',
    body: 'One form for the address, a key or password (stored encrypted), jump hosts, tunnels and a PRODUCTION mark that asks before risky pastes.'
  },
  {
    id: 'palette',
    target: '.titlebar [aria-label="Command palette"]',
    title: 'Connect in a few keys',
    body: 'Quick connect shows your most used hosts and finds containers, snippets and commands. /help lists everything. Type user@server to connect to a server you have not saved.',
    tryIt: 'Press Ctrl+K.',
    done: () =>
      document.querySelector('.overlay:not([hidden]) [aria-label="Quick connect"]') !== null
  },
  {
    id: 'settings',
    target: '.titlebar [aria-label="Settings"]',
    title: 'Everything else',
    body: 'Settings has a search box. A choice that lowers security carries an amber badge, so you always see what you turned off.'
  }
]
