import { Client } from "@timelostprototype/wow-client";
import { randomBytes, createHash } from "crypto";

async function main() {
  console.log("Testing auth against clean backup server...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");
  const worldServer = (client as any).worldServer;
  
  let authSeed: Buffer | null = null;
  let clientSeed: Buffer | null = null;
  let sentDigest: Buffer | null = null;
  let sentAccount = "";
  let authKey: Buffer | null = null;

  // Capture SMSG_AUTH_CHALLENGE
  worldServer.on("packet:receive:SMSG_AUTH_CHALLENGE", (gp: any) => {
    const marker = gp.readUInt32LE();
    authSeed = Buffer.from(gp.readBytes(4));
    console.log("Auth challenge salt:", authSeed.toString("hex"));
    gp.index -= 8; // Reset for auth handler
  });

  // Intercept CMSG_AUTH_PROOF
  const originalSend = worldServer.send.bind(worldServer);
  worldServer.send = function(packet: any) {
    if (packet.opcode === 0x01ED) {
      let offset = 6;
      offset += 4; // build
      offset += 4; // loginServerId
      const accountEnd = packet.buffer.indexOf(0, offset);
      sentAccount = packet.buffer.slice(offset, accountEnd).toString();
      offset = accountEnd + 1;
      offset += 4; // loginServerType
      clientSeed = packet.buffer.slice(offset, offset + 4);
      offset += 4;
      offset += 4 + 4 + 4 + 4; // region, bg, realm, unknown
      offset += 8; // dosResponse
      sentDigest = packet.buffer.slice(offset, offset + 20);
      
      console.log("Account:", sentAccount);
      console.log("Client seed:", clientSeed.toString("hex"));
      console.log("Auth salt:", authSeed?.toString("hex"));
      console.log("Auth key:", worldServer.key.toString("hex"));
      console.log("Sent digest:", sentDigest.toString("hex"));
      
      authKey = Buffer.from(worldServer.key);
      
      // Compute what the server expects
      const sha = createHash("sha1");
      sha.update(sentAccount);
      sha.update(Buffer.alloc(4));
      sha.update(clientSeed);
      sha.update(authSeed!);
      sha.update(authKey);
      const expected = sha.digest();
      console.log("Expected digest:", expected.toString("hex"));
      console.log("MATCH:", sentDigest.equals(expected));
    }
    return originalSend(packet);
  };

  console.log("Connecting...");
  try {
    await client.connectToFirstRealmWithFirstCharacter();
    console.log("SUCCESS!");
  } catch (e: any) {
    console.log("FAILED:", e);
  }

  await new Promise<void>((r) => setTimeout(() => r(), 3000));
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
