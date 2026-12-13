import type { Test } from 'supertest';

export function readPdf(request: Test) {
  return request.buffer(true).parse((response, done) => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('error', done);
    response.on('end', () => done(null, Buffer.concat(chunks)));
  });
}
