import { Client, SayMessage } from "@timelostprototype/wow-client";
import mysql from "mysql2/promise";

process.env.NODE_DEBUG = "";
console.debug = () => {};
console.info = () => {};

process.on("uncaughtException", (err) => {
  // silent
});
process.on("unhandledRejection", (err) => {
  // silent
});

const CONFIG = {
  mysqlHost: "127.0.0.1",
  mysqlPort: 3306,
  mysqlUser: "acore",
  mysqlPassword: "acore",
  authHost: "127.0.0.1",
  totalBots: 500,
  accountPrefix: "STRESSBOT",
  accountPassword: "123456",
  spawnIntervalMs: 200,
  chatIntervalMs: 30000,
  pingIntervalMs: 15000,
  reconnectDelayMs: 5000,
};

const CHAT_MESSAGES = [
  "hello", "testing", "where is everyone?", "lag!", "anyone here?",
  "gg", "lol", "wow", "brb", "afk", "lfg", "need help?",
  "nice", "cool", "ok", "yes", "no", "maybe", "hi", "sup",
];

interface BotState {
  client: any | null;
  accountName: string;
  connected: boolean;
  chatTimer: NodeJS.Timeout | null;
  pingTimer: NodeJS.Timeout | null;
  reconnectTimer: NodeJS.Timeout | null;
}

const bots: BotState[] = [];
let totalFailed = 0;
let totalMessages = 0;

function getConnectedCount() {
  return bots.filter(b => b.connected).length;
}

function printDashboard() {
  process.stdout.write(
    `\r[Connected: ${getConnectedCount()}/${CONFIG.totalBots} | Failed: ${totalFailed} | Messages: ${totalMessages}]`
  );
}

function scheduleRandomChat(bot: BotState) {
  if (bot.chatTimer) clearTimeout(bot.chatTimer);

  const jitter = CONFIG.chatIntervalMs + Math.random() * 15000 - 7500;
  bot.chatTimer = setTimeout(async () => {
    if (bot.connected && bot.client) {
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

async function getAccounts(): Promise<{ id: number; username: string }[]> {
  const conn = await mysql.createConnection({
    host: CONFIG.mysqlHost,
    port: CONFIG.mysqlPort,
    user: CONFIG.mysqlUser,
    password: CONFIG.mysqlPassword,
    database: "acore_auth",
  });

  const [rows] = await conn.execute(
    `SELECT id, username FROM account WHERE username LIKE ? ORDER BY id LIMIT ${CONFIG.totalBots}`,
    [`${CONFIG.accountPrefix}%`]
  );

  await conn.end();
  return rows as { id: number; username: string }[];
}

function startPingLoop(bot: BotState) {
  if (bot.pingTimer) clearInterval(bot.pingTimer);

  bot.pingTimer = setInterval(() => {
    if (bot.connected && bot.client) {
      try {
        bot.client.worldServer.ping();
      } catch {
        setDisconnected(bot);
      }
    }
  }, CONFIG.pingIntervalMs);
}

function setDisconnected(bot: BotState) {
  if (bot.connected) {
    bot.connected = false;
    if (bot.pingTimer) clearInterval(bot.pingTimer);
    if (bot.chatTimer) clearTimeout(bot.chatTimer);
  }
}

async function connectBot(bot: BotState): Promise<void> {
  if (bot.reconnectTimer) {
    clearTimeout(bot.reconnectTimer);
    bot.reconnectTimer = null;
  }

  try {
    const client = new Client(CONFIG.authHost, bot.accountName, CONFIG.accountPassword);
    bot.client = client;

    await client.connectToFirstRealmWithFirstCharacter();
    bot.connected = true;

    startPingLoop(bot);
    if (CONFIG.chatIntervalMs > 0) {
      scheduleRandomChat(bot);
    }
  } catch {
    setDisconnected(bot);
    bot.reconnectTimer = setTimeout(() => connectBot(bot), CONFIG.reconnectDelayMs + Math.random() * 3000);
  }
}

async function spawnBot(accountName: string): Promise<void> {
  const bot: BotState = {
    client: null,
    accountName,
    connected: false,
    chatTimer: null,
    pingTimer: null,
    reconnectTimer: null,
  };
  bots.push(bot);

  await connectBot(bot);
  printDashboard();
}

async function main() {
  console.log("=== WoW Stress Bot ===");
  console.log(`Target: ${CONFIG.totalBots} bots`);
  console.log(`Auth: ${CONFIG.authHost}`);
  console.log(`Accounts: ${CONFIG.accountPrefix}1 - ${CONFIG.accountPrefix}${CONFIG.totalBots}`);
  console.log(`Chat interval: ${CONFIG.chatIntervalMs > 0 ? `${CONFIG.chatIntervalMs}ms` : "disabled"}`);
  console.log("\nConnecting...\n");

  const accounts = await getAccounts();

  if (accounts.length === 0) {
    console.error("No accounts found! Run clone-characters.js first.");
    process.exit(1);
  }

  console.log(`Found ${accounts.length} accounts\n`);

  const batchSize = 100;
  const batchDelayMs = 3000;

  for (let batch = 0; batch < accounts.length; batch += batchSize) {
    const batchEnd = Math.min(batch + batchSize, accounts.length);
    console.log(`\n>>> Connecting batch ${Math.floor(batch / batchSize) + 1} (accounts ${batch + 1}-${batchEnd})...`);

    for (let i = batch; i < batchEnd; i++) {
      await spawnBot(accounts[i].username);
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

  process.on("SIGINT", () => {
    console.log("\nShutting down...");
    for (const bot of bots) {
      if (bot.chatTimer) clearTimeout(bot.chatTimer);
      if (bot.pingTimer) clearInterval(bot.pingTimer);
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
