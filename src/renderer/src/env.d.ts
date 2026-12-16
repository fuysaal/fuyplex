/// <reference types="vite/client" />
import type { FuyplexApi } from '../../shared/ipc'

declare global {
  interface Window {
    fuyplex: FuyplexApi
  }
}
