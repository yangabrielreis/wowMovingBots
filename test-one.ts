import { Client, SayMessage } from "@timelostprototype/wow-client";

async function main() {
  console.log("Testing single bot with addon patch...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");

  client.worldServer.on("message", (msg: any) => {
    console.log("[MSG]", msg);
  });

  client.worldServer.on("packet:receive", (gp: any) => {
    if (gp.opcodeName && !gp.opcodeName.includes("MONSTER_MOVE") && !gp.opcodeName.includes("UPDATE_OBJECT")) {
      console.log("[PKT]", gp.opcodeName);
    }
  });

  console.log("Connecting to auth...");
  await client.connectToFirstRealmWithFirstCharacter();
  console.log("Character:", client.worldServer.characters[0]?.name);

  // Send ping every 10s
  const pingTimer = setInterval(() => {
    console.log("Sending ping...");
    try {
      client.worldServer.ping();
    } catch (e: any) {
      console.error("Ping error:", e.message);
    }
  }, 10000);

  // Wait 30s then exit
  await new Promise<void>((resolve) => {
    setTimeout(() => {
      clearInterval(pingTimer);
      resolve();
    }, 30000);
  });

  console.log("Test complete.");
}

main().catch((err) => {
  console.error("FAILED:", err);
  process.exit(1);
});
