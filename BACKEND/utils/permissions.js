/**
 * Centralized role & ownership permission matrix (#8).
 * Backend is the source of truth; frontend uses `item.can_delete` returned by APIs
 * alongside matching UX checks.
 */

function effectiveRole(user) {
  return String(user?.role || '').toLowerCase();
}

function isSuperadmin(user) {
  return String(user?.actualRole || user?.role || '').toLowerCase() === 'superadmin';
}

function isAdminLike(user) {
  const r = effectiveRole(user);
  return r === 'admin' || r === 'superadmin';
}

const OWNER_FIELD_BY_TYPE = {
  announcement: 'author_id',
  event: 'author_id',
  document: 'uploaded_by',
  document_category: 'created_by',
  lost_found: 'reporter_id',
  feedback: 'user_id',
  faculty_schedule: 'faculty_id',
  loading_request: 'faculty_id',
  page: 'owner_id',
};

function canDelete(user, resourceType, resource = null) {
  if (!user || !user.id) return false;
  const role = effectiveRole(user);
  if (!role || role === 'guest') return false;

  switch (resourceType) {
    case 'announcement':
    case 'event':
    case 'lost_found':
    case 'feedback': {
      if (isAdminLike(user)) return true;
      const ownerField = OWNER_FIELD_BY_TYPE[resourceType];
      return Boolean(resource && ownerField && resource[ownerField] === user.id);
    }

    case 'document':
    case 'document_category': {
      if (isAdminLike(user)) return true;
      if (role !== 'faculty') return false;
      const ownerField = OWNER_FIELD_BY_TYPE[resourceType];
      return Boolean(resource && ownerField && resource[ownerField] === user.id);
    }

    case 'faculty_schedule': {
      if (isAdminLike(user)) return true;
      return role === 'faculty' && Boolean(resource && resource.faculty_id === user.id);
    }

    case 'schedule':
    case 'schedule_embed':
    case 'loading_offering':
      return isAdminLike(user);

    case 'loading_request':
      return role === 'faculty' && Boolean(resource && resource.faculty_id === user.id);

    case 'queue_office':
    case 'user':
    case 'allowed_registration':
    case 'program':
      return isSuperadmin(user);

    case 'page':
      return isSuperadmin(user) || Boolean(resource && resource.owner_id === user.id);

    default:
      return isAdminLike(user);
  }
}

function withCanDelete(user, resourceType, row) {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    can_delete: canDelete(user, resourceType, row),
  };
}

module.exports = {
  isSuperadmin,
  isAdminLike,
  canDelete,
  withCanDelete,
};
