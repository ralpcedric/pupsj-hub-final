const zlib = require('zlib');

const COMPRESSIBLE_CT_RE = /^(text\/|application\/(json|javascript|ecmascript|xml|xhtml\+xml)|image\/svg\+xml)/i;
const MIN_COMPRESS_BYTES = 1024;

/**
 * Streaming gzip compression middleware using Node's built-in zlib.
 * Skips SSE streams, Range requests, small responses (<1KB), and binary/already-compressed payloads.
 */
function gzipMiddleware(req, res, next) {
  if (req.method === 'HEAD') return next();
  if (req.headers.range) return next();
  if (req.path.includes('/stream')) return next();

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) return next();

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead.bind(res);

  let gzip = null;
  let decided = false;
  let shouldCompress = false;

  function initCompression(initialLen = 0) {
    if (decided) return;
    decided = true;
    const status = res.statusCode || 200;
    const ct = String(res.getHeader('Content-Type') || '');
    const ce = res.getHeader('Content-Encoding');
    if (
      status === 204 ||
      status === 304 ||
      ce ||
      ct.includes('text/event-stream') ||
      !COMPRESSIBLE_CT_RE.test(ct)
    ) {
      shouldCompress = false;
      return;
    }
    const clHeader = res.getHeader('Content-Length');
    const cl = clHeader !== undefined ? Number(clHeader) : initialLen;
    if (cl > 0 && cl < MIN_COMPRESS_BYTES) {
      shouldCompress = false;
      return;
    }
    if (clHeader === undefined && initialLen > 0 && initialLen < MIN_COMPRESS_BYTES) {
      shouldCompress = false;
      return;
    }

    shouldCompress = true;
    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');

    gzip = zlib.createGzip({ level: zlib.constants.Z_DEFAULT_COMPRESSION });
    gzip.on('data', (chunk) => {
      if (!origWrite(chunk)) {
        gzip.pause();
      }
    });
    res.on('drain', () => {
      if (gzip) gzip.resume();
    });
    gzip.on('drain', () => {
      res.emit('drain');
    });
    gzip.on('end', () => {
      try { origEnd(); } catch (_) {}
    });
    gzip.on('error', () => {
      try { origEnd(); } catch (_) {}
    });
    res.on('close', () => {
      if (gzip && !gzip.destroyed) gzip.destroy();
    });
  }

  res.writeHead = function (statusCode, statusMessage, headers) {
    let hdrs = headers;
    let msg = statusMessage;
    if (msg && typeof msg === 'object') {
      hdrs = msg;
      msg = undefined;
    }
    if (hdrs && typeof hdrs === 'object') {
      for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
    }
    res.statusCode = statusCode;
    initCompression();
    return msg !== undefined ? origWriteHead(statusCode, msg) : origWriteHead(statusCode);
  };

  res.write = function (chunk, encoding, cb) {
    const len = chunk ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined) : 0;
    initCompression(len);
    if (!shouldCompress || !gzip) {
      return origWrite(chunk, encoding, cb);
    }
    return gzip.write(chunk, encoding, cb);
  };

  res.end = function (chunk, encoding, cb) {
    if (typeof chunk === 'function') {
      cb = chunk;
      chunk = null;
      encoding = null;
    } else if (typeof encoding === 'function') {
      cb = encoding;
      encoding = null;
    }

    const len = chunk ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined) : 0;
    initCompression(len);
    if (!shouldCompress || !gzip) {
      return origEnd(chunk, encoding, cb);
    }
    if (cb) gzip.once('end', cb);
    if (chunk) gzip.end(chunk, encoding);
    else gzip.end();
    return res;
  };

  next();
}

module.exports = gzipMiddleware;
