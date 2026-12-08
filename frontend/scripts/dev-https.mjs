import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { X509Certificate } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const frontendRoot = resolve(here, '..');
const certificatesDir = join(frontendRoot, 'certificates');
const caDir = join(certificatesDir, 'dev-ca');
const mkcertPath = join(certificatesDir, 'mkcert.exe');
const certPath = join(certificatesDir, 'dev.pem');
const keyPath = join(certificatesDir, 'dev-key.pem');
const caPath = join(caDir, 'rootCA.pem');
const nextBin = join(frontendRoot, 'node_modules', 'next', 'dist', 'bin', 'next');
const port = process.env.PORT || '3000';
let nextProcess = null;

if (!existsSync(mkcertPath)) {
  console.error(`Missing bundled mkcert: ${mkcertPath}`);
  process.exit(1);
}

if (!existsSync(caPath)) {
  console.error(`Missing local development CA: ${caPath}`);
  process.exit(1);
}

if (!existsSync(join(caDir, 'rootCA-key.pem'))) {
  console.error(`Missing local development CA key: ${join(caDir, 'rootCA-key.pem')}`);
  process.exit(1);
}

if (!existsSync(nextBin)) {
  console.error(`Missing Next.js binary: ${nextBin}`);
  console.error('Run npm install in frontend first.');
  process.exit(1);
}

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

const hosts = new Set(['localhost', '127.0.0.1', '::1', hostname(), `${hostname()}.local`]);
for (const address of localAddresses()) hosts.add(address);

const mkcert = spawn(
  mkcertPath,
  ['-cert-file', certPath, '-key-file', keyPath, ...hosts],
  {
    cwd: frontendRoot,
    env: { ...process.env, CAROOT: caDir },
    stdio: 'inherit',
  },
);

mkcert.on('error', (error) => {
  console.error(`Could not run mkcert: ${error.message}`);
  process.exit(1);
});

mkcert.on('exit', (code) => {
  if (code !== 0) {
    console.error(`mkcert exited with code ${code}.`);
    process.exit(code ?? 1);
  }

  const certificate = new X509Certificate(readFileSync(certPath));
  console.log('');
  console.log('Local HTTPS certificate');
  console.log(`  subject: ${certificate.subject}`);
  console.log(`  san:     ${certificate.subjectAltName || 'unknown'}`);
  console.log(`  expires: ${certificate.validTo}`);
  console.log('');
  console.log('Phone setup (one time): npm run ca');
  console.log('');

  nextProcess = spawn(
    process.execPath,
    [
      nextBin,
      'dev',
      '--experimental-https',
      '--experimental-https-key',
      keyPath,
      '--experimental-https-cert',
      certPath,
      '--experimental-https-ca',
      caPath,
      '-H',
      '0.0.0.0',
      '-p',
      port,
    ],
    {
      cwd: frontendRoot,
      env: process.env,
      stdio: 'inherit',
    },
  );

  nextProcess.on('error', (error) => {
    console.error(`Could not start Next.js: ${error.message}`);
    process.exit(1);
  });

  nextProcess.on('exit', (exitCode) => {
    process.exit(exitCode ?? 0);
  });

  for (const address of ['localhost', ...localAddresses()]) {
    console.log(`  https://${address}:${port}`);
  }
  console.log('');
});

const shutdown = (signal) => {
  if (nextProcess && nextProcess.exitCode === null) {
    nextProcess.kill(signal);
    return;
  }

  if (mkcert.exitCode === null) {
    mkcert.kill(signal);
    return;
  }

  process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
