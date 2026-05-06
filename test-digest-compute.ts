import { createHash } from "crypto";

// Values from the debug test
const account = "STRESSBOT1";
const clientSeed = Buffer.from("e6e0cf37", "hex");
const serverSalt = Buffer.from("29ffbf1f", "hex");
const key = Buffer.from("b16b135cf677123f0940f38c5e564636ea6018f2bc19bf7f243e40ac718f0ff9ca7f16b4cb4091e8", "hex");

// Client's digest (what the client sent)
const clientDigest = Buffer.from("3254aa7011e8ceb824e53f00613b2428ce4896d1", "hex");

// Compute digest exactly as the server does
function computeServerDigest(account: string, seed: Buffer, salt: Buffer, key: Buffer): Buffer {
  const sha = createHash("sha1");
  sha.update(account); // account name (without null terminator, as std::string)
  sha.update(Buffer.alloc(4)); // t = {0x00, 0x00, 0x00, 0x00}
  sha.update(seed); // LocalChallenge (client seed)
  sha.update(salt); // _authSeed (server salt)
  sha.update(key); // SessionKey
  return sha.digest();
}

function computeClientDigest(account: string, seed: Buffer, salt: Buffer, key: Buffer): Buffer {
  const sha = createHash("sha1");
  sha.update(account.toUpperCase());
  sha.update(new Uint8Array(4));
  sha.update(seed);
  sha.update(salt);
  sha.update(key);
  return sha.digest();
}

const serverDigest = computeServerDigest(account, clientSeed, serverSalt, key);
const clientDigest2 = computeClientDigest(account, clientSeed, serverSalt, key);

console.log("Server digest:", serverDigest.toString("hex"));
console.log("Client digest:", clientDigest2.toString("hex"));
console.log("Actual client sent:", clientDigest.toString("hex"));
console.log("Server == Client:", serverDigest.equals(clientDigest2));
console.log("Client == Actual:", clientDigest2.equals(clientDigest));
