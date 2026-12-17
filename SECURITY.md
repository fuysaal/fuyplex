# Security policy

Fuyplex connects to remote systems and stores credentials, so security reports are taken seriously.

## Supported versions

Only the [latest release](https://github.com/fuysaal/fuyplex/releases/latest) receives security fixes. Please check that a problem still happens on the latest version before reporting it.

## Reporting a vulnerability

Please do **not** report security vulnerabilities through public issues, discussions or pull requests.

Report them privately instead: open the repository's **Security** tab and choose **Report a vulnerability**. Only the maintainer can see the report.

Please include:

- the Fuyplex version and your operating system;
- what the problem is and what an attacker could do with it;
- steps to reproduce it, or a proof of concept;
- any idea you have for a fix.

You will get a reply in the report thread. Once a fix is released, the report can be published as a security advisory, with credit to you if you wish.

## Scope

In scope: the Fuyplex application and the code in this repository, for example how it stores and handles passwords and keys, verifies host keys, or runs commands.

Out of scope: problems in third-party servers or tools that Fuyplex connects to (OpenSSH, password managers, cloud CLIs), and the warning that unsigned builds show on first launch.
