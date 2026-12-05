# LifeLIGHT Remote for Windows

Run the Windows x64 setup, then open **LifeLIGHT Remote** from Start. **Try demo** works offline with a simulated show. For live control, connect the remote PC and the primary lighting host to the same reachable network and enable the host's HTTPS LAN listener.

At the desk, unlock administration, open **Paired Android devices** and choose **Pair Android device**. On the remote PC, open an image of the QR and copy the entire code, including its white border, with **Win + Shift + S**. Choose **Pair at the desk**, enter a recognizable device name and choose **Pair from clipboard**. The QR expires after two minutes and can only be used once. Remove the device from the same host panel to revoke access.

The window uses the standard Windows frame and adapts to its available width and height. Touch **Add to selection** or Ctrl-click fixture pins to select several. Use the group or individual picker when pins are close together. Stage footprints are read-only. Fixture and scene configuration stays on the host. Desk certificates are verified against the pairing QR and approvals are stored with Windows credential encryption.

## Build

From this directory, use Node.js and run `npm ci` then `npm run build:windows`. Linux cross-builds require a compatible Wine toolchain. The per-user NSIS installer is generated under `../dist/remote`. The pilot installer is unsigned.

## Live control

The remote opens in Monitor Mode. Press **Go Live** to obtain a host grant. Press **Monitor Mode** to give up live access. The grant renews around every five seconds and expires after 15 seconds. It is held in memory and discarded on interruption or host change. If the active desk changes, the remote can try certificate-pinned peers advertised by the paired host. Their access depends on the host's approval sync and failover configuration. Press **Go Live** again after reconnecting. **Try demo** stays offline.

## Verification and release

- Run `npm test` for protocol and stored-pairing tests.
- On Linux with OpenSSL, use `LIFELIGHT_HOST_CHECKOUT=/path/to/Lighting npm test` to run the remote against the maintained host over loopback HTTPS. The reference host revision is `518435bd368672e58802f82a2d2f7c791780dd25`. The test uses simulated lighting output.
- Build from `windows-remote-source` using Node 24 and the lockfile. The Windows Remote workflow builds installers for branch pushes and publishes an unsigned prerelease when a matching `windows-remote-vX.Y.Z` tag is pushed. Update `RELEASE-NOTES.md` and make the version and lockfile agree before tagging.
- For the installer-branch ZIP fallback, run `node scripts/package-download.mjs <installer.exe> <new directory>` and publish that folder to a standalone `windows-remote-vX.Y.Z` download branch. Recombine its parts and compare the SHA-256 against the original before distributing the GitHub ZIP link.
- For a Windows upgrade check, install 0.1.1, pair with a test desk, exit the remote, and install the newer setup under the same Windows account. Verify the installed version, existing pairing and Monitor Mode, then try Go Live and return to Monitor Mode. Actual Windows credential storage and the physical Windows clipboard require a Windows test.
