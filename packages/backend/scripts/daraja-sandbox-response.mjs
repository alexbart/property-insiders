export function isDarajaSandboxSuccess(response, body) {
  const code = body?.ResponseCode;
  return response.ok && (code === 0 || (typeof code === 'string' && /^0+$/.test(code)));
}
