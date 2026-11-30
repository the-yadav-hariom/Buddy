import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function isPortOpen(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(300);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
    socket.connect(port, host);
  });
}

function buddyServiceAutoStart() {
  let serviceProc: ChildProcess | null = null;
  return {
    name: 'buddy-service-autostart',
    async configureServer(server: { httpServer?: { once: (ev: string, fn: () => void) => void } | null }) {
      const target = process.env.VITE_API_TARGET;
      if (!target && !(await isPortOpen(4000, '127.0.0.1'))) {
        const entry = path.resolve(__dirname, '..', 'service', 'src', 'index.ts');
        serviceProc = spawn(process.execPath, [entry], {
          cwd: path.resolve(__dirname, '..', 'service'),
          stdio: 'inherit',
        });
        for (let i = 0; i < 20; i += 1) {
          if (await isPortOpen(4000, '127.0.0.1')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      const cleanup = () => {
        if (serviceProc && !serviceProc.killed) {
          serviceProc.kill();
          serviceProc = null;
        }
      };
      server.httpServer?.once('close', cleanup);
      process.once('exit', cleanup);
    },
  };
}

const apiTarget = process.env.VITE_API_TARGET ?? 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react(), tailwindcss(), buddyServiceAutoStart()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/uploads': { target: apiTarget, changeOrigin: true },
      '/health': { target: apiTarget, changeOrigin: true },
      '/metrics': { target: apiTarget, changeOrigin: true },
      '/ws': { target: apiTarget.replace(/^http/, 'ws'), ws: true },
    },
  },
});
