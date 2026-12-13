# Security Policy

## Supported Versions

Security fixes are provided for the latest release on the `1.x` line.

| Version | Supported |
| --- | --- |
| `1.x` | Yes |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

Instead, report vulnerabilities privately through GitHub's Private Vulnerability Reporting:

- https://github.com/Takuma-kaho/1letterbox/security/advisories/new

### What to Include

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal proof of concept.
- The version or commit SHA affected.

### What Never to Include

- **Never** include real emails, verification codes, passwords, OAuth tokens, API keys, webhook URLs, or personal account data in a report. Use synthetic test data only.

## Scope & Self-Hosted Responsibility

1LetterBox is a self-hosted application that runs inside each owner's own Cloudflare account. We maintain and fix vulnerabilities in the published codebase and dependencies. Securing your Cloudflare account, GitHub account, Google Cloud OAuth configuration, secrets, and applying updates remain the responsibility of the deployment owner.
