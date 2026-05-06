import { Client, SayMessage } from "@timelostprototype/wow-client";
import mysql from "mysql2/promise";

process.env.NODE_DEBUG = "";
console.debug = () => {};
console.info = () => {};

process.on("uncaughtException", () => {});
process.on("unhandledRejection", () => {});

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
const CONFIG = {
  mysqlHost: "127.0.0.1",
  mysqlPort: 3306,
  mysqlUser: "acore",
  mysqlPassword: "acore",
  authHost: "127.0.0.1",
  totalBots: 500,
  accountPrefix: "STRESSBOT",
  accountPassword: "123456",
  spawnIntervalMs: 1000,
  chatIntervalMs: 30000,
  pingIntervalMs: 15000,
  heartbeatIntervalMs: 500,   // 2 Hz heartbeat — enough to keep movement alive
  reconnectDelayMs: 2000,
  movementDurationMs: 8000,   // how long each bot moves before stopping
  movementPauseMs: 3000,      // pause between movement cycles
};

// ─────────────────────────────────────────────
// OPCODES — 3.3.5a (build 12340)
// ─────────────────────────────────────────────
const OPCODES = {
  CMSG_MOVE_START_FORWARD:  0x00BE, // 190
  CMSG_MOVE_STOP:           0x00C2, // 194
  CMSG_MOVE_HEARTBEAT:      0x00EE, // 238
  CMSG_MOVE_SET_FACING:     0x00DA, // 218
} as const;

// Movement flags (3.3.5a)
const MOVEFLAG_FORWARD    = 0x00000001;
const MOVEFLAG_NONE       = 0x00000000;

let movementDebugHooked = false;

// Training dummy location in Stormwind (Trade District)
const SPAWN = {
  x: -8828.076,
  y:  622.87915,
  z:   93.83815,
};

// ─────────────────────────────────────────────
// AUTH SERIALISATION MUTEX
// ─────────────────────────────────────────────
let authMutex: Promise<any> = Promise.resolve();

function withAuthLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = authMutex.then(fn);
  authMutex = next.catch(() => {});
  return next;
}

const PROCESS_START = Date.now();

// ─────────────────────────────────────────────
// PACKET HELPERS
// ─────────────────────────────────────────────

/**
 * Write a packed GUID into an existing GamePacket.
 * Format: 1-byte mask, followed by only the non-zero bytes of the GUID.
 */
function writePackedGuid(pkt: any, guid: any): void {
  const low  = (guid.low  >>> 0) as number;
  const high = (guid.high >>> 0) as number;

  const nonZeroBytes: number[] = [];
  let mask = 0;

  for (let i = 0; i < 8; i++) {
    const byte = i < 4
      ? (low  >>> (i * 8)) & 0xFF
      : (high >>> ((i - 4) * 8)) & 0xFF;

    if (byte !== 0) {
      mask |= (1 << i);
      nonZeroBytes.push(byte);
    }
  }

  pkt.writeBytes(Buffer.from([mask & 0xFF]));
  if (nonZeroBytes.length > 0) {
    pkt.writeBytes(Buffer.from(nonZeroBytes));
  }
}

/**
 * Calculate the byte-length of a packed GUID.
 */
function packedGuidSize(guid: any): number {
  const low  = (guid.low  >>> 0) as number;
  const high = (guid.high >>> 0) as number;
  let nonZeroCount = 0;
  for (let i = 0; i < 8; i++) {
    const byte = i < 4
      ? (low  >>> (i * 8)) & 0xFF
      : (high >>> ((i - 4) * 8)) & 0xFF;
    if (byte !== 0) nonZeroCount++;
  }
  return 1 + nonZeroCount;
}

/**
 * Build a movement packet for opcodes that use the standard 3.3.5a movement block.
 *
 * Structure (no speed fields — those only appear in force-speed ACKs):
 *   PackedGUID   guid
 *   uint32       movementFlags
 *   uint32       movementFlags2   (always 0 for basic movement)
 *   uint32       timestamp
 *   float        x
 *   float        y
 *   float        z
 *   float        orientation
 *   uint32       fallTime         (0 = not falling)
 */
function buildMovementPacket(
  opcode: number, guid: any,
  x: number, y: number, z: number,
  orientation: number, movementFlags: number,
): any {
  const { GamePacket } = require("@timelostprototype/wow-client");
  
  const bodyBytes = packedGuidSize(guid) + 4 + 2 + 4 + 4 + 4 + 4 + 4 + 4; // actual body
  const bufferSize = bodyBytes + 6; // +6 for header
  
  const pkt = new GamePacket(opcode, bufferSize);
  writePackedGuid(pkt, guid);
  pkt.writeUInt32LE(movementFlags);
  pkt.writeUInt16LE(0);
  pkt.writeUInt32LE((Date.now() - PROCESS_START) & 0xFFFFFFFF);
  pkt.writeFloatLE(x);
  pkt.writeFloatLE(y);
  pkt.writeFloatLE(z);
  pkt.writeFloatLE(orientation);
  pkt.writeUInt32LE(0);
  return pkt;
}

// ─────────────────────────────────────────────
// BOT STATE
// ─────────────────────────────────────────────
interface BotState {
  client:          any | null;
  accountName:     string;
  connected:       boolean;
  characterGuid:   any | null;

  // timers
  chatTimer:       NodeJS.Timeout | null;
  pingTimer:       NodeJS.Timeout | null;
  heartbeatTimer:  NodeJS.Timeout | null;
  reconnectTimer:  NodeJS.Timeout | null;
  moveTimer:       NodeJS.Timeout | null;

  // position / movement state
  posX:            number;
  posY:            number;
  posZ:            number;
  orientation:     number;
  isMoving:        boolean;

  // per-bot circular-path parameters
  orbitRadius:     number;
  orbitAngle:      number;
  orbitStep:       number; // radians per heartbeat tick
}

const bots: BotState[] = [];
let totalFailed    = 0;
let totalMessages  = 0;
let totalMovements = 0;

function getConnectedCount() {
  return bots.filter((b) => b.connected).length;
}

function printDashboard() {
  process.stdout.write(
    `\r[Connected: ${getConnectedCount()}/${CONFIG.totalBots} | Failed: ${totalFailed} | Messages: ${totalMessages} | Moves: ${totalMovements}]   `
  );
}

// ─────────────────────────────────────────────
// MOVEMENT STATE MACHINE
//
// Protocol sequence the server expects:
//   1. CMSG_MOVE_START_FORWARD  (flags = MOVEFLAG_FORWARD)
//   2. CMSG_MOVE_HEARTBEAT × N  (flags = MOVEFLAG_FORWARD, position updated each tick)
//   3. CMSG_MOVE_STOP           (flags = MOVEFLAG_NONE,    position = final position)
//
// Only after step 1 does the server broadcast SMSG_MOVE_START_FORWARD to all
// nearby clients — which is the packet multiplication you need for your benchmark.
// ─────────────────────────────────────────────

function sendMoveStart(bot: BotState) {
  if (!bot.client || !bot.characterGuid) {
    process.stderr.write(`\nMOVESTART SKIP ${bot.accountName}: noClient=${!bot.client} noGuid=${!bot.characterGuid}\n`);
    return;
  }
  try {
    const pkt = buildMovementPacket(
      OPCODES.CMSG_MOVE_START_FORWARD,
      bot.characterGuid,
      bot.posX, bot.posY, bot.posZ,
      bot.orientation,
      MOVEFLAG_FORWARD,
    );
    bot.client.worldServer.send(pkt);
    bot.isMoving = true;
    process.stderr.write(`\nMOVESTART OK ${bot.accountName} isMoving=${bot.isMoving}\n`);
  } catch (err) {
    process.stderr.write(`\nMOVESTART ERROR ${bot.accountName}: ${err}\n`);
    setDisconnected(bot);
  }
}

function sendMoveHeartbeat(bot: BotState) {



  if (!bot.client || !bot.characterGuid || !bot.isMoving){
    process.stderr.write(`\nHEARTBEAT SKIP ${bot.accountName}: noClient=${!bot.client} noGuid=${!bot.characterGuid} notMoving=${!bot.isMoving}\n`);
    return;
  } 
  try {
    // Advance along the circular orbit
    bot.orbitAngle = (bot.orbitAngle + bot.orbitStep) % (Math.PI * 2);
    bot.posX        = SPAWN.x + Math.cos(bot.orbitAngle) * bot.orbitRadius;
    bot.posY        = SPAWN.y + Math.sin(bot.orbitAngle) * bot.orbitRadius;
    bot.posZ        = SPAWN.z;
    bot.orientation = (bot.orbitAngle + Math.PI / 2) % (Math.PI * 2); // tangent direction

    const pkt = buildMovementPacket(
      OPCODES.CMSG_MOVE_HEARTBEAT,
      bot.characterGuid,
      bot.posX, bot.posY, bot.posZ,
      bot.orientation,
      MOVEFLAG_FORWARD,
    );
    bot.client.worldServer.send(pkt);
    totalMovements++;
  } catch {
    setDisconnected(bot);
  }
}

function sendMoveStop(bot: BotState) {
  if (!bot.client || !bot.characterGuid) return;
  try {
    const pkt = buildMovementPacket(
      OPCODES.CMSG_MOVE_STOP,
      bot.characterGuid,
      bot.posX, bot.posY, bot.posZ,
      bot.orientation,
      MOVEFLAG_NONE,
    );
    bot.client.worldServer.send(pkt);
    bot.isMoving = false;
  } catch {
    setDisconnected(bot);
  }
}

/**
 * Full movement cycle:
 *   START_FORWARD → heartbeats for movementDurationMs → STOP → pause → repeat
 */
function startMovementCycle(bot: BotState) {
  if (bot.moveTimer) {
    clearInterval(bot.moveTimer);
    bot.moveTimer = null;
  }

  function runCycle() {
    if (!bot.connected || !bot.characterGuid) return;

    sendMoveStart(bot);

    const heartbeatInterval = setInterval(() => {
      if (!bot.connected) {
        clearInterval(heartbeatInterval);
        return;
      }
      sendMoveHeartbeat(bot);
    }, CONFIG.heartbeatIntervalMs);

    // After movementDurationMs send STOP
    const stopTimer = setTimeout(() => {
      clearInterval(heartbeatInterval);
      if (bot.connected) {
        sendMoveStop(bot);
      }

      // Schedule next cycle after pause
      if (bot.connected) {
        bot.moveTimer = setTimeout(runCycle, CONFIG.movementPauseMs) as unknown as NodeJS.Timeout;
      }
    }, CONFIG.movementDurationMs);

    // Keep reference so we can cancel on disconnect
    bot.moveTimer = stopTimer as unknown as NodeJS.Timeout;
  }

  // Stagger start by bot index so not all 500 bots send START_FORWARD simultaneously
  const botIndex = bots.indexOf(bot);
  const staggerMs = (botIndex % 50) * 200; // spread over 10 s in groups of 50
  setTimeout(runCycle, staggerMs);
}

// ─────────────────────────────────────────────
// PING LOOP
// ─────────────────────────────────────────────
function startPingLoop(bot: BotState) {
  if (bot.pingTimer) clearInterval(bot.pingTimer);
  bot.pingTimer = setInterval(() => {
    if (bot.client) {
      try {
        bot.client.worldServer.ping();
      } catch {
        setDisconnected(bot);
      }
    }
  }, CONFIG.pingIntervalMs);
}

// ─────────────────────────────────────────────
// CHAT
// ─────────────────────────────────────────────
const CHAT_MESSAGES = [
  "hello", "testing", "where is everyone?", "lag!", "anyone here?",
  "gg", "lol", "wow", "brb", "afk", "lfg", "need help?",
  "nice", "cool", "ok", "yes", "no", "maybe", "hi", "sup",
];

function scheduleRandomChat(bot: BotState) {
  if (bot.chatTimer) clearTimeout(bot.chatTimer);
  const jitter = CONFIG.chatIntervalMs + Math.random() * 15000 - 7500;
  bot.chatTimer = setTimeout(async () => {
    if (bot.client) {
      try {
        const msg = CHAT_MESSAGES[Math.floor(Math.random() * CHAT_MESSAGES.length)];
        const pkt = await SayMessage.toPacket(msg, true);
        bot.client.worldServer.send(pkt);
        totalMessages++;
      } catch {
        // silent
      }
    }
    scheduleRandomChat(bot);
  }, jitter);
}

// ─────────────────────────────────────────────
// DISCONNECT / RECONNECT
// ─────────────────────────────────────────────
function setDisconnected(bot: BotState) {
  if (!bot.connected) return;
  bot.connected = false;
  bot.isMoving  = false;
  if (bot.characterGuid) totalFailed++;

  if (bot.pingTimer)      clearInterval(bot.pingTimer);
  if (bot.chatTimer)      clearTimeout(bot.chatTimer);
  if (bot.heartbeatTimer) clearInterval(bot.heartbeatTimer);
  if (bot.moveTimer)      clearTimeout(bot.moveTimer as unknown as NodeJS.Timeout);

  bot.pingTimer      = null;
  bot.chatTimer      = null;
  bot.heartbeatTimer = null;
  bot.moveTimer      = null;

  // Reconnect with jitter
  bot.reconnectTimer = setTimeout(
    () => connectBot(bot),
    CONFIG.reconnectDelayMs + Math.random() * 10000,
  );
}

// ─────────────────────────────────────────────
// DB HELPERS
// ─────────────────────────────────────────────
async function getAccounts(): Promise<{ id: number; username: string }[]> {
  const conn = await mysql.createConnection({
    host:     CONFIG.mysqlHost,
    port:     CONFIG.mysqlPort,
    user:     CONFIG.mysqlUser,
    password: CONFIG.mysqlPassword,
    database: "acore_auth",
  });
  const [rows] = await conn.execute(
    `SELECT id, username FROM account WHERE username LIKE ? ORDER BY id LIMIT ${CONFIG.totalBots}`,
    [`${CONFIG.accountPrefix}%`],
  );
  await conn.end();
  return rows as { id: number; username: string }[];
}

// ─────────────────────────────────────────────
// BOT CONNECT
// ─────────────────────────────────────────────
async function connectBot(bot: BotState): Promise<void> {
  if (bot.reconnectTimer) {
    clearTimeout(bot.reconnectTimer);
    bot.reconnectTimer = null;
  }

  try {
    await withAuthLock(async () => {
      const client = new Client(CONFIG.authHost, bot.accountName, CONFIG.accountPassword);
      bot.client = client;
      await client.connectToFirstRealmWithFirstCharacter();
      await new Promise((r) => setTimeout(r, 200));
      bot.connected = true;
      if (!movementDebugHooked) {
  movementDebugHooked = true;
  const originalSend = bot.client.worldServer.send.bind(bot.client.worldServer);
  bot.client.worldServer.send = (pkt: any) => {
    const opcode = pkt.opcode;
    // Log everything for first 10 seconds
    if (Date.now() - PROCESS_START < 30000) {
      const body = Buffer.alloc(Math.min(pkt.bodySize, 64));
      pkt.buffer.copy(body, 0, 6, 6 + Math.min(pkt.bodySize, 64));
      process.stderr.write(`\nOPCODE=0x${opcode.toString(16)}(${opcode}) bodySize=${pkt.bodySize} body=${body.toString('hex')}\n`);
    }
    return originalSend(pkt);
  };
}

      const chars = client.worldServer.characters;
      if (chars && chars.length > 0) {
        bot.characterGuid = chars[0].guid;
      }

      // ── Server-side position correction handler ───────────────────────
      // When the server rubber-bands us, update local state to match.
      client.worldServer.on("packet:receive:SMSG_MOVE_TELEPORT", (gp: any) => {
        // A full parser would read new coords here.
        // For now, reset to spawn so the next cycle starts cleanly.
        bot.posX = SPAWN.x + Math.cos(bot.orbitAngle) * bot.orbitRadius;
        bot.posY = SPAWN.y + Math.sin(bot.orbitAngle) * bot.orbitRadius;
        bot.posZ = SPAWN.z;
        bot.isMoving = false;
      });

      // ── Disconnect detection ──────────────────────────────────────────
      client.worldServer.on("close", () => setDisconnected(bot));
      client.worldServer.on("error", () => setDisconnected(bot));
    });

    startPingLoop(bot);
    startMovementCycle(bot);

    if (CONFIG.chatIntervalMs > 0) {
      scheduleRandomChat(bot);
    }
  } catch (err) {
    setDisconnected(bot);
    bot.reconnectTimer = setTimeout(
      () => connectBot(bot),
      CONFIG.reconnectDelayMs + Math.random() * 10000,
    );
  }
}

// ─────────────────────────────────────────────
// SPAWN
// ─────────────────────────────────────────────
async function spawnBot(accountName: string, botIndex: number): Promise<void> {
  // Each bot orbits at a slightly different radius and angular speed
  const orbitRadius = 8 + (botIndex % 12) * 2.5;          // 8 – 35 yards
  const orbitStep   = 0.08 + (botIndex % 8) * 0.01;       // ~0.08 – 0.15 rad/tick
  const orbitAngle  = (botIndex * (Math.PI * 2)) / CONFIG.totalBots; // evenly distributed start

  const bot: BotState = {
    client:         null,
    accountName,
    connected:      false,
    characterGuid:  null,
    chatTimer:      null,
    pingTimer:      null,
    heartbeatTimer: null,
    reconnectTimer: null,
    moveTimer:      null,
    posX:           SPAWN.x + Math.cos(orbitAngle) * orbitRadius,
    posY:           SPAWN.y + Math.sin(orbitAngle) * orbitRadius,
    posZ:           SPAWN.z,
    orientation:    orbitAngle + Math.PI / 2,
    isMoving:       false,
    orbitRadius,
    orbitAngle,
    orbitStep,
  };

  bots.push(bot);
  await connectBot(bot);
  printDashboard();
}

// ─────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────
async function main() {
  console.log("=== WoW Stress Bot — Movement Benchmark Edition ===");
  console.log(`Target  : ${CONFIG.totalBots} bots`);
  console.log(`Auth    : ${CONFIG.authHost}`);
  console.log(`Prefix  : ${CONFIG.accountPrefix}1 – ${CONFIG.accountPrefix}${CONFIG.totalBots}`);
  console.log(`Movement: START_FORWARD → heartbeat @${CONFIG.heartbeatIntervalMs}ms → STOP`);
  console.log(`Cycle   : move ${CONFIG.movementDurationMs}ms / pause ${CONFIG.movementPauseMs}ms`);
  console.log(`Chat    : ${CONFIG.chatIntervalMs > 0 ? `${CONFIG.chatIntervalMs}ms` : "disabled"}`);
  console.log("\nConnecting...\n");

  const accounts = await getAccounts();

  if (accounts.length === 0) {
    console.error("No accounts found! Run clone-characters.js first.");
    process.exit(1);
  }

  console.log(`Found ${accounts.length} accounts\n`);

  const batchSize    = 20;
  const batchDelayMs = 5000;

  for (let batch = 0; batch < accounts.length; batch += batchSize) {
    const batchEnd = Math.min(batch + batchSize, accounts.length);
    const batchNum = Math.floor(batch / batchSize) + 1;
    console.log(`\n>>> Batch ${batchNum}: accounts ${batch + 1}–${batchEnd}`);

    for (let i = batch; i < batchEnd; i++) {
      await spawnBot(accounts[i].username, i);
      if (i < batchEnd - 1) {
        await new Promise((r) => setTimeout(r, CONFIG.spawnIntervalMs));
      }
    }

    printDashboard();

    if (batchEnd < accounts.length) {
      console.log(`\nWaiting ${batchDelayMs / 1000}s before next batch...`);
      await new Promise((r) => setTimeout(r, batchDelayMs));
    }
  }

  console.log("\n\nAll spawn attempts complete.");
  printDashboard();

  setInterval(printDashboard, 2000);

  setInterval(() => {
    process.stderr.write(
      `\n[Connected: ${getConnectedCount()}/${CONFIG.totalBots} | Moves: ${totalMovements} | Failed: ${totalFailed}]\n`,
    );
  }, 5000);

  process.on("SIGINT", () => {
    console.log("\nShutting down...");
    for (const bot of bots) {
      if (bot.isMoving) sendMoveStop(bot);
      if (bot.chatTimer)      clearTimeout(bot.chatTimer);
      if (bot.pingTimer)      clearInterval(bot.pingTimer);
      if (bot.heartbeatTimer) clearInterval(bot.heartbeatTimer);
      if (bot.moveTimer)      clearTimeout(bot.moveTimer as unknown as NodeJS.Timeout);
      if (bot.reconnectTimer) clearTimeout(bot.reconnectTimer);
    }
    process.exit(0);
  });

  await new Promise(() => {});
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});