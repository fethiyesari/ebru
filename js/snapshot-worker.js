// Compresses and decompresses saved tank images away from the page, so that a 20 MB
// image never holds up a frame. Each message is { id, bytes, inflate }.
self.onmessage = async ({ data: { id, bytes, inflate } }) => {
  const stream = new Blob([bytes]).stream().pipeThrough(
    inflate ? new DecompressionStream('deflate-raw') : new CompressionStream('deflate-raw'),
  );
  const result = await new Response(stream).arrayBuffer();
  self.postMessage({ id, bytes: result }, [result]);
};
