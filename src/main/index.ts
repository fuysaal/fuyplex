// Fuyplex.exe runs either as the app or, started through UAC with BROKER_SWITCH, as the
// hidden helper of an administrator tab. The helper never loads the app: no window, no
// profile, no settings.
import { BROKER_SWITCH } from './sessions/elevatedPty'

if (process.argv.includes(BROKER_SWITCH)) void import('./brokerMain').then((m) => m.startBroker())
else void import('./app')
