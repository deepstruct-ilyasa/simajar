const ExcelJS = require('exceljs');
const db = require('../db');
const { hashPassword } = require('../middlewares/authMiddleware');
const { logAudit } = require('../utils/auditLogger');

exports.index = (req, res) => {
  const branches = db.prepare('SELECT * FROM branches ORDER BY branch_name ASC').all();
  const rawUsers = db.prepare('SELECT id, full_name, username, role, all_branches, allowed_menus, is_active, created_at FROM users ORDER BY id ASC').all();

  const userBranchStmt = db.prepare(`
    SELECT b.id, b.branch_code, b.branch_name
    FROM user_branches ub
    JOIN branches b ON ub.branch_id = b.id
    WHERE ub.user_id = ?
    ORDER BY b.branch_name ASC
  `);

  const users = rawUsers.map(u => {
    const userBranches = userBranchStmt.all(u.id);
    let menus = [];
    try { menus = JSON.parse(u.allowed_menus || '[]'); } catch (e) {}
    return {
      ...u,
      menus,
      branches: userBranches,
      branch_ids: userBranches.map(b => b.id)
    };
  });

  res.render('users', {
    title: 'Users & Access',
    activeMenu: 'users',
    users,
    branches,
    errorMsg: req.query.error || null,
    successMsg: req.query.success || null
  });
};

exports.store = (req, res) => {
  const { full_name, username, password, role, branch_scope, is_active } = req.body;
  let branchIds = req.body.branch_ids || [];
  if (!Array.isArray(branchIds)) branchIds = [branchIds];

  let allowedMenus = req.body.allowed_menus || [];
  if (!Array.isArray(allowedMenus)) allowedMenus = [allowedMenus];

  if (!full_name || !username || !password) {
    return res.redirect('/users?error=' + encodeURIComponent('Nama lengkap, username, dan password wajib diisi.'));
  }

  const validRoles = ['administrator', 'branch_user', 'viewer'];
  const finalRole = validRoles.includes(role) ? role : 'branch_user';
  const isAllBranches = finalRole === 'administrator' || branch_scope === 'all' ? 1 : 0;
  const finalMenus = finalRole === 'administrator'
    ? ['topology', 'devices', 'branches', 'device-types', 'users', 'audit-logs', 'manufactures']
    : allowedMenus;

  try {
    let newUserId;
    const tx = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO users (full_name, username, password_hash, role, all_branches, allowed_menus, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        full_name.trim(),
        username.trim().toLowerCase(),
        hashPassword(password),
        finalRole,
        isAllBranches,
        JSON.stringify(finalMenus),
        is_active === '1' ? 1 : 0
      );

      newUserId = info.lastInsertRowid;
      if (isAllBranches === 0 && branchIds.length > 0) {
        const insertUb = db.prepare('INSERT INTO user_branches (user_id, branch_id) VALUES (?, ?)');
        branchIds.forEach(bId => insertUb.run(newUserId, bId));
      }
    });

    tx();
    logAudit(req, {
      action: 'CREATE',
      entityType: 'user',
      entityId: newUserId,
      description: `Menambahkan user baru "${full_name.trim()}" (${username.trim().toLowerCase()}) dengan role ${finalRole}.`
    });
    res.redirect('/users?success=' + encodeURIComponent('User baru berhasil ditambahkan.'));
  } catch (err) {
    res.redirect('/users?error=' + encodeURIComponent('Username sudah terdaftar. Gunakan username lain.'));
  }
};

exports.update = (req, res) => {
  const userId = Number(req.params.id);
  const { full_name, username, password, role, is_active, branch_scope } = req.body;
  const cleanUsername = (username || '').trim().toLowerCase();

  if (!full_name || !cleanUsername) {
    return res.redirect('/users?error=' + encodeURIComponent('Nama lengkap dan username wajib diisi.'));
  }

  // Pastikan mengecualikan userId yang sedang diedit (AND id != ?)
  const existingUser = db.prepare(
    'SELECT id FROM users WHERE LOWER(username) = ? AND id != ?'
  ).get(cleanUsername, userId);

  if (existingUser) {
    return res.redirect('/users?error=' + encodeURIComponent('Gagal update: Username sudah digunakan akun lain.'));
  }

  let branchIds = req.body.branch_ids || [];
  if (!Array.isArray(branchIds)) branchIds = [branchIds];
  // Bersihkan nilai kosong dan pastikan berupa angka valid
  branchIds = branchIds.map(id => Number(id)).filter(id => Number.isInteger(id) && id > 0);

  let allowedMenus = req.body.allowed_menus || [];
  if (!Array.isArray(allowedMenus)) allowedMenus = [allowedMenus];

  const validRoles = ['administrator', 'branch_user', 'viewer'];
  const finalRole = String(req.user.id) === String(userId)
    ? 'administrator'
    : (validRoles.includes(role) ? role : 'branch_user');
  const finalActive = String(req.user.id) === String(userId) ? 1 : (is_active === '1' ? 1 : 0);
  const isAllBranches = finalRole === 'administrator' || branch_scope === 'all' ? 1 : 0;
  const finalMenus = finalRole === 'administrator'
    ? ['topology', 'devices', 'branches', 'device-types', 'users', 'audit-logs', 'manufactures']
    : allowedMenus;

  try {
    const tx = db.transaction(() => {
      if (password && password.trim() !== '') {
        db.prepare(`
          UPDATE users
          SET full_name = ?, username = ?, password_hash = ?, role = ?, all_branches = ?, allowed_menus = ?, is_active = ?
          WHERE id = ?
        `).run(full_name.trim(), cleanUsername, hashPassword(password), finalRole, isAllBranches, JSON.stringify(finalMenus), finalActive, userId);
      } else {
        db.prepare(`
          UPDATE users
          SET full_name = ?, username = ?, role = ?, all_branches = ?, allowed_menus = ?, is_active = ?
          WHERE id = ?
        `).run(full_name.trim(), cleanUsername, finalRole, isAllBranches, JSON.stringify(finalMenus), finalActive, userId);
      }

      db.prepare('DELETE FROM user_branches WHERE user_id = ?').run(userId);
      if (isAllBranches === 0 && branchIds.length > 0) {
        const insertUb = db.prepare('INSERT INTO user_branches (user_id, branch_id) VALUES (?, ?)');
        branchIds.forEach(bId => insertUb.run(userId, bId));
      }
    });

    tx();
    logAudit(req, {
      action: 'UPDATE',
      entityType: 'user',
      entityId: userId,
      description: `Memperbarui data & hak akses user "${full_name.trim()}" (${cleanUsername}).`
    });
    res.redirect('/users?success=' + encodeURIComponent('Data user berhasil diperbarui.'));
  } catch (err) {
    console.error('Error update user:', err);
    const errMsg = err.code === 'SQLITE_CONSTRAINT_UNIQUE'
      ? 'Gagal update: Username sudah digunakan akun lain.'
      : `Gagal update user: ${err.message}`;
    res.redirect('/users?error=' + encodeURIComponent(errMsg));
  }
};

exports.destroy = (req, res) => {
  const userId = req.params.id;
  if (String(req.user.id) === String(userId)) {
    return res.redirect('/users?error=' + encodeURIComponent('Anda tidak dapat menghapus akun Anda sendiri yang sedang login.'));
  }

  const target = db.prepare('SELECT full_name, username FROM users WHERE id = ?').get(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);

  if (target) {
    logAudit(req, {
      action: 'DELETE',
      entityType: 'user',
      entityId: userId,
      description: `Menghapus akun user "${target.full_name}" (${target.username}).`
    });
  }
  res.redirect('/users?success=' + encodeURIComponent('User berhasil dihapus.'));
};

exports.exportUsersExcel = async (req, res) => {
  try {
    const searchFilter = String(req.query.q || '').trim().toLowerCase();
    const roleFilter = String(req.query.role || 'all').trim().toLowerCase();

    const rawUsers = db.prepare(`
      SELECT id, full_name, username, role, all_branches, allowed_menus, is_active, created_at
      FROM users
      ORDER BY id ASC
    `).all();

    const userBranchStmt = db.prepare(`
      SELECT b.id, b.branch_code, b.branch_name
      FROM user_branches ub
      JOIN branches b ON ub.branch_id = b.id
      WHERE ub.user_id = ?
      ORDER BY b.branch_name ASC
    `);

    const ROLE_LABELS = {
      administrator: 'Administrator',
      branch_user: 'Branch User',
      viewer: 'Viewer'
    };

    const MENU_LABELS = {
      topology: 'Topologi',
      devices: 'Devices',
      assets: 'Assets',
      branches: 'Cabang',
      'device-types': 'Jenis & Model',
      manufactures: 'Brand / Merk',
      users: 'Users & Access',
      'audit-logs': 'Audit Logs'
    };

    let users = rawUsers.map(u => {
      const userBranches = userBranchStmt.all(u.id);
      let menus = [];
      try { menus = JSON.parse(u.allowed_menus || '[]'); } catch (_) {}

      const branchScopeText = u.role === 'administrator' || u.all_branches === 1
        ? 'Semua Cabang'
        : (userBranches.length > 0
            ? userBranches.map(b => `${b.branch_name}`).join(', ')
            : 'Belum ada akses cabang');

      const menuScopeText = u.role === 'administrator'
        ? 'Akses Penuh Seluruh Modul'
        : (menus.length > 0
            ? menus.map(m => MENU_LABELS[m] || m).join(', ')
            : '-');

      return {
        ...u,
        role_label: ROLE_LABELS[u.role] || u.role,
        branch_scope_text: branchScopeText,
        menu_scope_text: menuScopeText
      };
    });

    // Terapkan filter role & pencarian opsional dari UI
    if (roleFilter && roleFilter !== 'all') {
      users = users.filter(u => String(u.role).toLowerCase() === roleFilter);
    }
    if (searchFilter) {
      users = users.filter(u =>
        String(u.full_name || '').toLowerCase().includes(searchFilter) ||
        String(u.username || '').toLowerCase().includes(searchFilter) ||
        String(u.role_label || '').toLowerCase().includes(searchFilter) ||
        String(u.branch_scope_text || '').toLowerCase().includes(searchFilter) ||
        String(u.menu_scope_text || '').toLowerCase().includes(searchFilter)
      );
    }

    let orgName = res.locals?.appSettings?.organization_name || 'SIMAJAR Network Inventory';
    try {
      const settingRow = db.prepare(`
        SELECT setting_value FROM app_settings 
        WHERE setting_key IN ('organization_name', 'org_name', 'company_name') 
        LIMIT 1
      `).get();
      if (settingRow?.setting_value) orgName = settingRow.setting_value;
    } catch (_) {}

    const totalUsers = users.length;
    const countActive = users.filter(u => u.is_active === 1).length;
    const countInactive = totalUsers - countActive;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = orgName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Users & Access', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 7, topLeftCell: 'C8', activeCell: 'A8', showGridLines: true }]
    });

    const columns = [
      { key: 'no', header: 'No', width: 6, align: 'center' },
      { key: 'full_name', header: 'Nama Lengkap', width: 26, align: 'left' },
      { key: 'username', header: 'Username', width: 18, align: 'left' },
      { key: 'role', header: 'Role / Peran', width: 16, align: 'center' },
      { key: 'status', header: 'Status Akun', width: 14, align: 'center' },
      { key: 'branches', header: 'Cakupan Akses Cabang', width: 34, align: 'left' },
      { key: 'menus', header: 'Hak Akses Modul / Menu', width: 36, align: 'left' },
      { key: 'created_at', header: 'Tanggal Dibuat', width: 18, align: 'center' }
    ];

    columns.forEach((col, i) => {
      sheet.getColumn(i + 1).width = col.width;
    });

    const totalCols = columns.length;

    // 1. Banner Judul
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `LAPORAN DATA USER & HAK AKSES — ${String(orgName).toUpperCase()}`;
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    sheet.getRow(1).height = 30;
    sheet.getRow(2).height = 8;

    // 2. Metadata & Ringkasan Statistik
    const exportTimeStr = new Date().toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta'
    });

    const metaRows = [
      {
        r: 3,
        l1: 'Ringkasan Akun',
        v1: `${totalUsers} User ( Aktif: ${countActive}  |  Nonaktif: ${countInactive} )`,
        l2: 'Filter Role',
        v2: roleFilter !== 'all' ? (ROLE_LABELS[roleFilter] || roleFilter) : 'Semua Role'
      },
      {
        r: 4,
        l1: 'Diekspor Oleh',
        v1: `${req.user?.full_name || 'System'}  (${exportTimeStr} WIB)`,
        l2: 'Filter Pencarian',
        v2: searchFilter ? `"${req.query.q}"` : 'Semua User'
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 5);
      sheet.mergeCells(item.r, 6, item.r, 6);
      sheet.mergeCells(item.r, 7, item.r, totalCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 6);
      const cV2 = sheet.getCell(item.r, 7);

      cL1.value = item.l1;
      cV1.value = `:  ${item.v1}`;
      cL2.value = item.l2;
      cV2.value = `:  ${item.v2}`;

      [cL1, cL2].forEach(c => {
        c.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      });
      [cV1, cV2].forEach(c => {
        c.font = { size: 10, color: { argb: 'FF0F172A' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
    });

    sheet.getRow(5).height = 8;
    sheet.getRow(6).height = 8;

    // 3. Header Tabel Data (Baris 7)
    const headerRowNum = 7;
    const firstDataRowNum = 8;
    const headerRow = sheet.getRow(headerRowNum);
    headerRow.height = 26;

    columns.forEach((col, idx) => {
      const cell = sheet.getCell(headerRowNum, idx + 1);
      cell.value = col.header;
      cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FF475569' } },
        right: { style: 'thin', color: { argb: 'FF475569' } }
      };
    });

    sheet.autoFilter = {
      from: { row: headerRowNum, column: 1 },
      to: { row: headerRowNum, column: totalCols }
    };

    const ROLE_BADGE = {
      administrator: { bg: 'FFFEF3C7', text: 'FFB45309' },
      branch_user:   { bg: 'FFE0F2FE', text: 'FF0369A1' },
      viewer:        { bg: 'FFF1F5F9', text: 'FF475569' }
    };

    // 4. Isi Baris Data User
    users.forEach((u, idx) => {
      const rNum = firstDataRowNum + idx;
      const row = sheet.getRow(rNum);
      const maxLen = Math.max(u.branch_scope_text.length, u.menu_scope_text.length);
      row.height = maxLen > 45 ? 32 : 22;

      const isActive = u.is_active === 1;
      const roleStyle = ROLE_BADGE[u.role] || ROLE_BADGE.viewer;

      const rowValues = [
        idx + 1,
        u.full_name || '-',
        u.username || '-',
        u.role_label,
        isActive ? 'AKTIF' : 'NONAKTIF',
        u.branch_scope_text,
        u.menu_scope_text,
        u.created_at || '-'
      ];

      columns.forEach((col, colIdx) => {
        const cell = sheet.getCell(rNum, colIdx + 1);
        cell.value = rowValues[colIdx];
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          indent: col.align === 'left' ? 1 : 0,
          wrapText: col.key === 'branches' || col.key === 'menus'
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };

        if (idx % 2 === 1) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }

        if (col.key === 'full_name') {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        } else if (col.key === 'username') {
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF0369A1' } };
        } else if (col.key === 'role') {
          cell.font = { bold: true, size: 9.5, color: { argb: roleStyle.text } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: roleStyle.bg } };
        } else if (col.key === 'status') {
          cell.font = {
            bold: true,
            size: 9.5,
            color: { argb: isActive ? 'FF047857' : 'FFBE123C' }
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: isActive ? 'FFD1FAE5' : 'FFFFE4E6' }
          };
        }
      });
    });

    // 5. Baris Total di Paling Bawah (TOTAL | Jumlah User | Aktif)
    const lastDataRowNum = firstDataRowNum + users.length - 1;
    const totalRowNum = users.length > 0 ? lastDataRowNum + 1 : firstDataRowNum;
    const totalRow = sheet.getRow(totalRowNum);
    totalRow.height = 24;

    sheet.mergeCells(totalRowNum, 1, totalRowNum, 3);
    const totalLabelCell = sheet.getCell(totalRowNum, 1);
    totalLabelCell.value = 'TOTAL';
    totalLabelCell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
    totalLabelCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

    const totalUserCell = sheet.getCell(totalRowNum, 4);
    totalUserCell.value = users.length > 0
      ? { formula: `COUNTA(C${firstDataRowNum}:C${lastDataRowNum})`, result: totalUsers }
      : 0;
    totalUserCell.numFmt = '#,##0" User"';
    totalUserCell.font = { name: 'Consolas', bold: true, size: 10, color: { argb: 'FF334155' } };
    totalUserCell.alignment = { vertical: 'middle', horizontal: 'center' };

    const totalActiveCell = sheet.getCell(totalRowNum, 5);
    totalActiveCell.value = users.length > 0
      ? { formula: `COUNTIF(E${firstDataRowNum}:E${lastDataRowNum},"AKTIF")`, result: countActive }
      : 0;
    totalActiveCell.numFmt = '#,##0" Aktif"';
    totalActiveCell.font = { name: 'Consolas', bold: true, size: 10, color: { argb: 'FF047857' } };
    totalActiveCell.alignment = { vertical: 'middle', horizontal: 'center' };

    for (let c = 1; c <= totalCols; c++) {
      const cell = sheet.getCell(totalRowNum, c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'double', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };
    }

    logAudit(req, {
      action: 'EXPORT',
      entityType: 'user',
      description: `Mengekspor data user & hak akses ke Excel (${totalUsers} akun).`
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Master_Users_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal mengekspor data user ke Excel:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor data user ke Excel.');
  }
};