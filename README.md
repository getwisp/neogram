<p align="center">
  <img src="public/favicon.svg" width="96" height="96" alt="Neogram icon: a white speech bubble with an N on a blue circle" />
</p>

# Neogram

A [Matrix](https://matrix.org) client for the web, Android and iOS, with a look and feel inspired by
Telegram.

Neogram runs in the browser. It can start in **Demo Mode**, with sample chats and no account, or you can
sign in to any Matrix homeserver. The same code is also packaged as an Android and an iOS app, which
always start at the sign-in form.

## Features

- End-to-end encryption, recovery key and device verification
- Replies, edits, reactions, threads and pinned messages
- Photo albums, videos, video notes, voice and audio, documents
- Videos in unencrypted rooms start playing while they load, and can be seeked at once
- Polls, live location, link previews
- Stickers, custom emoji and GIFs, including an import for Telegram sticker packs
- Spaces shown as chat folders, join requests, room upgrades
- Search inside chats and in the Matrix directory
- A phone layout: long press for menus, swipe actions on chats (read, pin, archive, mute), back gesture,
  safe areas around the notch
- In the Android app: share photos, videos, files and links from other apps into a chat

## Getting started

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm ci        # install the exact dependencies from package-lock.json
npm run dev   # start the dev server, then open the address it prints
```

The app opens in Demo Mode. Use the sign-in option to connect to a real homeserver.

## Scripts

| Command                | What it does                                                  |
| ---------------------- | ------------------------------------------------------------- |
| `npm run dev`          | Starts the dev server with live reload                        |
| `npm run build`        | Type-checks and builds into `dist/`                           |
| `npm run preview`      | Serves the built app from `dist/`                             |
| `npm run lint`         | Checks the code with ESLint                                   |
| `npm test`             | Runs the tests once                                           |
| `npm run test:watch`   | Runs the tests on every change                                |
| `npm run typecheck`    | Type-checks without building                                  |
| `npm run android:sync` | Builds the app without Demo Mode and copies it into `android/` |
| `npm run ios:sync`     | Builds the app without Demo Mode and copies it into `ios/`     |

`VITE_DEMO_ONLY=true npm run build` builds a Demo-Mode-only version with no sign-in. That is the
version published to GitHub Pages.

## Media

Photos, videos, voice messages and files go through the homeserver's media endpoints, behind the
account's access token, and are kept in a cache on the device (`src/services/mediaCache.ts`), so a
picture is fetched once even when the chat is opened again. Downloads show how much has arrived
(`src/services/mediaProgress.ts`), and the cache has a size limit that Settings can lower.

What the app can do with a file depends on whether it is **encrypted**:

- An encrypted file — every file in an encrypted room — can only be read once all of it has arrived.
  The app downloads it, decrypts it in memory and hands the player a `blob:` address. That is why the
  full-screen viewer shows a ring and "12.4 MB of 48.0 MB" before an encrypted video starts, and why
  seeking in one only works after it has downloaded.
- A file that is not encrypted is playable where it lies. The full-screen video viewer points the
  player at the homeserver's own address (`streamableMediaUrls()` in `src/services/matrixMedia.ts`),
  so the browser starts on the first bytes and seeks by asking for ranges. The token travels in the
  query string because a `<video>` element cannot send a header, and it stays inside the app's web
  view. If a homeserver will not take that address, the viewer falls back to downloading, so an older
  server behaves as it always did.

Images, thumbnails, documents and audio take the download path either way: they are small enough that
streaming would only add work.

## Android app

The app in `android/` is a [Capacitor](https://capacitorjs.com) project: a thin Android shell around
the web app, which runs in the phone's system WebView. It needs Android 8.0 or newer and an up-to-date
WebView. There is no Demo Mode in it.

To build a debug APK you need, besides Node.js:

- JDK 21, for example [Eclipse Temurin](https://adoptium.net)
- The Android SDK command-line tools (Android Studio is not needed), with
  `sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;37.0.0"`
- `ANDROID_HOME` pointing at the SDK

```sh
npm run android:sync          # build the web app and copy it into android/
cd android
./gradlew assembleDebug       # on Windows: .\gradlew.bat assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Run `npm run android:sync`
again after every change in `src/`, the APK only contains the app as it was when it was built.

Every pull request and every push to `main` builds the same APK in CI, as
`neogram-android-debug.apk` under the workflow run's **Artifacts**. There is also a nightly build from
the latest `main`: its APK is on the runs of the **Nightly** workflow under **Actions**, named
`neogram-nightly-<date>-<commit>.apk`. GitHub Releases is left for versioned releases. Both downloads
are the APK itself, not a zip.

## iOS app

The app in `ios/` is the same kind of Capacitor shell for iPhone and iPad, running the web app in
WebKit. It needs iOS 16 or newer. Building it needs a Mac with Xcode, so GitHub does it instead: the
**iOS app** workflow (`.github/workflows/ios.yml`) builds an unsigned `Neogram.ipa` for every pull
request into `main` and every push to `main` that changes the app, and keeps it for 14 days under the
run's **Artifacts**. Any other branch can be built by hand with **Run workflow** on that workflow's page
under **Actions**. The **Nightly** workflow builds one from the latest `main` as well, named
`neogram-nightly-<date>-<commit>.ipa`. The download is the `.ipa` itself, not a zip.

An unsigned app cannot be installed as it is. A sideloading tool such as
[AltStore](https://altstore.io) (the classic version, with AltServer on a Mac or PC) signs it with your
own Apple ID and installs it. With a free Apple ID the app runs for 7 days and AltStore refreshes it while
AltServer is reachable on the same network.

On a Mac with Xcode you can also build it yourself:

```sh
npm run ios:sync              # build the web app and copy it into ios/
open ios/App/App.xcodeproj    # then pick a device and press Run
```

## Project structure

```
src/
  components/  UI: chat list, messages, composer, dialogs
  services/    Matrix connection (matrixJsSdkAdapter.ts), Demo Mode (mockMatrixAdapter.ts)
  store/       App state (useChatStore.ts)
  hooks/       Shared React hooks
  utils/       Helpers: formatting, search, grouping, emoji
  styles/      Global styles and design tokens
  types/       Matrix types used across the app
android/       Capacitor project for the Android app
ios/           Capacitor project for the iOS app
public/        Files served as they are, such as the icon
```

The UI talks to Matrix only through the interface in `src/services/matrixAdapter.ts`. Demo Mode and
live mode are two implementations of it.

## Known issues and limitations

**Android and iOS apps**

- Live location is only sent while the app is open on screen, not from the background.
- Importing a Telegram sticker pack by link is not available (see below).
- The iOS app is not signed and not in the App Store; it is installed by sideloading (see above).
- The iOS app does not appear in the share sheet yet: that needs a Share Extension, which is still to
  come. The Android app does.

**Everywhere**

- Importing a Telegram sticker pack by link needs the proxy that `npm run dev` and `npm run preview`
  provide for Telegram's API. A hosted build has no such proxy; importing from image files still works.
- Resetting the encryption identity works with the account password, or with approval on the account
  page (as on matrix.org). Homeservers that want it confirmed through single sign-on instead are not
  supported yet; reset the identity in another client such as Element there.
- An encrypted video is downloaded (and decrypted) as a whole before it plays, since encrypted media
  cannot be played in parts; the full-screen viewer shows how much of it has arrived meanwhile. One
  that needs no decryption plays from the homeserver as the browser streams it.
- In a browser the access token is kept in `localStorage`, which any script on the page could read. The
  Android and iOS apps keep it in the Keychain (iOS) or encrypted with a Keystore key (Android), on that
  device only and outside backups.
- On touch screens text in messages cannot be selected; use **Copy Text** in the long-press menu.

**Not planned for now**

Left out on purpose rather than waiting to be built, so nobody holds their breath:

- **Notifications.** The apps only see messages while they are open, and that stays so for now. On iOS
  push needs a paid Apple developer account; on Android it would mean Google's push service or a server
  to run alongside. The way to be reachable in the meantime is to sign the same account into a client
  that has notifications — [Element X](https://element.io/labs/element-x) is the one meant for phones —
  and keep Neogram for writing. Nothing is lost: Neogram syncs when it opens and shows what arrived
  while it was closed.
- **Single sign-on inside the apps.** The homeserver sends the browser back to an address the app
  cannot receive; fixing it means an in-app browser session (`ASWebAuthenticationSession`) and a
  callback into the web view. Password and access-token sign-in work in the apps, and SSO works in the
  browser. This is the one of the three most likely to happen later.
- **Voice and video calls.** The call button only shows a notice. A call means WebRTC inside the web
  view and the media stack behind it, which is a project of its own rather than a missing button.

## Contributing

1. Fork the repository and clone your fork.
2. Create a branch, for example `fix/short-description` or `feat/short-description`.
3. Before you push, make sure these pass: `npm run lint`, `npm test`, `npm run build`.
4. Open a pull request into `main`. CI runs the same checks.

## License

No license has been chosen yet. Publishing the Android app on F-Droid needs an open-source license.
