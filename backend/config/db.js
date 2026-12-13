import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();

let memoryServer = null;
let connectingPromise = null;
let connectingStartedAt = 0;
let reconnectTimer = null;
let reconnectAttempts = 0;
let lastReconnectAt = 0;
let lastOnDemandAttemptAt = 0;
let isClosing = false;
let lastDbError = '';

const MAX_STARTUP_ATTEMPTS = 3;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_COOLDOWN_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, message) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(message);
      err.code = 'ETIMEDOUT';
      err.name = 'MongoNetworkTimeoutError';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

// Mask MongoDB credentials in logs
export function maskMongoUri(uri) {
  if (!uri || typeof uri !== 'string') return '';

  return uri.replace(
    /\/\/[^:]+:[^@]+@/,
    '//***:***@'
  );
}

/**
 * Identifies transient/connectivity MongoDB errors so routes return 503 instead of 401/500.
 */
export function isDbConnectivityError(err) {
  if (!err) return false;
  const name = String(err.name || '');
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();

  if (
    [
      'MongoNetworkTimeoutError',
      'MongoNetworkError',
      'MongoServerSelectionError',
      'MongooseServerSelectionError',
      'MongoWaitQueueTimeoutError',
      'MongoNotConnectedError',
      'MongoTopologyClosedError',
      'MongoExpiredSessionError',
    ].includes(name)
  ) {
    return true;
  }

  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) {
    return true;
  }

  return (
    msg.includes('timed out') ||
    msg.includes('topology was destroyed') ||
    msg.includes('client must be connected') ||
    msg.includes('server selection') ||
    msg.includes('buffering timed out') ||
    msg.includes('not connected') ||
    msg.includes('connection pool') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout')
  );
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

export function scheduleReconnect({ fromRequest = false } = {}) {
  if (isClosing) return;
  if (mongoose.connection.readyState === 1 || connectingPromise || reconnectTimer) return;

  // After a temporary outage exceeds MAX_RECONNECT_ATTEMPTS, allow fresh recovery once cooldown elapses
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    if (fromRequest && Date.now() - lastReconnectAt >= RECONNECT_COOLDOWN_MS) {
      reconnectAttempts = 0;
    } else {
      return;
    }
  }

  reconnectAttempts += 1;
  lastReconnectAt = Date.now();
  // First delay is 5s so Mongoose/MongoClient native SDAM can self-heal before resetting client
  const delayMs = Math.min(30000, 5000 * Math.pow(2, reconnectAttempts - 1));
  console.warn(`[Database] Scheduling reconnect check ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} in ${delayMs}ms...`);

  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    if (isClosing || mongoose.connection.readyState === 1 || connectingPromise) return;
    try {
      // If a previous native connect got stuck in connecting without active connectingPromise, reset cleanly
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
      await connectDB({ maxAttempts: 1, skipMemoryFallback: true });
      reconnectAttempts = 0;
      lastDbError = '';
    } catch (err) {
      lastDbError = err.message || 'Reconnect failed';
      scheduleReconnect();
    }
  }, delayMs);
}

export function getActiveConnectPromise() {
  return connectingPromise;
}

export async function ensureDbConnected(waitMs = 10000) {
  if (isClosing) return false;
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  // If a connection attempt is already running, wait for it
  if (connectingPromise) {
    try {
      await Promise.race([
        connectingPromise,
        sleep(waitMs),
      ]);
    } catch {
      // handled via readyState check below
    }
    return mongoose.connection.readyState === 1;
  }

  // Rate-limit live request reconnect triggers to prevent rapid hammering when Atlas is truly down
  if (Date.now() - lastOnDemandAttemptAt < 2500) {
    return mongoose.connection.readyState === 1;
  }

  clearReconnectTimer();
  lastOnDemandAttemptAt = Date.now();

  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
    await Promise.race([
      connectDB({ maxAttempts: 1, skipMemoryFallback: true }),
      sleep(waitMs),
    ]);
  } catch (err) {
    lastDbError = err?.message || 'Reconnect attempt failed';
    scheduleReconnect();
  }

  return mongoose.connection.readyState === 1;
}

export function resetIfWedged(maxStuckMs = 35000) {
  if (
    mongoose.connection.readyState === 2 &&
    !connectingPromise &&
    (!connectingStartedAt || Date.now() - connectingStartedAt > maxStuckMs)
  ) {
    scheduleReconnect({ fromRequest: true });
  }
}

// Connection lifecycle event listeners
mongoose.connection.on('connected', () => {
  clearReconnectTimer();
  reconnectAttempts = 0;
  lastOnDemandAttemptAt = 0;
  lastDbError = '';
  console.log('[Database] MongoDB connected successfully.');
});

mongoose.connection.on('disconnected', () => {
  console.warn(
    '[Database] MongoDB connection disconnected. Monitoring reconnection...'
  );
  if (!isClosing) {
    scheduleReconnect();
  }
});

mongoose.connection.on('reconnecting', () => {
  console.log('[Database] MongoDB attempting to reconnect...');
});

mongoose.connection.on('reconnected', () => {
  clearReconnectTimer();
  reconnectAttempts = 0;
  lastOnDemandAttemptAt = 0;
  lastDbError = '';
  console.log('[Database] MongoDB connection restored successfully.');
});

mongoose.connection.on('error', (err) => {
  lastDbError = err?.message || 'Unknown MongoDB runtime error';
  console.error('[Database] MongoDB runtime error:', lastDbError);
});

export function getDbStatus() {
  const readyState = mongoose.connection.readyState;
  const map = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  return {
    readyState,
    state: map[readyState] || 'unknown',
    connected: readyState === 1,
    reconnectAttempts,
    lastError: lastDbError || null,
  };
}

export async function pingDB(timeoutMs = 3000) {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return { ok: false, error: 'Database not connected' };
  }
  const start = Date.now();
  try {
    await mongoose.connection.db.admin().command({ ping: 1 }, { maxTimeMS: timeoutMs });
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    lastDbError = err.message || 'Ping failed';
    return { ok: false, latencyMs: Date.now() - start, error: lastDbError };
  }
}

// Connect to MongoDB (single shared Mongoose connection with bounded exponential backoff)
export async function connectDB({ maxAttempts = MAX_STARTUP_ATTEMPTS, skipMemoryFallback = false } = {}) {
  isClosing = false;

  // Already connected
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  // Reuse an ongoing connection attempt
  if (connectingPromise) {
    return connectingPromise;
  }

  const envUri =
    process.env.MONGODB_URI ||
    process.env.MONGO_URI ||
    'mongodb://localhost:27017/trainee-hostel';

  const isAtlas =
    envUri.startsWith('mongodb+srv://') ||
    envUri.includes('.mongodb.net');

  const isProd = process.env.NODE_ENV === 'production';

  const options = {
    dbName: 'trainee-hostel',
    serverSelectionTimeoutMS: isAtlas ? 10000 : 3000,
    connectTimeoutMS: isAtlas ? 10000 : 3000,
    socketTimeoutMS: 45000,
    heartbeatFrequencyMS: 10000,
    waitQueueTimeoutMS: 10000,
    maxPoolSize: 15,
    minPoolSize: isAtlas ? 1 : 0,
    maxIdleTimeMS: 60000,
    retryWrites: true,
    retryReads: true,
    autoIndex: !isProd,
    ...(isAtlas ? { family: 4 } : {}),
  };

  connectingStartedAt = Date.now();
  const hardTimeoutMs = (options.serverSelectionTimeoutMS || 20000) + (options.connectTimeoutMS || 15000) + 5000;

  connectingPromise = (async () => {
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        console.log(`[Database] Connecting to MongoDB (${maskMongoUri(envUri)}) [attempt ${attempt}/${maxAttempts}]...`);

        if (mongoose.connection.readyState !== 0 && mongoose.connection.readyState !== 1) {
          await mongoose.disconnect().catch(() => {});
        }

        const conn = await withTimeout(
          mongoose.connect(envUri, options),
          hardTimeoutMs,
          'MongoDB connection attempt timed out (DNS SRV or server handshake stalled).'
        );

        const host = conn.connection.host || 'unknown';
        const dbName = conn.connection.name || 'trainee-hostel';
        reconnectAttempts = 0;
        lastDbError = '';

        console.log(
          `[Database] MongoDB Connected Successfully: ${host}/${dbName} (${isAtlas ? 'MongoDB Atlas' : 'Local MongoDB'})`
        );

        return conn;
      } catch (err) {
        lastErr = err;
        lastDbError = err?.message || 'Connection failed';
        console.error(
          `[Database] MongoDB Connection Error (attempt ${attempt}/${maxAttempts}):`,
          lastDbError
        );

        await mongoose.disconnect().catch(() => {});

        if (attempt < maxAttempts && !isClosing) {
          const backoffMs = Math.min(8000, 1500 * Math.pow(2, attempt - 1));
          console.warn(`[Database] Retrying connection in ${backoffMs}ms...`);
          await sleep(backoffMs);
        }
      }
    }

    // In-memory fallback ONLY if explicitly requested or if no URI is provided at all
    const useMemoryFallback =
      !skipMemoryFallback &&
      (process.env.USE_MEMORY_DB === 'true' || (!process.env.MONGODB_URI && !process.env.MONGO_URI));

    if (useMemoryFallback) {
      try {
        console.warn(
          '[Database] Primary MongoDB URI not provided or USE_MEMORY_DB enabled. Starting embedded in-memory MongoDB...'
        );

        const { MongoMemoryServer } = await import(
          'mongodb-memory-server'
        );

        memoryServer = await MongoMemoryServer.create();

        const memoryUri = memoryServer.getUri();

        const conn = await mongoose.connect(memoryUri, {
          dbName: 'trainee-hostel',
          serverSelectionTimeoutMS: 10000,
          maxPoolSize: 10,
          autoIndex: true,
        });

        console.log(
          `[Database] Embedded In-Memory MongoDB Connected Successfully: ${conn.connection.host}/${conn.connection.name}`
        );

        // Seed default collections if empty
        try {
          const { seedDatabase } = await import('../seed.js');
          await seedDatabase();
        } catch (seedErr) {
          console.warn('[Database] Embedded seed notice:', seedErr.message);
        }

        return conn;
      } catch (memoryError) {
        console.error(
          '[Database] Embedded MongoDB Error:',
          memoryError.message
        );

        throw memoryError;
      }
    }

    if (isAtlas) {
      console.error(
        '[Database] MongoDB Atlas connection failed. Verify DNS resolution, IP Access List (Network Access), cluster status, and MONGODB_URI.'
      );
    }

    throw lastErr || new Error('Failed to connect to MongoDB');
  })();

  try {
    return await connectingPromise;
  } finally {
    connectingPromise = null;
    connectingStartedAt = 0;
  }
}

// Graceful shutdown
export async function closeDB() {
  isClosing = true;
  clearReconnectTimer();
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();

      console.log(
        '[Database] MongoDB connection closed gracefully.'
      );
    }

    if (memoryServer) {
      await memoryServer.stop();
      memoryServer = null;

      console.log(
        '[Database] Embedded MongoDB stopped.'
      );
    }
  } catch (err) {
    console.error(
      '[Database] Error while closing MongoDB:',
      err.message
    );
  }
}
