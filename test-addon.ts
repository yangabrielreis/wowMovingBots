import { AddonInfo } from "@timelostprototype/wow-client";

async function main() {
  const addonInfo = new AddonInfo();
  
  console.log("Original compress:");
  const original = await addonInfo.compress();
  console.log("Original length:", Buffer.from(original).length);
  
  // Patch
  const originalCompress = AddonInfo.prototype.compress;
  AddonInfo.prototype.compress = async function() {
    const compressed = await originalCompress.call(this);
    const compressedBuffer = Buffer.from(compressed);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32LE(compressedBuffer.length, 0);
    return Buffer.concat([sizeBuf, compressedBuffer]);
  };
  
  console.log("\nPatched compress:");
  const patched = await addonInfo.compress();
  console.log("Patched length:", patched.length);
  console.log("Size prefix:", patched.readUInt32LE(0));
  console.log("First 20 bytes:", patched.slice(0, 20).toString("hex"));
}

main().catch(console.error);
