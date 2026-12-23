/** Terminal colour schemes. Pure data: used by main (validation) and the renderer. */

export interface Scheme {
  id: string
  label: string
  /** Whether the background is light (picks matching selection/scrollbar look). */
  light: boolean
  background: string
  foreground: string
  cursor: string
  selectionBackground: string
  /** black, red, green, yellow, blue, magenta, cyan, white, then the bright eight. */
  ansi: readonly string[]
}

/** 'auto' follows the app theme: Graphite (dark) or Paper (light). */
export const AUTO_SCHEME = 'auto'

export const SCHEMES: readonly Scheme[] = [
  {
    id: 'graphite',
    label: 'Graphite (dark)',
    light: false,
    background: '#141414',
    foreground: '#f2f2f2',
    cursor: '#c7c7c7',
    selectionBackground: '#4a4a4f',
    ansi: [
      '#000000',
      '#e34b35',
      '#25bc24',
      '#adad27',
      '#7a66ff',
      '#d338d3',
      '#33bbc8',
      '#cbcccd',
      '#818383',
      '#fc391f',
      '#31e722',
      '#eaec23',
      '#8f82ff',
      '#f935f8',
      '#14f0f0',
      '#e9ebeb'
    ]
  },
  {
    id: 'paper',
    label: 'Paper (light)',
    light: true,
    background: '#ffffff',
    foreground: '#1e1e1e',
    cursor: '#1e1e1e',
    selectionBackground: '#b3d7ff',
    // Darkened so yellow, green and white stay readable on white.
    ansi: [
      '#1d1d1f',
      '#c4262e',
      '#1d7f36',
      '#8a5a00',
      '#0a5fd6',
      '#9a32b0',
      '#0b7383',
      '#6e6e73',
      '#86868b',
      '#d9302c',
      '#1f873a',
      '#9c6a00',
      '#0a6ff0',
      '#ad44c4',
      '#0c8092',
      '#48484a'
    ]
  },
  {
    id: 'phosphor',
    label: 'Phosphor (green on black)',
    light: false,
    background: '#000000',
    foreground: '#00ff00',
    cursor: '#23ff18',
    selectionBackground: '#083905',
    ansi: [
      '#000000',
      '#990000',
      '#00a600',
      '#999900',
      '#0000b2',
      '#b200b2',
      '#00a6b2',
      '#bfbfbf',
      '#666666',
      '#e50000',
      '#00d900',
      '#e5e500',
      '#0000ff',
      '#e500e5',
      '#00e5e5',
      '#e5e5e5'
    ]
  },
  {
    id: 'nocturne',
    label: 'Nocturne',
    light: false,
    background: '#282a36',
    foreground: '#f8f8f2',
    cursor: '#f8f8f2',
    selectionBackground: '#44475a',
    ansi: [
      '#21222c',
      '#ff5555',
      '#50fa7b',
      '#f1fa8c',
      '#bd93f9',
      '#ff79c6',
      '#8be9fd',
      '#f8f8f2',
      '#6272a4',
      '#ff6e6e',
      '#69ff94',
      '#ffffa5',
      '#d6acff',
      '#ff92df',
      '#a4ffff',
      '#ffffff'
    ]
  },
  {
    id: 'fjord',
    label: 'Fjord',
    light: false,
    background: '#2e3440',
    foreground: '#d8dee9',
    cursor: '#d8dee9',
    selectionBackground: '#434c5e',
    ansi: [
      '#3b4252',
      '#bf616a',
      '#a3be8c',
      '#ebcb8b',
      '#81a1c1',
      '#b48ead',
      '#88c0d0',
      '#e5e9f0',
      '#4c566a',
      '#bf616a',
      '#a3be8c',
      '#ebcb8b',
      '#81a1c1',
      '#b48ead',
      '#8fbcbb',
      '#eceff4'
    ]
  },
  {
    id: 'sunfade-dark',
    label: 'Sunfade Dark',
    light: false,
    background: '#002b36',
    foreground: '#839496',
    cursor: '#93a1a1',
    selectionBackground: '#073642',
    ansi: [
      '#073642',
      '#dc322f',
      '#859900',
      '#b58900',
      '#268bd2',
      '#d33682',
      '#2aa198',
      '#eee8d5',
      '#002b36',
      '#cb4b16',
      '#586e75',
      '#657b83',
      '#839496',
      '#6c71c4',
      '#93a1a1',
      '#fdf6e3'
    ]
  },
  {
    id: 'sunfade-light',
    label: 'Sunfade Light',
    light: true,
    background: '#fdf6e3',
    // base01 instead of base00: the stock foreground is below 4.5:1 on base3.
    foreground: '#586e75',
    cursor: '#586e75',
    selectionBackground: '#eee8d5',
    ansi: [
      '#073642',
      '#dc322f',
      '#859900',
      '#b58900',
      '#268bd2',
      '#d33682',
      '#2aa198',
      '#eee8d5',
      '#002b36',
      '#cb4b16',
      '#586e75',
      '#657b83',
      '#839496',
      '#6c71c4',
      '#93a1a1',
      '#fdf6e3'
    ]
  },
  {
    id: 'ember',
    label: 'Ember',
    light: false,
    background: '#282828',
    foreground: '#ebdbb2',
    cursor: '#ebdbb2',
    selectionBackground: '#504945',
    ansi: [
      '#282828',
      '#cc241d',
      '#98971a',
      '#d79921',
      '#458588',
      '#b16286',
      '#689d6a',
      '#a89984',
      '#928374',
      '#fb4934',
      '#b8bb26',
      '#fabd2f',
      '#83a598',
      '#d3869b',
      '#8ec07c',
      '#ebdbb2'
    ]
  },
  {
    id: 'slate',
    label: 'Slate',
    light: false,
    background: '#282c34',
    foreground: '#abb2bf',
    cursor: '#528bff',
    selectionBackground: '#3e4451',
    ansi: [
      '#282c34',
      '#e06c75',
      '#98c379',
      '#e5c07b',
      '#61afef',
      '#c678dd',
      '#56b6c2',
      '#abb2bf',
      '#5c6370',
      '#e06c75',
      '#98c379',
      '#e5c07b',
      '#61afef',
      '#c678dd',
      '#56b6c2',
      '#ffffff'
    ]
  },
  {
    id: 'neon-night',
    label: 'Neon Night',
    light: false,
    background: '#1a1b26',
    foreground: '#c0caf5',
    cursor: '#c0caf5',
    selectionBackground: '#33467c',
    ansi: [
      '#15161e',
      '#f7768e',
      '#9ece6a',
      '#e0af68',
      '#7aa2f7',
      '#bb9af7',
      '#7dcfff',
      '#a9b1d6',
      '#414868',
      '#f7768e',
      '#9ece6a',
      '#e0af68',
      '#7aa2f7',
      '#bb9af7',
      '#7dcfff',
      '#c0caf5'
    ]
  },
  {
    id: 'cocoa',
    label: 'Cocoa',
    light: false,
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    cursor: '#f5e0dc',
    selectionBackground: '#585b70',
    ansi: [
      '#45475a',
      '#f38ba8',
      '#a6e3a1',
      '#f9e2af',
      '#89b4fa',
      '#f5c2e7',
      '#94e2d5',
      '#bac2de',
      '#585b70',
      '#f38ba8',
      '#a6e3a1',
      '#f9e2af',
      '#89b4fa',
      '#f5c2e7',
      '#94e2d5',
      '#a6adc8'
    ]
  },
  {
    id: 'vivid',
    label: 'Vivid',
    light: false,
    background: '#272822',
    foreground: '#f8f8f2',
    cursor: '#f8f8f0',
    selectionBackground: '#49483e',
    ansi: [
      '#272822',
      '#f92672',
      '#a6e22e',
      '#f4bf75',
      '#66d9ef',
      '#ae81ff',
      '#a1efe4',
      '#f8f8f2',
      '#75715e',
      '#f92672',
      '#a6e22e',
      '#f4bf75',
      '#66d9ef',
      '#ae81ff',
      '#a1efe4',
      '#f9f8f5'
    ]
  },
  {
    id: 'console',
    label: 'Console (Windows)',
    light: false,
    background: '#0c0c0c',
    foreground: '#cccccc',
    cursor: '#ffffff',
    selectionBackground: '#264f78',
    ansi: [
      '#0c0c0c',
      '#c50f1f',
      '#13a10e',
      '#c19c00',
      '#0037da',
      '#881798',
      '#3a96dd',
      '#cccccc',
      '#767676',
      '#e74856',
      '#16c60c',
      '#f9f1a5',
      '#3b78ff',
      '#b4009e',
      '#61d6d6',
      '#f2f2f2'
    ]
  },
  {
    id: 'daylight',
    label: 'Daylight (light)',
    light: true,
    background: '#fafafa',
    foreground: '#383a42',
    cursor: '#526fff',
    selectionBackground: '#d7dae0',
    ansi: [
      '#383a42',
      '#e45649',
      '#50a14f',
      '#c18401',
      '#0184bc',
      '#a626a4',
      '#0997b3',
      '#fafafa',
      '#4f525e',
      '#e06c75',
      '#98c379',
      '#e5c07b',
      '#61afef',
      '#c678dd',
      '#56b6c2',
      '#ffffff'
    ]
  },
  {
    id: 'midnight',
    label: 'Midnight',
    light: false,
    background: '#0d1117',
    foreground: '#c9d1d9',
    cursor: '#58a6ff',
    selectionBackground: '#264f78',
    ansi: [
      '#484f58',
      '#ff7b72',
      '#3fb950',
      '#d29922',
      '#58a6ff',
      '#bc8cff',
      '#39c5cf',
      '#b1bac4',
      '#6e7681',
      '#ffa198',
      '#56d364',
      '#e3b341',
      '#79c0ff',
      '#d2a8ff',
      '#56d4dd',
      '#f0f6fc'
    ]
  },
  {
    id: 'dusk-rose',
    label: 'Dusk Rose',
    light: false,
    background: '#191724',
    foreground: '#e0def4',
    cursor: '#524f67',
    selectionBackground: '#403d52',
    ansi: [
      '#26233a',
      '#eb6f92',
      '#31748f',
      '#f6c177',
      '#9ccfd8',
      '#c4a7e7',
      '#ebbcba',
      '#e0def4',
      '#6e6a86',
      '#eb6f92',
      '#31748f',
      '#f6c177',
      '#9ccfd8',
      '#c4a7e7',
      '#ebbcba',
      '#e0def4'
    ]
  },
  {
    id: 'woodblock',
    label: 'Woodblock',
    light: false,
    background: '#1f1f28',
    foreground: '#dcd7ba',
    cursor: '#c8c093',
    selectionBackground: '#2d4f67',
    ansi: [
      '#090618',
      '#c34043',
      '#76946a',
      '#c0a36e',
      '#7e9cd8',
      '#957fb8',
      '#6a9589',
      '#c8c093',
      '#727169',
      '#e82424',
      '#98bb6c',
      '#e6c384',
      '#7fb4ca',
      '#938aa9',
      '#7aa89f',
      '#dcd7ba'
    ]
  },
  {
    id: 'evergreen',
    label: 'Evergreen',
    light: false,
    background: '#2d353b',
    foreground: '#d3c6aa',
    cursor: '#d3c6aa',
    selectionBackground: '#543a48',
    ansi: [
      '#475258',
      '#e67e80',
      '#a7c080',
      '#dbbc7f',
      '#7fbbb3',
      '#d699b6',
      '#83c092',
      '#d3c6aa',
      '#7a8478',
      '#e67e80',
      '#a7c080',
      '#dbbc7f',
      '#7fbbb3',
      '#d699b6',
      '#83c092',
      '#d3c6aa'
    ]
  }
]

export const SCHEME_IDS: readonly string[] = [AUTO_SCHEME, ...SCHEMES.map((s) => s.id)]

/** Scheme for a setting value; 'auto' or an unknown id follows the app theme. */
export function schemeFor(id: string, appTheme: 'dark' | 'light'): Scheme {
  return (
    SCHEMES.find((s) => s.id === migrateScheme(id)) ??
    SCHEMES.find((s) => s.id === (appTheme === 'light' ? 'paper' : 'graphite'))!
  )
}

/** Scheme ids used before 0.2 (settings files and backups keep working). */
export const LEGACY_SCHEME: Readonly<Record<string, string>> = {
  'macos-dark': 'graphite',
  'macos-light': 'paper',
  homebrew: 'phosphor',
  dracula: 'nocturne',
  nord: 'fjord',
  'solarized-dark': 'sunfade-dark',
  'solarized-light': 'sunfade-light',
  'gruvbox-dark': 'ember',
  'one-dark': 'slate',
  'tokyo-night': 'neon-night',
  'catppuccin-mocha': 'cocoa',
  monokai: 'vivid'
}

/** Current id for a saved scheme id (old ids map to their renamed scheme). */
export const migrateScheme = (v: string): string => LEGACY_SCHEME[v] ?? v
