import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A loopback server for a handler; `stop` closes it. */
export async function serve(
  handler: Parameters<typeof createServer>[1],
): Promise<{ url: string; stop: () => Promise<void> }> {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
    },
  };
}

export async function post(
  url: string,
  request: { headers: Record<string, string>; body: string },
): Promise<{ status: number; text: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: request.headers,
    body: request.body,
  });
  return { status: response.status, text: await response.text() };
}
