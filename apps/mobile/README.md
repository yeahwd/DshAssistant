---
description: "Connect the native clients and the WeChat Mini Program to a workplace worker using a trusted HTTPS origin."
---

# Mobile workplace clients

English | [中文](README.zh.md)

## Summary

The iOS and Android apps submit reviewed text attachments to a remote workplace worker, open task results and share the report using the system share sheet. The WeChat Mini Program opens authorized tasks and team files and can stop a remote task after confirmation.

## Table of Contents

- [Connect an app](#connect)
- [iOS](#ios)
- [Android](#android)
- [WeChat Mini Program](#wechat)
- [Deployment and recovery](#recovery)

<a id="connect"></a>
## Connect an app

Use the [worker's HTTPS entry](../../packages/bundle/workplace-worker/README.md#mobile-web) with a certificate the device trusts. Enter the workplace origin, member name and access key. Only the resulting session is saved, using iOS Keychain or Android Keystore-backed encryption. The origin is bound to that session. Reopen the app to recheck access after a network interruption.

Select a UTF-8 text or Markdown file, check the task title and attachment, and confirm submission. Open the completed task to share its report. Anyone you share a file with may retain a copy. A task link such as `dsh-workplace://task/<uuid>` selects a task on the saved workplace after an access check. Device notifications contain a task identifier. Provider configuration and result recovery are described in [native notifications](../../packages/workflow/cloud-execution/README.md#native-notifications).

<a id="ios"></a>
## iOS

Open `ios/Workplace.xcodeproj` with Xcode and the iOS SDK. Select the Workplace scheme, an iOS 17 or newer target, your team and a provisioned bundle identifier. For notifications enable Push Notifications for that identifier and match the worker's APNs topic and environment. Install on an assigned device for development. App Store distribution requires a distribution identity, release provisioning and the matching App Store Connect record.

<a id="android"></a>
## Android

Use JDK 17, Android SDK 35 and the included Gradle wrapper in `android/`. Run `./gradlew :app:assembleDebug` for a development APK. The minimum Android API is 26. To enable notifications, add the Firebase client configuration for the application's package as `app/google-services.json`, configure FCM on the worker and allow notifications on the device. Use a deployment-owned signing key and the corresponding Play Console application for release distribution.

<a id="wechat"></a>
## WeChat Mini Program

Import the `wechat/` directory into WeChat Developer Tools. Replace the guest AppID in `project.config.json` with the authorized application's AppID, register the trusted HTTPS request domain in the WeChat console and set the same origin in `deployment.js`. The AppSecret belongs on the worker. Set the worker's private `wechat` settings to its `appId`, an absolute `secretFile` containing the AppSecret, and a `bindings` list. Each entry associates an OpenID for this AppID with one exact workplace `org` and `user`.

Sign in with the bound workplace account. The worker verifies the temporary code from WeChat and checks its OpenID against the configured member. The mini app holds the resulting session in memory. Select a completed task to read its result or a shared document to read its current version. Stopping a running mobile task displays the account, task and filename for confirmation.

<a id="recovery"></a>
## Deployment and recovery

Stop new mobile requests at the HTTPS entry before changing bindings, device credentials or worker settings. Retain the workplace database, private objects and original task identifiers. Revoke the affected workplace account or session, rotate any compromised provider credentials, and restart with the operator's verified account and storage configuration. Before resubmitting an interrupted operation, read its history. Verify access as an authorized member and confirm that the revoked session cannot read the result before reopening the entry.
