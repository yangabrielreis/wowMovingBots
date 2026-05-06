import { Client, SayMessage, AddonInfo } from "@timelostprototype/wow-client";
import { randomBytes } from "crypto";

async function main() {
  console.log("Testing with DosResponse fix via socket intercept...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");
  
  // Monkey-patch the worldServer.send to fix CMSG_AUTH_PROOF packets
  const originalSend = client.worldServer.send.bind(client.worldServer);
  client.worldServer.send = function(packet: any) {
    if (packet.opcodeName === "CMSG_AUTH_PROOF" || packet.opcode === 0x01ED) {
      console.log("[INTERCEPT] Fixing CMSG_AUTH_PROOF packet");
      console.log("  Original body size:", packet.bodySize);
      
      // The packet has already been written. We need to rebuild it.
      // But since we can't easily rebuild, let's try a different approach:
      // Just add 4 zero bytes after the existing DosResponse field
      const buf = packet.buffer;
      // Find the position after realmId (after the first writeUInt32LE(2))
      // We need to insert 4 zero bytes before the digest
      // This is complex because the buffer is already built
      
      // Alternative: let the original send happen and see what the server says
      console.log("  Letting original packet through for analysis");
    }
    return originalSend(packet);
  };

  client.worldServer.on("packet:receive", (gp: any) => {
    if (gp.opcodeName && !gp.opcodeName.includes("MONSTER_MOVE") && !gp.opcodeName.includes("UPDATE_OBJECT")) {
      console.log("[PKT]", gp.opcodeName, "len:", gp.data?.length || "N/A");
    }
  });

  console.log("Connecting...");
  try {
    await client.connectToFirstRealmWithFirstCharacter();
    console.log("Connected! Character:", client.worldServer.characters[0]?.name);
  } catch (e: any) {
    console.log("Auth error:", e);
  }

  await new Promise<void>((r) => setTimeout(() => r(), 5000));
  console.log("Done.");
}

main().catch((err) => { console.error("FAILED:", err); process.exit(1); });
