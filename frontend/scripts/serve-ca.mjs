import { randomUUID, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const frontendRoot = resolve(here, '..');
const caDir = join(frontendRoot, 'certificates', 'dev-ca');
const caPemPath = join(caDir, 'rootCA.pem');
const port = Number(process.env.CA_PORT || 3001);

function localAddresses() {
  const addresses = new Set();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.add(entry.address);
      }
    }
  }
  return [...addresses].sort();
}

let caPem;
let caDer;

try {
  caPem = readFileSync(caPemPath, 'utf8');
  caDer = new X509Certificate(caPem).raw;
} catch (error) {
  console.error(`Could not read the local development CA at ${caPemPath}.`);
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const profileUuid = randomUUID();
const payloadUuid = randomUUID();

const mobileConfig = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key>
      <string>smart-bin-dev-ca.crt</string>
      <key>PayloadContent</key>
      <data>${caDer.toString('base64')}</data>
      <key>PayloadDescription</key>
      <string>Smart Bin local development root certificate</string>
      <key>PayloadDisplayName</key>
      <string>Smart Bin Local Dev CA</string>
      <key>PayloadIdentifier</key>
      <string>com.smartbin.devca.${payloadUuid}</string>
      <key>PayloadType</key>
      <string>com.apple.security.root</string>
      <key>PayloadUUID</key>
      <string>${payloadUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDisplayName</key>
  <string>Smart Bin Local Dev CA</string>
  <key>PayloadIdentifier</key>
  <string>com.smartbin.devca.profile.${profileUuid}</string>
  <key>PayloadOrganization</key>
  <string>Smart Bin</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${profileUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;

const addresses = localAddresses();
const originList = addresses.map((address) => `http://${address}:${port}`);

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Smart Bin local certificate</title>
  <style>
    :root {
      color-scheme: light;
      --paper: #ffffff;
      --ink: #111827;
      --muted: #6b7280;
      --rule: #d1d5db;
      --signal: #1e40af;
      --caution: #f59e0b;
      --fault: #ef4444;
      --intake: #10b981;
      --zinc: #f9fafb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--zinc);
      color: var(--ink);
      font-family: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
      line-height: 1.5;
    }
    main {
      width: min(760px, calc(100% - 32px));
      margin: 32px auto;
      background: var(--paper);
      border: 1px solid var(--rule);
    }
    header {
      padding: 20px 24px;
      border-bottom: 1px solid var(--rule);
    }
    .wordmark {
      font-family: "Archivo", "Segoe UI", system-ui, sans-serif;
      font-size: 20px;
      font-weight: 800;
      letter-spacing: 0.02em;
    }
    .label {
      margin: 0 0 6px;
      color: var(--muted);
      font-family: "IBM Plex Mono", "Cascadia Code", monospace;
      font-size: 11px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
    }
    h1 {
      margin: 4px 0 0;
      font-family: "Archivo", "Segoe UI", system-ui, sans-serif;
      font-size: 28px;
      line-height: 1.15;
    }
    section { padding: 20px 24px; border-bottom: 1px solid var(--rule); }
    h2 {
      margin: 0 0 10px;
      font-family: "Archivo", "Segoe UI", system-ui, sans-serif;
      font-size: 18px;
    }
    p { margin: 0 0 10px; }
    ol, ul { margin: 0; padding-left: 22px; }
    li { margin: 6px 0; }
    a {
      color: var(--signal);
      font-weight: 600;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
    .button {
      display: inline-flex;
      min-height: 44px;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--ink);
      background: var(--ink);
      color: var(--paper);
      padding: 0 16px;
      font-weight: 700;
      text-decoration: none;
    }
    .button.secondary {
      background: var(--paper);
      color: var(--ink);
    }
    code {
      font-family: "IBM Plex Mono", "Cascadia Code", monospace;
      font-size: 0.92em;
      background: var(--zinc);
      border: 1px solid var(--rule);
      padding: 1px 5px;
    }
    .note {
      border-left: 3px solid var(--caution);
      padding: 10px 12px;
      background: #fffbeb;
    }
    .danger {
      border-left: 3px solid var(--fault);
      padding: 10px 12px;
      background: #fef2f2;
    }
    .addresses {
      margin: 8px 0 0;
      padding: 10px 12px;
      border: 1px solid var(--rule);
      background: var(--zinc);
      font-family: "IBM Plex Mono", "Cascadia Code", monospace;
      font-size: 13px;
      white-space: pre-wrap;
      word-break: break-all;
    }
    footer {
      padding: 16px 24px;
      color: var(--muted);
      font-size: 13px;
    }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="label">Smart Bin / Local development</p>
      <div class="wordmark">Smart Bin Local Dev CA</div>
      <h1>Install the certificate on this device.</h1>
    </header>

    <section>
      <p>Phones only allow the camera on a trusted HTTPS page. Install this development CA once, then open the kiosk over HTTPS.</p>
      <div class="actions">
        <a class="button" href="/smart-bin-dev-ca.mobileconfig">Download for iPhone or iPad</a>
        <a class="button secondary" href="/smart-bin-dev-ca.crt">Download for Android or Windows</a>
        <a class="button secondary" href="/smart-bin-dev-ca.pem">Download PEM</a>
      </div>
    </section>

    <section>
      <h2>Android</h2>
      <ol>
        <li>Download the <a href="/smart-bin-dev-ca.crt">CA certificate</a>.</li>
        <li>Open Settings, then Security, then Encryption and credentials, then Install a certificate, then CA certificate.</li>
        <li>Choose the downloaded <code>smart-bin-dev-ca.crt</code> file. Accept the warning; this is a local development certificate.</li>
        <li>Open the kiosk at <code>https://&lt;laptop-ip&gt;:3000</code> and allow the camera.</li>
      </ol>
    </section>

    <section>
      <h2>iPhone and iPad</h2>
      <ol>
        <li>Download the <a href="/smart-bin-dev-ca.mobileconfig">profile</a>.</li>
        <li>Open Settings, then General, then VPN and Device Management, then install the downloaded Smart Bin profile.</li>
        <li>Open Settings, then General, then About, then Certificate Trust Settings. Enable full trust for Smart Bin Local Dev CA.</li>
        <li>Open the kiosk at <code>https://&lt;laptop-ip&gt;:3000</code> and allow the camera.</li>
      </ol>
    </section>

    <section>
      <h2>Windows laptop</h2>
      <p>Double-click the downloaded <code>.crt</code> file, choose Install Certificate, place it in Trusted Root Certification Authorities, and confirm.</p>
    </section>

    <section>
      <h2>This laptop</h2>
      <p>Make sure this device and the laptop are on the same Wi-Fi network or phone hotspot. Open one of these addresses:</p>
      <div class="addresses">${originList.length > 0 ? originList.join('\n') : 'No LAN address found. Connect the laptop to Wi-Fi or a phone hotspot.'}</div>
      <p style="margin-top:10px">After installing the CA and starting <code>npm run dev:https</code>, open:</p>
      <div class="addresses">${addresses.length > 0 ? addresses.map((address) => `https://${address}:3000`).join('\n') : 'https://localhost:3000'}</div>
    </section>

    <section>
      <h2>Revert</h2>
      <p>Stop both dev servers and run <code>node backups/2026-12-06-pre-local-https/restore.mjs --yes</code> from the repository root. The certificate stays installed on the phone until you remove it.</p>
    </section>

    <section>
      <p class="note">This CA is for local development only. Never use it on a public network or in production.</p>
      <p class="danger">The CA private key is in the repository so other laptops can sign the same certificate. Keep this project private and never reuse this CA outside the Smart Bin prototype.</p>
    </section>

    <footer>Serve this page with <code>npm run ca</code>. Stop it with Ctrl+C.</footer>
  </main>
</body>
</html>
`;

const server = createServer((request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  const path = url.pathname;
  const commonHeaders = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  if (path === '/' || path === '/index.html') {
    response.writeHead(200, {
      ...commonHeaders,
      'Content-Type': 'text/html; charset=utf-8',
    });
    response.end(page);
    return;
  }

  if (path === '/smart-bin-dev-ca.crt') {
    response.writeHead(200, {
      ...commonHeaders,
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="smart-bin-dev-ca.crt"',
    });
    response.end(caDer);
    return;
  }

  if (path === '/smart-bin-dev-ca.pem') {
    response.writeHead(200, {
      ...commonHeaders,
      'Content-Type': 'application/x-pem-file',
      'Content-Disposition': 'attachment; filename="smart-bin-dev-ca.pem"',
    });
    response.end(caPem);
    return;
  }

  if (path === '/smart-bin-dev-ca.mobileconfig') {
    response.writeHead(200, {
      ...commonHeaders,
      'Content-Type': 'application/x-apple-aspen-config',
      'Content-Disposition': 'attachment; filename="smart-bin-dev-ca.mobileconfig"',
    });
    response.end(mobileConfig);
    return;
  }

  if (path === '/health') {
    response.writeHead(200, {
      ...commonHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    });
    response.end(JSON.stringify({ success: true, data: { ca: true } }));
    return;
  }

  response.writeHead(404, {
    ...commonHeaders,
    'Content-Type': 'text/plain; charset=utf-8',
  });
  response.end('Not found. Open / for the certificate setup page.\n');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Set CA_PORT to another port and retry.`);
  } else {
    console.error(error.message);
  }
  process.exit(1);
});

server.listen(port, '0.0.0.0', () => {
  console.log('Smart Bin CA setup');
  console.log(`  local:  http://localhost:${port}`);
  for (const address of addresses) {
    console.log(`  phone:  http://${address}:${port}`);
  }
  console.log('');
  console.log('Install the certificate on each phone once. Press Ctrl+C to stop.');
});

const shutdown = () => {
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
