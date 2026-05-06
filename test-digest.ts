import { Client } from "@timelostprototype/wow-client";
import { randomBytes, createHash } from "crypto";

async function main() {
  console.log("Debug digest computation...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");
  
  // Capture SMSG_AUTH_CHALLENGE
  const worldServer = (client as any).worldServer;
  const originalSend = worldServer.send.bind(worldServer);
  
  let serverSalt: Buffer | null = null;
  let clientSeed: Buffer | null = null;
  
  // Intercept incoming packets
  const originalOnce = worldServer.once.bind(worldServer);
  
  worldServer.on("packet:receive:SMSG_AUTH_CHALLENGE", (gp: any) => {
    const marker = gp.readUInt32LE();
    serverSalt = Buffer.from(gp.readBytes(4));
    console.log("Server marker:", marker.toString(16));
    console.log("Server salt:", serverSalt.toString("hex"));
  });

  worldServer.send = function(packet: any) {
    if (packet.opcode === 0x01ED) { // CMSG_AUTH_PROOF
      // Parse the packet to extract fields
      let offset = 6; // skip header
      offset += 4; // build
      offset += 4; // loginServerId
      const accountEnd = packet.buffer.indexOf(0, offset);
      const account = packet.buffer.slice(offset, accountEnd).toString();
      offset = accountEnd + 1;
      offset += 4; // loginServerType
      clientSeed = packet.buffer.slice(offset, offset + 4);
      offset += 4;
      offset += 4; // regionId
      offset += 4; // bgId
      offset += 4; // realmId
      offset += 4; // unknown
      offset += 8; // dosResponse
      const digest = packet.buffer.slice(offset, offset + 20);
      offset += 20;
      
      console.log("\nClient CMSG_AUTH_PROOF fields:");
      console.log("  account:", account);
      console.log("  clientSeed:", clientSeed.toString("hex"));
      console.log("  serverSalt:", serverSalt?.toString("hex"));
      
      // Recompute digest
      const key = Buffer.from(worldServer.key);
      const hash = createHash("sha1");
      hash.update(account.toUpperCase());
      hash.update(Buffer.alloc(4));
      hash.update(clientSeed);
      hash.update(serverSalt!);
      hash.update(key);
      const expectedDigest = hash.digest();
      
      console.log("  client digest:  ", digest.toString("hex"));
      console.log("  expected digest:", expectedDigest.toString("hex"));
      console.log("  key:", key.toString("hex"));
      console.log("  key length:", key.length);
      console.log("  MATCH:", digest.equals(expectedDigest));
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
