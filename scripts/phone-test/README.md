# Phone test

A throwaway page that checks on a real phone what [the plan for the phone app](../../docs/design/mobile-app.md) counts on. It is not part of GleamSuite, has no access to its files, and can be deleted once the plan's stage 0 is done.

## Start it

On a computer that has Node 22 or later and is in your Tailscale network:

```bash
cd scripts/phone-test
npm ci
npm start
```

In a second terminal, give it an `https://` address that only your own Tailscale network can open:

```bash
tailscale serve --bg --https=8443 8787
```

It prints the address, such as `https://my-mac.tail1234.ts.net:8443`. If it says HTTPS is not enabled, it also gives the link to switch it on. On a Mac with the app from the App Store, the command is `/Applications/Tailscale.app/Contents/MacOS/Tailscale`.

Keep the computer awake during the test. Certificates are listed publicly, so the computer's Tailscale name becomes visible to others; the page itself does not.

## On the phone

1. Connect Tailscale and open the address, in Safari on an iPhone or Chrome on Android.
2. Follow step 1 on the page to put it on the home screen, and open it from there.
3. Go through the other steps, then tap **Copy results**.

The results are also shown in the first terminal and kept in `data/data.json`.

## Clean up

```bash
tailscale serve --https=8443 off
```

Then stop the first terminal with Ctrl+C, delete the `data` folder, and remove the app and its passkey from the phone.
