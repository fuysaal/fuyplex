# SSH server for the terminal file-transfer E2E (rz/sz and trz/tsz). Built and removed
# by tests/e2e/transfer.spec.ts; the password is only for this throw-away container.
FROM debian:stable-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server sudo tmux lrzsz python3 python3-pip \
 && (apt-get install -y --no-install-recommends trzsz || pip3 install --break-system-packages trzsz-svr) \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/sshd \
 && useradd -m -s /bin/bash tester \
 && echo 'tester:pa55-transfer' | chpasswd \
 && sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config
CMD ["/usr/sbin/sshd", "-D", "-e"]
