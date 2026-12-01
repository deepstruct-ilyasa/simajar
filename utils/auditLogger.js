const db = require('../db');

function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  cookieHeader.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    const key = parts.shift().trim();
    const val = decodeURIComponent(parts.join('='));
    list[key] = val;
  });
  return list;
}

function resolveUserBranchId(req, user, explicitBranchId) {
  if (explicitBranchId !== undefined && explicitBranchId !== null && explicitBranchId !== '') {
    return explicitBranchId;
  }

  // Administrator atau user dengan akses semua cabang (all_branches === 1) dicatat sebagai Global / System (null)
  if (!user || !user.id || String(user.role || '').toLowerCase() === 'administrator' || Number(user.all_branches) === 1) {
    return null;
  }

  let branchIds = Array.isArray(user.allowed_branch_ids) ? user.allowed_branch_ids : null;
  if (!branchIds) {
    try {
      branchIds = db.prepare(`
        SELECT branch_id FROM user_branches WHERE user_id = ? ORDER BY branch_id ASC
      `).all(user.id).map(r => Number(r.branch_id));
    } catch (_) {
      branchIds = [];
    }
  }

  if (branchIds.length === 1) {
    return branchIds[0];
  }

  if (branchIds.length > 1) {
    const cookies = req.cookies || parseCookies(req.headers?.cookie);
    const activeBranch = req.selectedBranchId || cookies.selected_branch_id;
    if (activeBranch && branchIds.includes(Number(activeBranch))) {
      return Number(activeBranch);
    }
    return branchIds[0];
  }

  return null;
}

function logAudit(req, { action, entityType, entityId = null, branchId = null, description }) {
  try {
    const user = req.user || {};
    const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '-';
    const ipAddress = String(rawIp).split(',')[0].trim();
    const resolvedBranchId = resolveUserBranchId(req, user, branchId);

    db.prepare(`
      INSERT INTO audit_logs (
        user_id, username, user_fullname, branch_id, action, entity_type, entity_id, description, ip_address
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      user.id || null,
      user.username || 'system',
      user.full_name || 'System',
      resolvedBranchId,
      action,
      entityType,
      entityId,
      description,
      ipAddress
    );
  } catch (err) {
    console.error('[AuditLogger Error]', err.message);
  }
}

module.exports = { logAudit };