import { runCli } from './client'
void runCli(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  () => {
    process.exitCode = 125
  }
)
