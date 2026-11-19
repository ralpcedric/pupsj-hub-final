const DOCUMENT_SPECIFIC_SCOPE = 'Specific Students';

const DOC_SEARCH_STOP_WORDS = new Set([
  'all', 'that', 'need', 'see', 'want', 'show', 'give', 'have', 'here', 'there',
  'where', 'find', 'this', 'file', 'files', 'form', 'forms', 'what', 'which',
  'from', 'with', 'about', 'how', 'can', 'could', 'would', 'should', 'please',
  'template', 'templates', 'document', 'documents', 'download', 'get', 'any',
  'some', 'the', 'and', 'for', 'are', 'you', 'your', 'look', 'looking', 'search',
  'list', 'available', 'retrieve', 'specific', 'me', 'my', 'i', 'is', 'in', 'on',
  'to', 'of', 'a', 'an', 'it', 'do', 'does', 'did', 'be', 'been', 'being'
]);

/**
 * Escapes MySQL LIKE wildcards (%, _, \) in a literal substring.
 */
function escapeLike(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&');
}

/**
 * Extracts meaningful non-stop-word keywords from user query text for LIKE searches.
 */
function extractMeaningfulDocKeywords(message, extraStopWords = null) {
  const stop = extraStopWords || DOC_SEARCH_STOP_WORDS;
  const tokens = String(message || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length >= 2 && !stop.has(t));
  return [...new Set(tokens)].slice(0, 6);
}

/**
 * Builds SQL visibility condition for document_templates (dt).
 * Supports both MySQL `?` placeholders and `$1, $2` style for chatbot's pgToMysql wrapper.
 * Uses dt.uploaded_by (never non-existent dt.created_by).
 */
function getDocumentVisibilitySql(user, params, options = {}) {
  const {
    tableAlias = 'dt',
    status = 'active',
    placeholderStyle = 'dollar'
  } = options;

  const role = user?.actualRole || user?.role || 'guest';
  const statusCond = status ? `${tableAlias}.status = '${status}'` : '1=1';

  if (role === 'admin' || role === 'superadmin') {
    return statusCond;
  }

  if (role === 'guest') {
    return `${statusCond} AND ${tableAlias}.department = 'General'`;
  }

  const nextPlaceholder = (val) => {
    params.push(val);
    return placeholderStyle === 'dollar' ? `$${params.length}` : '?';
  };

  const deptPh = nextPlaceholder(user?.department || '');
  const accessUserPh = nextPlaceholder(user?.id || '');
  const ownerUserPh = nextPlaceholder(user?.id || '');

  return `${statusCond} AND (
    ${tableAlias}.department IN ('General', 'Campus')
    OR ${tableAlias}.department = ${deptPh}
    OR (${tableAlias}.department = '${DOCUMENT_SPECIFIC_SCOPE}' AND EXISTS (
      SELECT 1 FROM document_access da
      WHERE da.document_id = ${tableAlias}.id AND da.student_id = ${accessUserPh}
    ))
    OR ${tableAlias}.uploaded_by = ${ownerUserPh}
  )`;
}

module.exports = {
  DOCUMENT_SPECIFIC_SCOPE,
  DOC_SEARCH_STOP_WORDS,
  escapeLike,
  extractMeaningfulDocKeywords,
  getDocumentVisibilitySql
};
