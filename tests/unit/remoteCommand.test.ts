import { describe, expect, it } from 'vitest'
import { reopens } from '../../src/renderer/src/remoteCommand'

describe('reopens', () => {
  it('knows the commands that open a shell somewhere else', () => {
    for (const c of [
      'docker exec -it web bash',
      'docker.exe exec -i -t web /bin/sh',
      '"C:\\Program Files\\Docker\\docker.exe" exec -it web sh',
      'docker exec -itu root -w "/srv/my app" -e A=b web bash -l',
      'docker --context prod container exec --user=root -it web zsh',
      'docker compose -f dev.yml exec api sh',
      'docker-compose exec api bash',
      'sudo podman exec -it web ash',
      'winpty docker exec -it web bash',
      'kubectl exec -it pod-1 -- sh',
      'kubectl -n shop exec -it deploy/api -c app -- /bin/bash',
      'ssh me@srv',
      'ssh -p 2222 -i C:\\keys\\id me@srv',
      'ssh -p2222 srv',
      'ssh srv -p 2222',
      'ssh -vA -L 8080:localhost:80 srv',
      'ssh -J me@jump:22 srv',
      'ssh -o StrictHostKeyChecking=no -oPort=2222 -o "ConnectTimeout 5" srv',
      'wsl',
      'wsl -d Ubuntu',
      'wsl.exe --distribution Ubuntu --user me ~'
    ])
      expect(reopens(`  ${c} `), c).toBe(c)
  })

  it('never runs again what does work, or what it does not understand', () => {
    for (const c of [
      '',
      'ls',
      'bash',
      'docker ps',
      'docker run -it alpine sh',
      'docker start -ai web',
      'docker exec web',
      'docker exec -it',
      'docker exec -it web rm -rf /data',
      'docker exec -it web bash -c "rm -rf /data"',
      'docker exec -it web sh script.sh',
      'docker exec -d web sh',
      'docker exec -it --new-option web sh',
      'docker exec -it web sh; reboot',
      'docker exec -it $(docker ps -q) sh',
      'docker exec -it $c sh',
      'docker exec -it web sh && rm x',
      'docker exec -it "web sh',
      'docker exec -it web sh\rreboot',
      'kubectl exec pod-1 -- reboot',
      'kubectl exec -it pod-1',
      'kubectl delete pod x',
      'ssh',
      'ssh srv reboot',
      'ssh -i\u00a0 -oProxyCommand=demo srv',
      '\u2003ssh srv',
      'ssh -p',
      'ssh -o RemoteCommand=reboot srv',
      'ssh -o "ProxyCommand=calc" srv',
      'ssh -oproxycommand=calc srv',
      'ssh -vo "ProxyCommand calc" srv',
      'ssh srv -o " ProxyCommand=calc"',
      'ssh -o PermitLocalCommand=yes -o LocalCommand=calc srv',
      'ssh -o KnownHostsCommand=calc srv',
      'ssh -o PKCS11Provider=evil.dll srv',
      'ssh -o SecurityKeyProvider=evil.dll srv',
      'ssh -o Include=evil srv',
      'ssh -o',
      'ssh -F evil srv',
      'ssh -Fevil srv',
      'ssh -I evil.dll srv',
      'ssh -E out.txt srv',
      'ssh -i \\\\evil\\share\\id srv',
      'ssh -i//evil/share/id srv',
      'ssh -i /""/evil/share/id srv',
      'kubectl --kubeconfig /""/evil/s/k exec -it p -- sh',
      'ssh -o "User=a ProxyCommand=calc" srv',
      'ssh -J "a -oProxyCommand=calc" srv',
      'ssh -J -oProxyCommand=calc srv',
      'ssh -o ProxyJump=-oProxyCommand=calc srv',
      '"\\\\evil\\share\\docker.exe" exec -it web sh',
      'docker -H tcp://evil:2375 exec -it web sh',
      'ssh -N -L 1:b:2 srv',
      'ssh -f srv',
      'ssh srv > out.txt',
      'wsl ls',
      'wsl --shutdown',
      'wsl --unregister Ubuntu',
      'wsl -d Ubuntu -e reboot',
      'echo docker exec -it web sh'
    ])
      expect(reopens(c), c).toBeNull()
  })

  it('leaves alone what shells split into words differently', () => {
    for (const c of [
      // cmd: ' is an ordinary character
      "ssh -i 'k -oProxyCommand=calc srv z' h",
      "docker exec -it 'web' sh",
      // \\" is a quote for the program, \\' and \\- for bash
      'ssh -i \\"a -oProxyCommand=calc srv \\"b',
      "ssh -i \\' -oProxyCommand=calc srv \\' h",
      'ssh -J \\-oProxyCommand=calc srv',
      'ssh -i "a\\" -oProxyCommand=calc srv "b" h',
      // PowerShell: a word ends after a quote, a comma makes two, “ is a quote
      'ssh -i "k"-oProxyCommand=calc srv',
      'ssh -i "a"" b" srv',
      'ssh -i k,-oProxyCommand=calc srv',
      'ssh -i \u201ck -oProxyCommand=calc\u201d srv',
      'ssh @evil srv',
      // cmd: ^ disappears, %X% is replaced
      'ssh -J ^-oProxyCommand=calc srv',
      'ssh -i %X% srv'
    ])
      expect(reopens(c), c).toBeNull()
  })
})
