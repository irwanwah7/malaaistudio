import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { closePool } from './src/db/index.ts';
import { apiRouter } from './src/server/routes.ts';
import { startBackgroundSchedulers, stopBackgroundSchedulers } from './src/server/scheduler.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  next();
});

app.use(compression());
app.use(express.json({ limit: '5mb' }));

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (!err || typeof err !== 'object') {
    next(err);
    return;
  }
  const typed = err as { type?: string; status?: number };
  if (typed.type === 'entity.too.large' || typed.status === 413) {
    res.status(413).json({ error: 'Ukuran data permintaan terlalu besar (maksimal 5 MB).' });
    return;
  }
  if (typed.type === 'entity.parse.failed' || (err instanceof SyntaxError && typed.status === 400)) {
    res.status(400).json({ error: 'Format JSON permintaan tidak valid.' });
    return;
  }
  if (req.path.startsWith('/api')) {
    console.error('[Express Middleware Error]:', err);
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
    return;
  }
  next(err);
});

// Mount PostgreSQL & Firebase Auth verified API routes
app.use('/api', apiRouter);

const NOOP_VITE_CLIENT_ESM = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`;

async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(NOOP_VITE_CLIENT_ESM);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: hmrDisabled
        ? { middlewareMode: true, hmr: false, ws: false }
        : { middlewareMode: true, hmr: { server: httpServer }, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('push-sw.js')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`Received ${signal}, shutting down Malahotspot server cleanly...`);
    stopBackgroundSchedulers();

    const forceTimer = setTimeout(() => {
      console.error('Forced server exit after shutdown timeout.');
      process.exit(1);
    }, 8_000);
    forceTimer.unref?.();

    httpServer.close(() => {
      void closePool()
        .catch((err) => {
          console.error('Error closing SQL pool during shutdown:', err);
        })
        .finally(() => {
          clearTimeout(forceTimer);
          process.exit(0);
        });
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  httpServer.on('error', (err) => {
    console.error('HTTP server fatal error:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Malahotspot server listening on http://0.0.0.0:${PORT}`);
    startBackgroundSchedulers();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Malahotspot server:', err);
  process.exit(1);
});
