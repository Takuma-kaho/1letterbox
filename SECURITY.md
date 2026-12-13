# Security policy

## Report a vulnerability privately

Use [GitHub private vulnerability reporting](https://github.com/Takuma-kaho/1letterbox/security/advisories/new) in the official 1LetterBox repository. Sign in to GitHub and select **Security → Report a vulnerability**. Do not post vulnerability details in issues, pull requests, discussions, or public logs.

If the form is unavailable, check that you are signed in and viewing the official repository. You can ask the maintainers to enable private reporting in an issue **without including any vulnerability details**. Wait for a private channel before sharing your findings.

Please include:

- The affected version from **Settings → General** or the commit SHA.
- What happened, what you expected and who could be affected.
- Minimal steps to reproduce with synthetic data, including any relevant permission settings.

Never include real messages, mailbox exports, verification codes, private addresses, passwords, cookies, API keys, OAuth tokens, webhook URLs or other secrets. Remove identifying information from screenshots and logs.

## Supported versions

Security fixes target the latest stable release. For the 2.x series, use the latest published 2.x release. If you run 1.x, follow the [one-time upgrade instructions](./README.md#from-v1-once) when moving to 2.x. See the [official releases](https://github.com/Takuma-kaho/1letterbox/releases) for available versions and migration notes.

## Self-hosted installations

We maintain the published code and its dependencies. You manage your Cloudflare and GitHub accounts, optional Google Cloud project, devices, connected agents, and updates. Enable two-factor authentication, review agent permissions and keep secrets out of Git.

- **Unexpected agent activity.** Pause the agent, review **Settings → Activity**, and disconnect it if its credentials may have leaked. Review read access again when connecting Gmail or registering an agent.
- **Exposed forwarding address.** Re-issue it under **Settings → Mail connections** and replace the forwarding destination in Gmail.
- **Exposed update key or Google authorization.** Revoke the affected credential at GitHub or Google. Check workflow runs or account activity before reconnecting. Removing a saved key from the app alone does not revoke it at the provider.
- **Exports and recovery.** Keep exports private. Original messages can contain codes and other sensitive information. Protect the encryption key separately. Changing it without migrating the encrypted data can make that data unreadable.
