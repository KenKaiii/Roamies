# D.O.O.M Mobile (Android)

This is a new, standalone Android application foundation. It lives under `mobile/` and does not replace or modify the existing desktop application under `showcase/tauri/`.

## Current foundation

- Native Android app using Kotlin and Jetpack Compose.
- Standalone operation; no desktop connection or account sync is required.
- Initial chat transport for OpenAI-compatible HTTPS endpoints.
- Provider credentials encrypted at rest using an Android Keystore AES-GCM key.
- Android 8.0 (API 26) minimum target.

## Build

1. Install Android Studio and its Android SDK (API 35).
2. Open `mobile/android` in Android Studio.
3. Allow Gradle sync to complete.
4. Select the `app` run configuration and run on an Android device or emulator.

A Gradle wrapper is not committed yet. Android Studio can import the Gradle project using its installed Gradle support; add a wrapper once the team's Gradle distribution/version is fixed.

## Configure a model

Open Settings and enter:
- API URL, e.g. `https://api.openai.com/v1` or an OpenAI-compatible provider URL.
- Exact model ID supported by that provider.
- Your API key.

The first version uses the standard `POST /chat/completions` request format. It is a transport foundation, not yet the complete desktop agent runtime.

## Parity roadmap

1. Port the existing agent conversation and provider abstractions into a mobile-compatible runtime; do not bundle the desktop Node sidecar unchanged.
2. Implement structured tool execution with Android-specific capability adapters and explicit user approval.
3. Add local conversation history and long-term memory with export/delete controls.
4. Add voice input/output and foreground-service lifecycle handling.
5. Add Android screen capture through MediaProjection consent and app interaction through an explicitly enabled AccessibilityService.
6. Port reminders, scheduled jobs, skills and MCP integrations where their dependencies can run on Android.
7. Add automated tests, privacy review, accessibility review and signed APK/AAB release workflows.

## Platform boundaries

Android cannot offer unrestricted desktop control. Screen capture requires user consent; accessibility automation requires the user to enable the service and must follow Google Play policies; background microphone use is restricted. Desktop-only cursor overlays, global hotkeys, native window enumeration and shell operations need Android equivalents or must remain desktop-only.

## Preservation guarantee

All new mobile code is isolated in `mobile/`. No existing desktop source, build script, Tauri configuration, updater configuration or desktop release workflow is changed by this foundation.
