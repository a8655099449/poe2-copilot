import { Readable } from "node:stream";
import { net } from "electron";

/** Keep redirect validation in the downloader while using Chromium's system proxy support. */
export const requestUpdateAsset: typeof fetch = async (input, options) => {
  const url = String(input);
  const signal = options?.signal;
  signal?.throwIfAborted();
  return new Promise<Response>((resolve, reject) => {
    const request = net.request({ url, redirect: "manual" });
    const abort = () => {
      reject(signal?.reason);
      request.abort();
    };
    signal?.addEventListener("abort", abort, { once: true });
    request.on("close", () => signal?.removeEventListener("abort", abort));
    request.on("error", reject);
    request.on("redirect", (status, _method, location) => {
      resolve(new Response(null, { status, headers: { location } }));
      request.abort();
    });
    request.on("response", (response) => {
      const headers = new Headers();
      for (const [name, values] of Object.entries(response.headers)) {
        for (const value of [values].flat()) headers.append(name, value);
      }
      if (![200, 206].includes(response.statusCode)) {
        resolve(new Response(null, { status: response.statusCode, headers }));
        request.abort();
        return;
      }
      if (!(response instanceof Readable)) {
        reject(new Error("Update response is not readable"));
        request.abort();
        return;
      }
      const body = Readable.toWeb(response) as ReadableStream<Uint8Array<ArrayBuffer>>;
      resolve(new Response(body, { status: response.statusCode, headers }));
    });
    for (const [name, value] of new Headers(options?.headers)) request.setHeader(name, value);
    request.end();
  });
};
