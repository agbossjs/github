import type { IncomingMessage } from "node:http";

/** The body of a request, as raw bytes; `undefined` when it is over `limit` (the rest is not read). */
export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += piece.length;
    if (size > limit) return undefined;
    chunks.push(piece);
  }
  return Buffer.concat(chunks);
}
