# LifeLIGHT Remote for Windows

Run the Windows x64 setup, then open **LifeLIGHT Remote** from Start. **Try demo** works offline with a simulated show. For live control, connect the remote PC and the primary lighting host to the same reachable network and enable the host's HTTPS LAN listener.

At the desk, unlock administration, open **Paired Android devices** and choose **Pair Android device**. On the remote PC, open an image of the QR and copy the entire code, including its white border, with **Win + Shift + S**. Choose **Pair at the desk**, enter a recognizable device name and choose **Pair from clipboard**. The QR expires after two minutes and can only be used once. Remove the device from the same host panel to revoke access.

The window uses the standard Windows frame and adapts to its available width and height. Touch **Add to selection** or Ctrl-click fixture pins to select several. Use the group or individual picker when pins are close together. Stage footprints are read-only. Fixture and scene configuration stays on the host. Desk certificates are verified against the pairing QR and approvals are stored with Windows credential encryption.

## Build

From this directory, use Node.js and run `npm ci` then `npm run build:windows`. Linux cross-builds require a compatible Wine toolchain. The per-user NSIS installer is generated under `../dist/remote`. The pilot installer is unsigned.
