import { Client } from "@timelostprototype/wow-client";
import { createHash } from "crypto";

async function main() {
  console.log("Testing with detailed buffer tracking...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");
  const worldServer = (client as any).worldServer;
  
  let mySalt: Buffer | null = null;
  let myMarker = 0;

  worldServer.on("packet:receive:SMSG_AUTH_CHALLENGE", (gp: any) => {
    console.log("=== MY HANDLER ===");
    console.log("  Buffer index before:", gp.index);
    console.log("  Buffer length:", gp.buffer?.length || "N/A");
    myMarker = gp.readUInt32LE();
    mySalt = Buffer.from(gp.readBytes(4));
    console.log("  Marker:", myMarker);
    console.log("  Salt:", mySalt.toString("hex"));
    console.log("  Buffer index after:", gp.index);
    gp.index -= 8;
    console.log("  Buffer index reset:", gp.index);
  });

  // Intercept SMSG_AUTH_PROOF to see what was sent
  const originalSend = worldServer.send.bind(worldServer);
  worldServer.send = function(packet: any) {
    if (packet.opcode === 0x01ED) {
      console.log("\n=== CMSG_AUTH_PROOF ===");
      let offset = 6;
      const accountEnd = packet.buffer.indexOf(0, offset + 8);
      const account = packet.buffer.slice(offset + 8, accountEnd).toString();
      offset = accountEnd + 1;
      offset += 4; // loginServerType
      const seed = packet.buffer.slice(offset, offset + 4);
      offset += 4;
      offset += 4 + 4 + 4 + 4; // region, bg, realm, unknown
      offset += 8; // dosResponse
      const digest = packet.buffer.slice(offset, offset + 20);
      offset += 20;
      const addonSize = packet.buffer.readUInt32LE(offset);
      
      console.log("  Account:", account);
      console.log("  Seed:", seed.toString("hex"));
      console.log("  Digest:", digest.toString("hex"));
      console.log("  AddonSize:", addonSize);
      console.log("  My salt:", mySalt?.toString("hex"));
      console.log("  Key:", Buffer.from(worldServer.key).toString("hex"));
      
      // Recompute digest with my captured salt
      const key = Buffer.from(worldServer.key);
      const hash = createHash("sha1");
      hash.update(account);
      hash.update(Buffer.alloc(4));
      hash.update(seed);
      hash.update(mySalt!);
      hash.update(key);
      const expected = hash.digest();
      console.log("  Expected digest:", expected.toString("hex"));
      console.log("  MATCH:", digest.equals(expected));
    }
    return originalSend(packet);
  };

  try {
    await client.connectToFirstRealmWithFirstCharacter();
    console.log("\nConnected!");
  } catch (e: any) {
    console.log("\nFailed:", e);
  }

  await new Promise<void>((r) => setTimeout(() => r(), 3000));
}

main().catch((err) => { console.error("FAILED:", err); process.exit(1); });
