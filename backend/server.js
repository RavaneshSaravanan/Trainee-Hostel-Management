import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {
  connectDB,
  closeDB,
  getDbStatus,
  pingDB,
  scheduleReconnect,
  getActiveConnectPromise,
  resetIfWedged,
} from './config/db.js';
import { Trainee } from './models/Trainee.js';
import { seedDatabase } from './seed.js';

import authRoutes from './routes/auth.js';
import publicRoutes from './routes/publicRoutes.js';
import usersRoutes from './routes/users.js';
import stateRoutes from './routes/state.js';
import reportsRoutes from './routes/reports.js';
import approvalRoutes from './routes/approval.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import validityRoutes from './routes/validity.js';
import recordsRoutes from './routes/recordsRoutes.js';
import bulkImportRoutes from './routes/bulkImportRoutes.js';
import traineesRoutes from './routes/traineesRoutes.js';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 5000;
const app = express();

// Validate required environment variables at startup
function validateEnv() {
  const isProd = process.env.NODE_ENV === 'production';
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;

  if (isProd && !mongoUri) {
    console.error('FATAL: MONGODB_URI is required in production environment.');
    process.exit(1);
  }

  if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.includes('secret_jwt_key'))) {
    console.warn('SECURITY WARNING: Using a default or weak JWT_SECRET in production is unsafe.');
  }

  console.log(`[Config] Environment: ${process.env.NODE_ENV || 'development'}, Port: ${PORT}`);
}

// Security headers with cross-origin resource access allowed
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// Dynamic CORS configuration supporting Vercel production, preview deployments, and local development
const defaultOrigins = [
  'https://trainee-hostel-management.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
];

const envOrigins = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
  : [];

const allowedOrigins = Array.from(new Set([...defaultOrigins, ...envOrigins]));

const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests (e.g. mobile apps, curl, Postman, server-to-server)
    if (!origin) return callback(null, true);

    const normalizedOrigin = origin.replace(/\/+$/, '');

    // Allow configured origins
    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    // Allow Vercel preview branch deployments
    if (/^https:\/\/trainee-hostel-management.*\.vercel\.app$/.test(normalizedOrigin)) {
      return callback(null, true);
    }

    // In development mode, allow any local origin
    if (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin)) {
      return callback(null, true);
    }

    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  optionsSuccessStatus: 200,
};

// Mount CORS middleware & handle OPTIONS preflight explicitly
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Health check endpoint (always responds 200 to confirm backend process availability + DB status)
app.get('/api/health', (req, res) => {
  const dbInfo = getDbStatus();
  res.json({
    status: dbInfo.connected ? 'healthy' : 'degraded',
    backend: 'up',
    database: dbInfo.state,
    readyState: dbInfo.readyState,
    dbConnected: dbInfo.connected,
    reconnectAttempts: dbInfo.reconnectAttempts,
    lastDbError: dbInfo.lastError,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// Strict database readiness probe (returns 503 when MongoDB is unreachable)
app.get(['/api/health/db', '/api/ready'], async (req, res) => {
  const dbInfo = getDbStatus();
  if (!dbInfo.connected) {
    scheduleReconnect();
    return res.status(503).json({
      ok: false,
      status: 'unhealthy',
      database: dbInfo.state,
      readyState: dbInfo.readyState,
      error: dbInfo.lastError || 'Database connection is not active.',
      timestamp: new Date().toISOString(),
    });
  }

  const ping = await pingDB(3000);
  if (!ping.ok) {
    return res.status(503).json({
      ok: false,
      status: 'unhealthy',
      database: 'unreachable',
      readyState: dbInfo.readyState,
      latencyMs: ping.latencyMs,
      error: ping.error || 'Database ping failed.',
      timestamp: new Date().toISOString(),
    });
  }

  return res.json({
    ok: true,
    status: 'healthy',
    database: 'connected',
    readyState: dbInfo.readyState,
    latencyMs: ping.latencyMs,
    timestamp: new Date().toISOString(),
  });
});

// Database readiness check for API routes
app.use('/api', (req, res, next) => {
  // Allow health/readiness probes without blocking
  if (req.path === '/health' || req.path === '/health/db' || req.path === '/ready') {
    return next();
  }

  if (mongoose.connection.readyState === 1) {
    return next();
  }

  // If currently connecting, wait briefly for the active connection promise or event
  if (mongoose.connection.readyState === 2) {
    resetIfWedged();
    const activePromise = getActiveConnectPromise();
    if (activePromise) {
      Promise.race([
        activePromise.then(() => mongoose.connection.readyState === 1),
        new Promise((resolve) => setTimeout(() => resolve(mongoose.connection.readyState === 1), 8000)),
      ])
        .then((connected) => {
          if (res.headersSent) return;
          if (connected || mongoose.connection.readyState === 1) return next();
          return res.status(503).json({
            error: 'Database is initializing. Please try again in a moment.',
            code: 'DATABASE_INITIALIZING',
            retryable: true,
          });
        })
        .catch(() => {
          if (res.headersSent) return;
          return res.status(503).json({
            error: 'Database service temporarily unavailable. Please retry shortly.',
            code: 'DATABASE_UNAVAILABLE',
            retryable: true,
          });
        });
      return;
    }

    let settled = false;
    const finish = (connected) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      mongoose.connection.off('connected', onConnect);
      if (connected && !res.headersSent) {
        return next();
      }
      if (!res.headersSent) {
        return res.status(503).json({
          error: 'Database is initializing. Please try again in a moment.',
          code: 'DATABASE_INITIALIZING',
          retryable: true,
        });
      }
    };
    const onConnect = () => finish(true);
    const timer = setTimeout(() => finish(mongoose.connection.readyState === 1), 5000);
    mongoose.connection.once('connected', onConnect);
    res.on('close', () => {
      settled = true;
      clearTimeout(timer);
      mongoose.connection.off('connected', onConnect);
    });
    return;
  }

  // Disconnected / disconnecting: schedule bounded background reconnect and return 503
  scheduleReconnect({ fromRequest: true });
  return res.status(503).json({
    error: 'Database service temporarily unavailable. Reconnecting — please retry shortly.',
    code: 'DATABASE_UNAVAILABLE',
    retryable: true,
  });
});

// API routes
app.use('/api', authRoutes);
app.use('/api', publicRoutes);
app.use('/api', usersRoutes);
app.use('/api', stateRoutes);
app.use('/api', reportsRoutes);
app.use('/api', approvalRoutes);
app.use('/api', attendanceRoutes);
app.use('/api', validityRoutes);
app.use('/api', recordsRoutes);
app.use('/api', bulkImportRoutes);
app.use('/api', traineesRoutes);

// Production frontend serving (if built as monolith)
const DIST = path.resolve(__dirname, '../frontend/dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(DIST, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.send('Trainee Hostel Management Backend API is running.');
  });
}

// 404 handler for unmatched API routes
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

let httpServer = null;

export async function startServer() {
  validateEnv();
  await connectDB();
  // Safely drop obsolete unique index on plain-text aadhar once MongoDB is connected
  await Trainee.collection.dropIndex('aadhar_1').catch(() => {});
  await seedDatabase();
  httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hostel backend running on http://localhost:${PORT}`);
  });
  return httpServer;
}

// Graceful shutdown handling
async function gracefulShutdown(signal) {
  console.log(`\n[Process] Received ${signal}. Initiating graceful shutdown...`);
  if (httpServer) {
    httpServer.close(() => {
      console.log('[Process] HTTP server closed.');
    });
  }
  await closeDB();
  console.log('[Process] Graceful shutdown completed.');
  process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// Run if called directly
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
