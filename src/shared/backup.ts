/** Import / export: what the renderer sees of a backup file and of an import. */

export const BACKUP_SECTIONS = [
  'hosts',
  'settings',
  'keybindings',
  'snippets',
  'workspaces',
  'knownHosts'
] as const
export type BackupSection = (typeof BACKUP_SECTIONS)[number]

export const SECTION_LABELS: Record<BackupSection, string> = {
  hosts: 'Hosts and groups',
  settings: 'Settings',
  keybindings: 'Keyboard shortcuts',
  snippets: 'Snippets',
  workspaces: 'Workspaces',
  knownHosts: 'Trusted server keys'
}

export const isSection = (v: unknown): v is BackupSection =>
  BACKUP_SECTIONS.includes(v as BackupSection)

/** Where an import comes from. */
export type ImportSource = 'file' | 'sshConfig' | 'putty' | 'sync' | 'cloud'

export type CloudProvider = 'aws' | 'azure' | 'gcp' | 'digitalocean' | 'hetzner'
export const CLOUD_PROVIDERS: readonly CloudProvider[] = [
  'aws',
  'azure',
  'gcp',
  'digitalocean',
  'hetzner'
]

/** Import from a cloud account: region (AWS) and profile / subscription / project / context. */
export interface CloudRequest {
  provider: CloudProvider
  region?: string | null
  profile?: string | null
}

/** File Fuyplex keeps in the sync folder (OneDrive, Dropbox, Syncthing, a USB stick…). */
export const SYNC_FILE = 'Fuyplex-sync.fuyplex'

/** The sync folder and its file as seen from this PC. */
export interface SyncInfo {
  /** null = no sync folder chosen. */
  folder: string | null
  /** ISO time the file in the folder was last written, null when there is none. */
  modified: string | null
  /** ISO time this PC last wrote or loaded it. */
  lastSync: string | null
  /** The file changed after this PC last wrote or loaded it (another device saved it). */
  newerElsewhere: boolean
}

export type ExportFormat = 'fuyplex' | 'sshConfig' | 'csv' | 'putty' | 'ansible' | 'windowsTerminal'
export const EXPORT_FORMATS: readonly ExportFormat[] = [
  'fuyplex',
  'sshConfig',
  'csv',
  'putty',
  'ansible',
  'windowsTerminal'
]

export interface ExportRequest {
  format: ExportFormat
  /** Fuyplex format only. */
  sections: BackupSection[]
  /** Fuyplex format only: null leaves saved passwords out. */
  passphrase: string | null
  /** Fuyplex format only: write to the sync folder instead of asking where. */
  toSync?: boolean
}

export interface ImportPreview {
  token: string
  /** "Fuyplex backup", "OpenSSH config", "PuTTY", "MobaXterm", "CSV". */
  kind: string
  /** ISO time the backup was made (Fuyplex backups). */
  created: string | null
  /** Saved passwords are in the file, sealed with a passphrase. */
  hasSecrets: boolean
  counts: Partial<Record<BackupSection, number>>
  /** Hosts already saved here (same protocol, address, port and user). */
  duplicates: number
  /** Hosts naming a password-manager entry (kept only when the user says so). */
  vaultRefs: number
  warnings: string[]
}

export interface ImportRequest {
  token: string
  sections: BackupSection[]
  /** A host, snippet or workspace that already exists: overwrite or leave it. */
  duplicates: 'update' | 'skip'
  passphrase: string | null
  /**
   * Keep the hosts' password-manager entries: only for the user's own backup, since on
   * connect the entry's password goes to the file's server. Always on from the sync folder.
   */
  keepVault?: boolean
}

export interface ImportResult {
  added: number
  updated: number
  skipped: number
  /** Folder holding the files as they were before the import. */
  backupDir: string
  warnings: string[]
  settingsChanged: boolean
  keybindingsChanged: boolean
}
