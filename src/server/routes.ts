import { Router } from 'express';
import { createAbsensiLemburRouter } from './routes/absensiLemburRoutes.ts';
import { createAdminSettingsRouter } from './routes/adminSettingsRoutes.ts';
import { createAuthRouter } from './routes/authRoutes.ts';
import { createKomunikasiRouter } from './routes/komunikasiRoutes.ts';
import { createMediaPushRouter } from './routes/mediaPushRoutes.ts';
import { createOperasiRouter } from './routes/operasiRoutes.ts';
import { createPelangganInventarisRouter } from './routes/pelangganInventarisRoutes.ts';
import { createUsulanRouter } from './routes/usulanRoutes.ts';

/**
 * Composition root for Malahotspot API routers.
 * Each domain module adheres to Single Responsibility and depends on segregated
 * service contracts rather than a monolithic handler file.
 */
export const apiRouter = Router();

apiRouter.use(createAuthRouter());
apiRouter.use(createPelangganInventarisRouter());
apiRouter.use(createOperasiRouter());
apiRouter.use(createAbsensiLemburRouter());
apiRouter.use(createUsulanRouter());
apiRouter.use(createKomunikasiRouter());
apiRouter.use(createAdminSettingsRouter());
apiRouter.use(createMediaPushRouter());

apiRouter.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
});
