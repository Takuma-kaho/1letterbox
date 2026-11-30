// Raw mails for tests. Only made-up content.

/** A raw mail as the stream the email entry gets. */
export function rawMailStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}
