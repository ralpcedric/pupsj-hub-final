/* ============================================
   PUPSJ HUB - Global Application State
   ============================================ */

export const state = {
  user: null,
  systemSettings: {},
  currentPage: sessionStorage.getItem('pupsj_current_page') || 'announcements',
  announcements: [],
  events: [],
  lostFound: [],
  schedules: [],
  scheduleFilterDept: 'All',
  scheduleFilterYear: '',
  scheduleFilterSection: '',
  chatMessages: [],
  chatLastMessageAt: null,  // timestamp of last sent message — used for 1-hour expiry
  chatInputDisabled: false, // Explicitly declare and initialize this state variable
  adminStats: null,
  adminUsers: [],
  calendarMonth: new Date().getMonth(),
  calendarYear: new Date().getFullYear(),
  filters: { department: 'All', lfType: 'all' },
  selectedEvent: null,
  eventFeedback: [],
  docCategories: [],
  docTemplates: [],
  docSelectedCategory: null,
  docSearch: '',
  facultyLocations: [],
  facultyLocationsUpdatedAt: null,
  facultyList: [],
  locatorShowAll: false,
  pendingAnnouncements: [],
  pendingEvents: [],
  profile: null,
  adminUsersTab: 'users',
  adminAllowedRegs: [],
  adminUsersSearch: '',
  adminUsersDept: 'All',
  adminSelectedAllowedIds: new Set(),
  adminSelectedUserIds: new Set(),
  adminSelectedOfferingIds: new Set(),
  selectedAnnouncements: new Set(),
  selectedLFItems: new Set(),
  selectedDocIds: new Set(),
  lostFoundReviews: [],
  lostFoundRejected: [],
  lfMatchIndex: 0,
  sectionSchedules: [],
  lfMatches: null,
  lfMatchingId: null,
  notifications: [],
  notificationsUnread: 0,
  authViewActive: false,
  announcementSearchQuery: sessionStorage.getItem('ann_search_query') || '',
  announcementDateFilter: sessionStorage.getItem('ann_date_filter') || 'all',
  announcementCustomStartDate: sessionStorage.getItem('ann_custom_start') || '',
  announcementCustomEndDate: sessionStorage.getItem('ann_custom_end') || '',
  // Pages feature
  annViewMode: 'feed', // 'feed' or 'pages'
  activePages: [],
  myPages: [],
  pageRequests: [],
  currentPageProfile: null,
  // Auth & verification messages
  verifyMessage: '',
  resetToken: '',
  registeredEmail: '',
  activeTerm: 'FIRST_SEMESTER',
  activeYear: '2025-2026',
  programs: ['BSHM', 'BSFM', 'BSIT', 'DIT', 'BSEDUC', 'BSAFM', 'BSPYSCH'],
};

// Expose state globally for backward compatibility with inline handlers & debugging
window.state = state;

// Per-page scroll position + data-freshness cache
export const pageScrollCache = {};
export const pageLoadedAt = {};
export const PAGE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
export const NOTIFICATIONS_CACHE_TTL = 60 * 1000;

// Default academic degree & diploma programs
export const DEFAULT_PROGRAMS = ['BSHM', 'BSFM', 'BSIT', 'DIT', 'BSEDUC', 'BSAFM', 'BSPYSCH'];

// Campus metadata constants (departments array is dynamically populated and mutated in-place)
export const departments = ['All', 'General', 'Campus', ...DEFAULT_PROGRAMS];

/**
 * Updates academic programs dynamically across the entire app.
 * Mutates `departments` in-place so that all modules importing `departments` immediately see the update.
 */
export function setPrograms(progList) {
  if (!Array.isArray(progList) || progList.length === 0) return;
  const clean = progList.map(p => (typeof p === 'string' ? p : p.code || '')).filter(Boolean);
  if (clean.length === 0) return;
  state.programs = clean;
  departments.length = 0;
  departments.push('All', 'General', 'Campus', ...clean);
}

export const lfCategories = ['Personal Items', 'School Supplies', 'Electronics', 'Clothing', 'Documents', 'Others'];
export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const yearLevels = ['1st', '2nd', '3rd', '4th'];
export const sectionOptions = ['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1', '3-2', '3-3', '4-1', '4-2', '4-3'];
export const studentTypes = ['regular', 'irregular'];
