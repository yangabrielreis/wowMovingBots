import { Client, SayMessage } from "@timelostprototype/wow-client";

async function main() {
  console.log("Testing against clean backup server...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");

  client.worldServer.on("packet:receive", (gp: any) => {
    if (gp.opcodeName && !gp.opcodeName.includes("MONSTER_MOVE") && !gp.opcodeName.includes("UPDATE_OBJECT")) {
      console.log("[PKT]", gp.opcodeName);
    }
  });

  console.log("Connecting...");
  await client.connectToFirstRealmWithFirstCharacter();
  console.log("Connected! Character:", client.worldServer.characters[0]?.name);

  // Ping every 10s
  const pingTimer = setInterval(() => {
    try { client.worldServer.ping(); } catch {}
  }, 10000);

  await new Promise<void>((r) => setTimeout(() => { clearInterval(pingTimer); r(); }, 20000));
  console.log("Done.");
}

main().catch((err) => { console.error("FAILED:", err); process.exit(1); });
