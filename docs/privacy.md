# Cavil Loop privacy policy

> **English** · [中文](privacy.zh.md)

This policy covers the Cavil Loop client app on every device (iPhone, iPad, Mac, Windows) and how it is distributed (App Store, TestFlight, GitHub Releases). **The app collects no data.** It has no account of its own, no analytics, no advertising and no tracking, and it sends nothing to the people who make it.

## What the app talks to

The app talks to GitHub only, with the GitHub account you sign in with. It reads and changes the issues, pull requests and Projects you add, as you ask it to; what GitHub does with that is covered by [GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

<details><summary>Details: the GitHub addresses, and the one exception on desktop</summary>

- Syncing and changes go to `api.github.com` and `github.com`. Pictures come from GitHub's own addresses as well: avatars, images in discussions (GitHub's attachment addresses and image proxy) and repository files.
- On a Mac or a Windows PC the app checks GitHub Releases for a new version of itself. On iPhone and iPad updates come from the App Store or TestFlight instead.
- On a Mac or a Windows PC you can choose to connect the app to your own machines over your own Tailscale network ("remote daemon"). Nothing is sent to any machine before you open that window; no GitHub credential is ever sent to one. This is not on iPhone or iPad.
- Links you tap in a discussion open in the system browser (on iPhone and iPad: the system's browser page inside the app). The app itself does not visit them.

</details>

## What stays on your device

The sign-in credential is kept in the system's credential store (the keychain on iPhone, iPad and Mac; Windows Credential Manager on Windows). The last synced issues and your view settings are kept in the app's own folder, so they can be read offline. Signing out removes the credential and that cache; deleting the app removes the rest.

<details><summary>Details: notifications and the icon number</summary>

Notifications ("waiting on me") and the number on the app's icon are worked out on the device from what it synced from GitHub. No notification service is involved and nothing about them leaves the device.

</details>

## Children

The app is a tool for people who work on GitHub, which requires its users to be at least 13 years old. It is not directed at children.

## Changes and contact

Changes to this policy are made in this file; its history is on GitHub. Questions: open an issue in [GigleAI/cavil-loop](https://github.com/GigleAI/cavil-loop/issues).
