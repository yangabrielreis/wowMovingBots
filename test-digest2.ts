import { Client } from "@timelostprototype/wow-client";
import { createHash } from "crypto";

async function main() {
  console.log("Testing with buffer index fix...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");
  const worldServer = (client as any).worldServer;
  
  // Register handler BEFORE connectToFirstRealmWithFirstCharacter
  // This fires BEFORE the auth handler's 'once'
  worldServer.on("packet:receive:SMSG_AUTH_CHALLENGE", (gp: any) => {
    // Read marker
    const marker = gp.readUInt32LE();
    // Read salt
    const salt = gp.readBytes(4);
    console.log("Challenge marker:", marker);
    console.log("Challenge salt:", Buffer.from(salt).toString("hex"));
    // CRITICAL: Reset index so auth handler can read from the same position
    gp.index -= 8; // Go back to before marker
  });

  try {
    await client.connectToFirstRealmWithFirstCharacter();
    console.log("\nConnected!");
  } catch (e: any) {
    console.log("\nFailed:", e);
  }

  // Send some pings
  const pingTimer = setInterval(() => {
    try { worldServer.ping(); } catch {}
  }, 10000);

  await new Promise<void>((r) => setTimeout(() => { clearInterval(pingTimer); r(); }, 20000));
  console.log("Done.");
}

main().catch((err) => { console.error("FAILED:", err); process.exit(1); });
