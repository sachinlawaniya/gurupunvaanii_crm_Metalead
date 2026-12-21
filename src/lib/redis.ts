import IORedis from "ioredis";
import { getEnv } from "./env";
import { logger } from "./logger";

const globalForRedis = globalThis as unknown as {
  redisConnection: IORedis | undefined;
};

export function createRedisConnection(): IORedis {
  const { REDIS_URL } = getEnv();
  const client = new IORedis(REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy(times) {
      return Math.min(times * 2000, 30000);
    },
  });

  client.on("error", (err: Error & { code?: string; errors?: Error[] }) => {
    const detail = err.message || err.code || err.errors?.[0]?.message || "Unable to connect to Redis";
    logger.error({ err: detail }, "Redis connection error");
  });

  return client;
}

export function getRedisConnection(): IORedis {
  if (!globalForRedis.redisConnection) {
    globalForRedis.redisConnection = createRedisConnection();
  }
  return globalForRedis.redisConnection;
}

/**
 * Performs a non-retrying 1s ping check so health endpoints never leave
 * background reconnect loops spamming logs when Redis is offline.
 */
export async function pingRedisOnce(): Promise<boolean> {
  const { REDIS_URL } = getEnv();
  const probe = new IORedis(REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    enableReadyCheck: false,
    connectTimeout: 1000,
    retryStrategy: () => null,
  });
  probe.on("error", () => {});

  try {
    await probe.connect();
    const pong = await probe.ping();
    return pong === "PONG";
  } catch {
    return false;
  } finally {
    probe.disconnect();
  }
}
