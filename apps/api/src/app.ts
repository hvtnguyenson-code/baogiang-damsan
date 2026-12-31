import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { healthRouter } from './routes/health.routes';
import { authRouter } from './routes/auth.routes';
import { adminRouter } from './routes/admin.routes';
import { setupRouter } from './routes/setup.routes';
import { assignmentsRouter } from './routes/assignments.routes';
import { tkbPpctRouter } from './routes/tkb-ppct.routes';
import { scheduleRouter } from './routes/schedule.routes';
import { changesRouter } from './routes/changes.routes';
import { activitiesRouter } from './routes/activities.routes';
import { statementsRouter } from './routes/statements.routes';
import { notificationsRouter } from './routes/notifications.routes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: process.env.CORS_ORIGIN || 'http://127.0.0.1:5173',
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // Routes
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/setup', setupRouter);
  app.use('/api/assignments', assignmentsRouter);
  app.use('/api/tkb-ppct', tkbPpctRouter);
  app.use('/api/schedule', scheduleRouter);
  app.use('/api/changes', changesRouter);
  app.use('/api/activities', activitiesRouter);
  app.use('/api/statements', statementsRouter);
  app.use('/api/notifications', notificationsRouter);

  // 404 fallback cho API
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Không tìm thấy đường dẫn API yêu cầu.' });
  });

  // Bộ xử lý lỗi chung (không lộ stack trace ra giao diện)
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]:', err);
    res.status(500).json({ error: 'Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.' });
  });

  return app;
}
