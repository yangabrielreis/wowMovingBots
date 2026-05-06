import { Client, SayMessage } from "@timelostprototype/wow-client";
import mysql from "mysql2/promise";

const CONFIG = {
  mysqlHost: "127.0.0.1",
  mysqlPort: 3306,
  mysqlUser: "acore",
  mysqlPassword: "acore",
  authHost: "127.0.0.1",
  accountName: "STRESSBOT1",
  accountPassword: "123456",
};

const CMSG_MOVE_HEARTBEAT = 0x0EE;
const PROCESS_START = Date.now();

function createMovePacket(opcode: number, guid: any, x: number, y: number, z: number, orientation: number, flags: number) {
  const { GamePacket } = require("@timelostprototype/wow-client");

  // Calculate packed GUID
  const low = guid.low || 0;
  const high = guid.high || 0;
  let guidMark = 0;
  let packedLen = 0;
  for (let i = 0; i < 8; i++) {
    const byte = i < 4 ? (low >> (i * 8)) & 0xFF : (high >> ((i - 4) * 8)) & 0xFF;
    if (byte) {
      guidMark |= (1 << i);
      packedLen = i + 1;
    }
  }

  // Total size = header(6) + guidMark(1) + packedBytes(packedLen) + rest(56)
  const totalSize = 6 + 1 + packedLen + 56;
  const pkt = new GamePacket(opcode, totalSize);

  // Write packed GUID (workaround for bugged writeUInt8)
  pkt.writeBytes(Buffer.from([guidMark & 0xFF]));
  for (let i = 0; i < 8; i++) {
    if (guidMark & (1 << i)) {
      const byte = i < 4 ? (low >> (i * 8)) & 0xFF : (high >> ((i - 4) * 8)) & 0xFF;
      pkt.writeBytes(Buffer.from([byte & 0xFF]));
    }
  }

  pkt.writeUInt32LE(flags);
  pkt.writeUInt32LE((Date.now() - PROCESS_START) % 4294967295);
  pkt.writeFloatLE(x);
  pkt.writeFloatLE(y);
  pkt.writeFloatLE(z);
  pkt.writeFloatLE(orientation);
  pkt.writeFloatLE(0); // fall time
  pkt.writeFloatLE(2.5); // walk speed
  pkt.writeFloatLE(7.0); // run speed
  pkt.writeFloatLE(4.5); // swim speed
  pkt.writeFloatLE(4.722222); // swim back
  pkt.writeFloatLE(4.722222); // fly speed
  pkt.writeFloatLE(3.141593); // fly back
  return pkt;
}

async function testMovement() {
  console.log("=== Testing Single Bot With Time Sync + Movement ===\n");

  try {
    const client = new Client(CONFIG.authHost, CONFIG.accountName, CONFIG.accountPassword);
    console.log("[1/4] Connecting to auth server...");
    await client.connectToFirstRealmWithFirstCharacter();
    console.log("[2/4] Connected! Character loaded.");

    const character = client.worldServer.characters[0];
    console.log(`[3/4] Character GUID: low=${character.guid.low}, high=${character.guid.high}`);

    // Listen for time sync and movement packets from server
    client.worldServer.on("packet:receive", (gp: any) => {
      if (gp.opcode === 912) { // SMSG_TIME_SYNC_REQ
        console.log(`  [SERVER] Time sync request #${gp.readUInt32LE()}`);
      }
      if (gp.opcodeName && gp.opcodeName.includes("MOVE")) {
        console.log(`  [SERVER->CLIENT] ${gp.opcodeName} (0x${gp.opcode.toString(16)})`);
      }
    });

    console.log("[4/4] Sending movement packets for 15 seconds...\n");
    let packetCount = 0;

    const DUMMY_X = -8828.076;
    const DUMMY_Y = 622.87915;
    const DUMMY_Z = 93.83815;

    const interval = setInterval(() => {
      try {
        const pkt = createMovePacket(
          CMSG_MOVE_HEARTBEAT,
          character.guid,
          DUMMY_X, DUMMY_Y, DUMMY_Z,
          0,
          0x00000000 // No flags = standing still
        );
        client.worldServer.send(pkt);
        packetCount++;

        if (packetCount % 4 === 0) {
          console.log(`[${new Date().toISOString()}] Sent ${packetCount} movement packets`);
        }
      } catch (err) {
        console.error("Send error:", err.message);
        clearInterval(interval);
      }
    }, 250);

    // Keep alive for 15 seconds
    await new Promise((r) => setTimeout(r, 15000));
    clearInterval(interval);

    console.log(`\n=== Test Complete: Sent ${packetCount} packets ===`);
    console.log("Check .server info - bot should stay connected.");
    console.log("Check in-game near training dummies (coords -8828, 622).");
    process.exit(0);
  } catch (err) {
    console.error("Test failed:", err.message);
    process.exit(1);
  }
}

testMovement();
