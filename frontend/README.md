# Smart Bin · Rice Vendo — Frontend

Next.js kiosk terminal and admin dashboard. The backend is a separate app; see `backend/README.md`.

## Clone and Setup

Clone the repository and open it in VS Code:

```bash
git clone <url>
cd Smart_Trash_Bin
code .
```

Then install and run the frontend:

```bash
cd frontend
npm install
npm run dev
```

Wait for the dependencies to install, then open [http://localhost:3000](http://localhost:3000)
in your browser.

## Local HTTPS for phone cameras (LAN development only)

Mobile browsers only expose the camera on a trusted secure context. `http://<laptop-ip>:3000` is not trusted, so the scanner and kiosk camera stay unavailable. The repo includes a local development CA, a bundled `mkcert.exe`, and scripts that create a certificate for the laptop's current IP addresses.

This is only needed for laptop-only LAN development. On Vercel the app is served over
trusted HTTPS, so the phone camera works without installing anything.

The laptop does not need internet access. Each phone needs the development CA installed once.

### Start the servers

Use two terminals from `frontend/`:

```bash
npm run ca          # certificate setup page on http://<laptop-ip>:3001
npm run dev:https   # Next.js on https://<laptop-ip>:3000
```

Start the backend as usual from `backend/`.

`npm run dev:https` regenerates `certificates/dev.pem` and `certificates/dev-key.pem` for `localhost`, all current LAN IPv4 addresses, the Windows hostname, and `::1`. No manual certificate editing is needed when the hotspot IP changes.

### Install the CA on a phone

1. Connect the phone and laptop to the same Wi-Fi network or phone hotspot.
2. Open `http://<laptop-ip>:3001` on the phone.
3. Install the certificate:
   - **Android:** download the `.crt`, then Settings → Security → Encryption and credentials → Install a certificate → CA certificate. Choose the downloaded file.
   - **iPhone/iPad:** download the profile, then Settings → General → VPN and Device Management → install it. Then open Settings → General → About → Certificate Trust Settings and enable full trust for **Smart Bin Local Dev CA**.
4. Open `https://<laptop-ip>:3000/kiosk` or `https://<laptop-ip>:3000/scanner` and allow camera access.

The setup page lists the exact addresses to use. If the phone still blocks the certificate, confirm the CA is installed with full trust and that the URL uses `https`, not `http`.

### Notes

- `npm run dev` still serves plain HTTP. It is fine for laptop-only work on `localhost`; use `npm run dev:https` for any phone testing over the LAN.
- The CA is valid for 10 years. Reinstalling it is only needed on a new phone or after removing the profile.
- `certificates/dev-ca/rootCA.pem` and `certificates/dev-ca/rootCA-key.pem` are intentionally committed so another laptop can sign the same CA. They are development-only. Keep this repository private and never reuse this CA outside the prototype.
- Generated leaf certificates (`dev.pem`, `dev-key.pem`) remain ignored.
- To revert this setup, stop both servers and run `node backups/2026-12-06-pre-local-https/restore.mjs --yes` from the repository root.

## About This Project

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

Create a second Vercel project with **Root Directory** `frontend/`.

- Set `BACKEND_URL` to the deployed backend origin (for example
  `https://smart-bin-api.vercel.app`). `next.config.ts` rewrites `/api/:path*`
  to it, so browsers and the secure-context camera calls stay same-origin.
- Do not set `NEXT_PUBLIC_API_URL` in production; the client uses relative
  `/api` paths.
- `scripts/copy-ort.mjs` runs on `postinstall` and before `dev`/`build` to copy
  the `onnxruntime-web` WASM assets into `public/ort/` (gitignored). The model
  lives at `public/models/waste_yolov8n.onnx`.
- Image classification runs in the phone browser. The scanner only posts the
  classified result to `/api/kiosk/deposit`; no camera frames are uploaded.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
