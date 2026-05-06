import { Client, Message } from "@timelostprototype/wow-client";

async function main() {
  console.log("Testing single bot connection...");
  const client = new Client("127.0.0.1", "STRESSBOT1", "123456");

  client.game.on("message", (msg: Message) => {
    console.log("[CHAT]", msg.logLine);
  });

  console.log("Connecting...");
  await client.connectToFirstRealmWithFirstCharacter();
  console.log("SUCCESS! Connected with character:", client.game.characters[0]?.name);

  // Send a test message
  client.game.say("hello from test bot");
  console.log("Sent chat message");

  // Wait 5 seconds then exit
  setTimeout(() => {
    console.log("Test complete, exiting.");
    process.exit(0);
  }, 5000);
}

main().catch((err) => {
  console.error("FAILED:", err.message);
  process.exit(1);
});
