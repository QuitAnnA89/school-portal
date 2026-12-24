export function readPreviewToken(body: unknown): string {
  if (
    typeof body !== 'object' ||
    body === null ||
    !('previewToken' in body) ||
    typeof body.previewToken !== 'string'
  ) {
    throw new Error('В ответе предпросмотра нет токена');
  }
  expect(body.previewToken).toMatch(/^[a-f0-9]{64}$/);
  return body.previewToken;
}
