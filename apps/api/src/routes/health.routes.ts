import { Router } from 'express';
import { prisma } from '../lib/prisma';

export const healthRouter = Router();

healthRouter.get('/live', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'baogiang-damsan-v2',
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/ready', async (_req, res) => {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      status: 'ok',
      database: 'connected',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Health] DB check failed:', err);
    res.status(503).json({
      status: 'error',
      database: 'disconnected',
      error: 'Không thể kết nối cơ sở dữ liệu PostgreSQL.',
    });
  }
});
